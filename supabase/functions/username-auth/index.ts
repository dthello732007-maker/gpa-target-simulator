// Supabase Edge Function: username-auth
// Deploy với cờ --no-verify-jwt (vì được gọi trước khi người dùng đăng nhập).
// Chức năng:
//   - action = "login": tìm email & đăng nhập ở server, KHÔNG trả email riêng ra ngoài.
//     Sai tên hay sai mật khẩu đều trả cùng 1 thông báo HTTP 401.
//   - action = "forgot_password": server tự gửi email đặt lại mật khẩu, luôn trả cùng 1 thông báo HTTP 200.
//   - Giới hạn số lần thử bằng bảng public.auth_rate_limits (không dùng dịch vụ trả phí).
// Built-in env vars: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const INVALID_LOGIN_MSG = 'Tên đăng nhập hoặc mật khẩu không đúng.';
const RATE_LIMIT_MSG = 'Bạn thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.';
const FORGOT_OK_MSG = 'Nếu tài khoản này có gắn email thật, liên kết đặt lại mật khẩu đã được gửi. Vui lòng kiểm tra hộp thư (hoặc thư rác).';

function corsHeaders(origin: string | null) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function jsonResp(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getClientIp(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  const real = req.headers.get('x-real-ip');
  if (real) return real.trim();
  return 'unknown';
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function checkRateLimit(
  admin: ReturnType<typeof createClient>,
  key: string,
  maxAttempts: number,
  windowSeconds: number,
  lockSeconds: number,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const { data, error } = await admin.rpc('check_and_bump_auth_rate_limit', {
    p_key: key,
    p_max_attempts: maxAttempts,
    p_window_seconds: windowSeconds,
    p_lock_seconds: lockSeconds,
  });
  if (error || !data || typeof data !== 'object') {
    // Fail closed để tránh lạm dụng khi lỗi kiểm tra giới hạn
    return { allowed: false, retryAfterSec: 60 };
  }
  const obj = data as Record<string, unknown>;
  return {
    allowed: obj.allowed === true,
    retryAfterSec: Math.max(0, Number(obj.retry_after_sec || 0)),
  };
}

function normalizeRedirectTo(raw: unknown, origin: string | null): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    // Chỉ cho phép redirect về cùng origin nếu trình duyệt gửi header Origin
    if (origin && origin !== 'null' && parsed.origin !== origin) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (req.method !== 'POST') {
    return jsonResp({ error: 'Chỉ hỗ trợ POST.' }, 405, origin);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResp({ error: 'Thiếu cấu hình Supabase trên server.' }, 500, origin);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResp({ error: 'Dữ liệu gửi lên không hợp lệ.' }, 400, origin);
  }

  const action = String(body.action || '').trim().toLowerCase();
  const username = String(body.username || '').trim().toLowerCase();
  if (!username || username.includes('@') || username.length > 64) {
    if (action === 'forgot_password') {
      return jsonResp({ ok: true, message: FORGOT_OK_MSG }, 200, origin);
    }
    return jsonResp({ error: INVALID_LOGIN_MSG }, 401, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const ip = getClientIp(req);

  // 1. Đăng nhập bằng tên người dùng
  if (action === 'login') {
    const password = String(body.password || '');
    if (!password) {
      return jsonResp({ error: INVALID_LOGIN_MSG }, 401, origin);
    }

    const ipKey = 'login:ip:' + await sha256Hex(ip);
    const userKey = 'login:user:' + await sha256Hex(`${ip}:${username}`);

    const [ipRl, userRl] = await Promise.all([
      checkRateLimit(admin, ipKey, 50, 600, 900),   // Tối đa 50 lần / 10 phút / IP (khóa 15 phút, sinh viên hay chung Wi-Fi)
      checkRateLimit(admin, userKey, 8, 600, 900),  // Tối đa 8 lần / 10 phút / (IP + username) (khóa 15 phút)
    ]);
    if (!ipRl.allowed || !userRl.allowed) {
      return jsonResp({
        error: RATE_LIMIT_MSG,
        retry_after_sec: Math.max(ipRl.retryAfterSec, userRl.retryAfterSec, 60),
      }, 429, origin);
    }

    let resolvedEmail = '';
    try {
      const { data: emailData } = await admin.rpc('resolve_login_email', { p_username: username });
      if (typeof emailData === 'string' && emailData.includes('@')) {
        resolvedEmail = emailData.trim().toLowerCase();
      }
    } catch {
      resolvedEmail = '';
    }

    const candidateEmail = resolvedEmail || `${username}@bigboss.app`;
    const { data, error } = await anonClient.auth.signInWithPassword({
      email: candidateEmail,
      password,
    });

    if (error || !data?.session?.access_token || !data?.user?.id) {
      // Sai tên hoặc sai mật khẩu => báo CÙNG MỘT CÂU, không lộ email
      return jsonResp({ error: INVALID_LOGIN_MSG }, 401, origin);
    }

    // Đăng nhập thành công => xóa bộ đếm lỗi ở nền (không bắt người dùng chờ)
    const resetTask = admin.rpc('reset_auth_rate_limit', { p_key: userKey }).then(() => {}, () => {});
    const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (typeof rt?.waitUntil === 'function') {
      rt.waitUntil(resetTask);
    }

    // Trả phiên đăng nhập kèm user.email sau khi xác thực mật khẩu đúng
    return jsonResp({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_in: data.session.expires_in,
      token_type: data.session.token_type,
      user: {
        id: data.user.id,
        email: data.user.email || '',
        user_metadata: {
          username: data.user.user_metadata?.username || username,
          display_name: data.user.user_metadata?.display_name || username,
        },
      },
    }, 200, origin);
  }

  // 2. Quên mật khẩu bằng tên người dùng (luôn báo cùng một câu)
  if (action === 'forgot_password') {
    const ipKey = 'forgot:ip:' + await sha256Hex(ip);
    const userKey = 'forgot:user:' + await sha256Hex(username);

    const [ipRl, userRl] = await Promise.all([
      checkRateLimit(admin, ipKey, 10, 900, 1800),   // Tối đa 10 lần / 15 phút / IP (khóa 30 phút)
      checkRateLimit(admin, userKey, 3, 900, 1800),  // Tối đa 3 lần / 15 phút / username (khóa 30 phút)
    ]);
    if (!ipRl.allowed || !userRl.allowed) {
      return jsonResp({
        error: RATE_LIMIT_MSG,
        retry_after_sec: Math.max(ipRl.retryAfterSec, userRl.retryAfterSec, 60),
      }, 429, origin);
    }

    try {
      const { data: emailData } = await admin.rpc('resolve_login_email', { p_username: username });
      const resolvedEmail = typeof emailData === 'string' ? emailData.trim().toLowerCase() : '';
      if (resolvedEmail && resolvedEmail.includes('@') && !resolvedEmail.endsWith('@bigboss.app')) {
        const redirectTo = normalizeRedirectTo(body.redirectTo, origin);
        await anonClient.auth.resetPasswordForEmail(
          resolvedEmail,
          redirectTo ? { redirectTo } : undefined,
        );
      }
    } catch {
      // Nuốt lỗi để không tiết lộ tên người dùng có tồn tại hay không
    }

    return jsonResp({ ok: true, message: FORGOT_OK_MSG }, 200, origin);
  }

  return jsonResp({ error: 'Action không hợp lệ.' }, 400, origin);
});
