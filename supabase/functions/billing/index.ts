// Supabase Edge Function: billing
// Deploy via Supabase CLI or Dashboard -> Edge Functions -> New function ("billing")
// Required Secrets (Dashboard -> Edge Functions -> Secrets):
//   BANK_CODE          (vd: MB, BIDV, VCB, TPB, ACB, TCB...)
//   BANK_ACCOUNT_NO    (Số tài khoản ngân hàng nhận tiền)
//   BANK_ACCOUNT_NAME  (Tên chủ tài khoản không dấu, vd: DOAN THINH)
//   SEPAY_WEBHOOK_KEY  (API Key bí mật cấu hình bên SePay Webhook)
// Optional Secret:
//   ADMIN_EMAIL        (Mặc định bigboss@bigboss.app)
// Built-in env vars provided automatically by Supabase:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const PACKAGES: Record<string, { amount: number; credits: number; label: string }> = {
  p3k:  { amount: 3000,  credits: 8,  label: '3.000đ · +8 lượt' },
  p6k:  { amount: 6000,  credits: 16, label: '6.000đ · +16 lượt' },
  p15k: { amount: 15000, credits: 40, label: '15.000đ · +40 lượt' },
  p30k: { amount: 30000, credits: 80, label: '30.000đ · +80 lượt' },
};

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

function genOrderCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(5);
  crypto.getRandomValues(buf);
  return 'BB' + Array.from(buf, b => chars[b % chars.length]).join('');
}

async function getBonusBalance(admin: ReturnType<typeof createClient>, userId: string): Promise<number> {
  const { data } = await admin
    .from('ai_credit_wallets')
    .select('bonus_credits')
    .eq('user_id', userId)
    .maybeSingle();
  return Math.max(0, Number(data?.bonus_credits || 0));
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
  const bankCode = (Deno.env.get('BANK_CODE') || '').trim().toUpperCase();
  const bankAccountNo = (Deno.env.get('BANK_ACCOUNT_NO') || '').trim();
  const bankAccountName = (Deno.env.get('BANK_ACCOUNT_NAME') || '').trim();
  const sepayKey = (Deno.env.get('SEPAY_WEBHOOK_KEY') || '').trim();
  const adminEmail = (Deno.env.get('ADMIN_EMAIL') || 'bigboss@bigboss.app').trim().toLowerCase();

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResp({ error: 'Thiếu cấu hình Supabase trên server.' }, 500, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const url = new URL(req.url);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResp({ error: 'Dữ liệu JSON không hợp lệ.' }, 400, origin);
  }

  // 1. SePay / Casso Webhook (không dùng JWT người dùng, xác thực bằng SEPAY_WEBHOOK_KEY)
  const isWebhook = body.action === 'webhook' || url.searchParams.get('webhook') === '1' ||
    ('transferAmount' in body && 'content' in body);
  if (isWebhook) {
    if (!sepayKey) {
      return jsonResp({ error: 'Chưa cấu hình SEPAY_WEBHOOK_KEY trên server.' }, 500, origin);
    }
    const authHeader = (req.headers.get('Authorization') || '').trim();
    const expectedBearer = `Bearer ${sepayKey}`;
    const expectedApikey = `Apikey ${sepayKey}`;
    if (authHeader !== expectedBearer && authHeader !== expectedApikey && authHeader !== sepayKey) {
      return jsonResp({ error: 'Webhook không được phép.' }, 401, origin);
    }
    const transferType = String(body.transferType || 'in').toLowerCase();
    if (transferType !== 'in') {
      return jsonResp({ ok: true, ignored: 'outgoing' }, 200, origin);
    }
    const content = String(body.content || body.description || '').toUpperCase();
    const match = content.match(/BB[A-Z0-9]{5}/);
    if (!match) {
      return jsonResp({ ok: true, ignored: 'no_order_code' }, 200, origin);
    }
    const code = match[0];
    const amount = Math.round(Number(body.transferAmount ?? body.amount ?? 0));
    const txId = body.id !== undefined ? `sepay:${body.id}` : (body.referenceCode ? `ref:${body.referenceCode}` : null);

    const { data, error } = await admin.rpc('mark_order_paid_and_credit', {
      p_code: code,
      p_amount: amount,
      p_tx_id: txId,
    });
    if (error) {
      return jsonResp({ error: error.message }, 500, origin);
    }
    return jsonResp(data, 200, origin);
  }

  // 2. Các action còn lại bắt buộc đăng nhập JWT Supabase
  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResp({ error: 'Vui lòng đăng nhập tài khoản để thực hiện.' }, 401, origin);
  }
  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user?.id) {
    return jsonResp({ error: 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.' }, 401, origin);
  }
  const caller = userData.user;
  const action = String(body.action || '');

  // 2a. Tạo đơn nạp tiền + sinh link VietQR động
  if (action === 'create_order') {
    const pkgId = String(body.packageId || 'p3k');
    const pkg = PACKAGES[pkgId];
    if (!pkg) {
      return jsonResp({ error: 'Gói nạp không hợp lệ.' }, 400, origin);
    }
    if (!bankCode || !bankAccountNo) {
      return jsonResp({
        error: 'Hệ thống chưa cấu hình thông tin ngân hàng nhận tiền (BANK_CODE / BANK_ACCOUNT_NO trong Supabase Secrets).',
      }, 500, origin);
    }

    let code = genOrderCode();
    let inserted = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const { data, error } = await admin
        .from('payment_orders')
        .insert({
          code,
          user_id: caller.id,
          amount_vnd: pkg.amount,
          credits: pkg.credits,
          status: 'pending',
        })
        .select('code, amount_vnd, credits, status, created_at')
        .single();
      if (!error && data) { inserted = data; break; }
      code = genOrderCode();
    }
    if (!inserted) {
      return jsonResp({ error: 'Không tạo được mã đơn nạp, vui lòng thử lại.' }, 500, origin);
    }

    const qrParams = new URLSearchParams({
      amount: String(inserted.amount_vnd),
      addInfo: inserted.code,
    });
    if (bankAccountName) qrParams.set('accountName', bankAccountName);
    const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bankCode)}-${encodeURIComponent(bankAccountNo)}-compact2.png?${qrParams.toString()}`;

    return jsonResp({
      code: inserted.code,
      amount_vnd: inserted.amount_vnd,
      credits: inserted.credits,
      status: inserted.status,
      bank_code: bankCode,
      bank_account_no: bankAccountNo,
      bank_account_name: bankAccountName,
      qr_url: qrUrl,
    }, 200, origin);
  }

  // 2b. Kiểm tra trạng thái đơn nạp
  if (action === 'check_order') {
    const code = String(body.code || '').trim().toUpperCase();
    if (!code) return jsonResp({ error: 'Thiếu mã đơn.' }, 400, origin);
    const { data, error } = await admin
      .from('payment_orders')
      .select('code, status, amount_vnd, credits, paid_at')
      .eq('code', code)
      .eq('user_id', caller.id)
      .maybeSingle();
    if (error || !data) {
      return jsonResp({ error: 'Không tìm thấy đơn nạp.' }, 404, origin);
    }
    const bonus_credits = await getBonusBalance(admin, caller.id);
    return jsonResp({
      code: data.code,
      status: data.status,
      credits: data.credits,
      amount_vnd: data.amount_vnd,
      paid_at: data.paid_at,
      bonus_credits,
    }, 200, origin);
  }

  // 2c. Admin (bigboss) tặng hoặc điều chỉnh lượt quét AI cho tài khoản khác
  if (action === 'admin_gift') {
    const callerEmail = String(caller.email || '').toLowerCase();
    const callerUsername = String(caller.user_metadata?.username || '').toLowerCase();
    if (callerEmail !== adminEmail && callerUsername !== 'bigboss') {
      return jsonResp({ error: 'Chỉ tài khoản quản trị bigboss mới có quyền tặng lượt.' }, 403, origin);
    }
    const targetRaw = String(body.target || '').trim().toLowerCase();
    const delta = Math.round(Number(body.credits || 0));
    const note = String(body.note || 'Quà tặng từ BigBoss').trim().slice(0, 120);
    if (!targetRaw) return jsonResp({ error: 'Vui lòng nhập Email hoặc tên đăng nhập người nhận.' }, 400, origin);
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 1000) {
      return jsonResp({ error: 'Số lượt tặng phải khác 0 và không vượt quá 1.000.' }, 400, origin);
    }

    // Tìm user trong auth.users theo email hoặc username metadata
    const { data: listData, error: listErr } = await admin.auth.admin.listUsers({ perPage: 1000 });
    if (listErr) return jsonResp({ error: listErr.message }, 500, origin);
    const targetUser = (listData?.users || []).find(u =>
      String(u.email || '').toLowerCase() === targetRaw ||
      String(u.user_metadata?.username || '').toLowerCase() === targetRaw ||
      String(u.email || '').toLowerCase() === `${targetRaw}@bigboss.app`,
    );
    if (!targetUser) {
      return jsonResp({ error: `Không tìm thấy tài khoản "${targetRaw}".` }, 404, origin);
    }

    const { data: newBal, error: adjErr } = await admin.rpc('admin_adjust_credits', {
      p_user_id: targetUser.id,
      p_delta: delta,
      p_note: note,
    });
    if (adjErr) return jsonResp({ error: adjErr.message }, 500, origin);

    return jsonResp({
      ok: true,
      target: String(targetUser.user_metadata?.display_name || targetUser.user_metadata?.username || targetUser.email),
      delta,
      bonus_credits: newBal,
    }, 200, origin);
  }

  return jsonResp({ error: 'Action không hợp lệ.' }, 400, origin);
});
