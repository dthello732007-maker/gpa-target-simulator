// Supabase Edge Function: billing
// Deploy via Supabase CLI or Dashboard -> Edge Functions -> New function ("billing")
// Required Secrets (Dashboard -> Edge Functions -> Secrets):
//   BANK_CODE          (vd: MB, BIDV, VCB, TPB, ACB, TCB...)
//   BANK_ACCOUNT_NO    (Số tài khoản ngân hàng nhận tiền)
//   BANK_ACCOUNT_NAME  (Tên chủ tài khoản không dấu, vd: DOAN THINH)
//   SEPAY_WEBHOOK_KEY  (API Key bí mật cấu hình bên SePay Webhook)
// Built-in env vars provided automatically by Supabase:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
//
// Quyền admin được kiểm tra phía server bằng hàm SQL public.is_admin() (JWT của người gọi).
// Giá tiền và số lượt nạp luôn lấy từ bảng app_config (key = 'billing') trên server.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

interface BillingPackage {
  id: string;
  amount: number;
  credits: number;
  label: string;
  sub: string;
  hot: boolean;
  enabled: boolean;
}

const DEFAULT_PACKAGES: BillingPackage[] = [
  { id: 'p3k',  amount: 3000,  credits: 8,  label: '3.000đ · +8 lượt',   sub: '~375đ / lượt quét',  hot: false, enabled: true },
  { id: 'p6k',  amount: 6000,  credits: 16, label: '6.000đ · +16 lượt',  sub: '~375đ / lượt quét',  hot: false, enabled: true },
  { id: 'p15k', amount: 15000, credits: 40, label: '15.000đ · +40 lượt', sub: 'Dùng cả năm',        hot: true,  enabled: true },
  { id: 'p30k', amount: 30000, credits: 80, label: '30.000đ · +80 lượt', sub: 'Tiết kiệm cho nhóm', hot: false, enabled: true },
];

const DEFAULT_DAILY_FREE_LIMIT = 3;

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

function sanitizePackage(raw: unknown): BillingPackage | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const id = String(p.id || '').trim();
  const amount = Number(p.amount);
  const credits = Number(p.credits);
  if (!/^[a-z0-9_-]{2,20}$/.test(id)) return null;
  if (!Number.isInteger(amount) || amount < 1000 || amount > 10000000) return null;
  if (!Number.isInteger(credits) || credits < 1 || credits > 10000) return null;
  return {
    id,
    amount,
    credits,
    label: String(p.label || '').slice(0, 60),
    sub: String(p.sub || '').slice(0, 60),
    hot: Boolean(p.hot),
    enabled: p.enabled !== false,
  };
}

async function loadServerBillingConfig(admin: ReturnType<typeof createClient>): Promise<{
  dailyFreeLimit: number;
  packages: BillingPackage[];
}> {
  try {
    const { data, error } = await admin
      .from('app_config')
      .select('value_json')
      .eq('key', 'billing')
      .maybeSingle();
    if (error || !data?.value_json || typeof data.value_json !== 'object') {
      return { dailyFreeLimit: DEFAULT_DAILY_FREE_LIMIT, packages: DEFAULT_PACKAGES };
    }
    const cfg = data.value_json as Record<string, unknown>;
    const rawLimit = Number(cfg.dailyFreeLimit);
    const dailyFreeLimit = Number.isInteger(rawLimit) && rawLimit >= 0 && rawLimit <= 50
      ? rawLimit
      : DEFAULT_DAILY_FREE_LIMIT;
    const rawPkgs = Array.isArray(cfg.packages) ? cfg.packages : [];
    const seen = new Set<string>();
    const packages: BillingPackage[] = [];
    for (const item of rawPkgs) {
      const sp = sanitizePackage(item);
      if (!sp || seen.has(sp.id)) continue;
      seen.add(sp.id);
      packages.push(sp);
    }
    if (!packages.some(p => p.enabled)) {
      return { dailyFreeLimit, packages: DEFAULT_PACKAGES };
    }
    return { dailyFreeLimit, packages };
  } catch {
    return { dailyFreeLimit: DEFAULT_DAILY_FREE_LIMIT, packages: DEFAULT_PACKAGES };
  }
}

async function requireAdmin(userClient: ReturnType<typeof createClient>): Promise<boolean> {
  try {
    const { data, error } = await userClient.rpc('is_admin');
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

async function buildUserMap(admin: ReturnType<typeof createClient>) {
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(error.message);
  const users = data?.users || [];
  const byId = new Map<string, { id: string; email: string; name: string; username: string }>();
  for (const u of users) {
    const email = String(u.email || '');
    const username = String(u.user_metadata?.username || '');
    const name = String(u.user_metadata?.display_name || username || email);
    byId.set(u.id, { id: u.id, email, name, username });
  }
  return { users, byId };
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

  // 2a. Tạo đơn nạp tiền + sinh link VietQR động (GIÁ & SỐ LƯỢT DO SERVER QUYẾT ĐỊNH)
  if (action === 'create_order') {
    const pkgId = String(body.packageId || '').trim();
    const billingCfg = await loadServerBillingConfig(admin);
    const pkg = billingCfg.packages.find(p => p.id === pkgId && p.enabled);
    if (!pkg) {
      return jsonResp({ error: 'Gói nạp không tồn tại hoặc đang tạm khóa.' }, 400, origin);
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

  // 2b. Kiểm tra trạng thái đơn nạp của chính người dùng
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

  // 3. Các action quản trị — BẮT BUỘC kiểm tra public.is_admin() phía server
  const adminActions = new Set([
    'admin_gift',
    'admin_adjust_credits',
    'admin_list_orders',
    'admin_search_users',
    'admin_list_credit_logs',
  ]);
  if (adminActions.has(action)) {
    const okAdmin = await requireAdmin(userClient);
    if (!okAdmin) {
      return jsonResp({ error: 'Bạn không có quyền quản trị.' }, 403, origin);
    }
  }

  // 3a. Danh sách đơn nạp (tối đa 50 đơn gần nhất)
  if (action === 'admin_list_orders') {
    const statusFilter = String(body.status || 'all').trim().toLowerCase();
    const q = String(body.q || '').trim().toLowerCase();
    let query = admin
      .from('payment_orders')
      .select('id, code, user_id, amount_vnd, credits, status, provider_tx_id, created_at, paid_at')
      .order('created_at', { ascending: false })
      .limit(q ? 200 : 50);
    if (statusFilter === 'pending' || statusFilter === 'paid' || statusFilter === 'expired') {
      query = query.eq('status', statusFilter);
    }
    const [{ data: orders, error: ordErr }, { byId }] = await Promise.all([
      query,
      buildUserMap(admin),
    ]);
    if (ordErr) return jsonResp({ error: ordErr.message }, 500, origin);
    const items = (orders || [])
      .map(o => {
        const u = byId.get(o.user_id);
        return {
          code: o.code,
          user_id: o.user_id,
          email: u?.email || '',
          name: u?.name || '',
          amount_vnd: o.amount_vnd,
          credits: o.credits,
          status: o.status,
          provider_tx_id: o.provider_tx_id || null,
          created_at: o.created_at,
          paid_at: o.paid_at,
        };
      })
      .filter(item => {
        if (!q) return true;
        return item.code.toLowerCase().includes(q)
          || item.email.toLowerCase().includes(q)
          || item.name.toLowerCase().includes(q);
      })
      .slice(0, 50);
    return jsonResp({ ok: true, orders: items }, 200, origin);
  }

  // 3b. Tìm người dùng theo email / username
  if (action === 'admin_search_users') {
    const q = String(body.q || '').trim().toLowerCase();
    if (q.length < 2) {
      return jsonResp({ error: 'Nhập ít nhất 2 ký tự email hoặc tên đăng nhập.' }, 400, origin);
    }
    const { users } = await buildUserMap(admin);
    const matched = users
      .filter(u => {
        const email = String(u.email || '').toLowerCase();
        const username = String(u.user_metadata?.username || '').toLowerCase();
        const name = String(u.user_metadata?.display_name || '').toLowerCase();
        return email.includes(q) || username.includes(q) || name.includes(q);
      })
      .slice(0, 30);

    const ids = matched.map(u => u.id);
    const walletMap = new Map<string, number>();
    const paidCountMap = new Map<string, number>();
    const paidAmountMap = new Map<string, number>();
    if (ids.length > 0) {
      const [{ data: wallets }, { data: paidOrders }] = await Promise.all([
        admin.from('ai_credit_wallets').select('user_id, bonus_credits').in('user_id', ids),
        admin.from('payment_orders').select('user_id, amount_vnd').eq('status', 'paid').in('user_id', ids),
      ]);
      for (const w of wallets || []) {
        walletMap.set(w.user_id, Math.max(0, Number(w.bonus_credits || 0)));
      }
      for (const o of paidOrders || []) {
        paidCountMap.set(o.user_id, (paidCountMap.get(o.user_id) || 0) + 1);
        paidAmountMap.set(o.user_id, (paidAmountMap.get(o.user_id) || 0) + Number(o.amount_vnd || 0));
      }
    }

    const items = matched.map(u => ({
      id: u.id,
      email: String(u.email || ''),
      name: String(u.user_metadata?.display_name || u.user_metadata?.username || u.email || ''),
      bonus_credits: walletMap.get(u.id) || 0,
      paid_orders: paidCountMap.get(u.id) || 0,
      paid_vnd: paidAmountMap.get(u.id) || 0,
      created_at: u.created_at,
    }));
    return jsonResp({ ok: true, users: items }, 200, origin);
  }

  // 3c. Lịch sử biến động lượt (toàn bộ hoặc theo 1 user)
  if (action === 'admin_list_credit_logs') {
    const userId = String(body.userId || '').trim();
    let query = admin
      .from('ai_credit_logs')
      .select('id, user_id, delta, reason, note, actor_id, created_at')
      .order('created_at', { ascending: false })
      .limit(50);
    if (userId) {
      query = query.eq('user_id', userId);
    }
    const [{ data: logs, error: logErr }, { byId }] = await Promise.all([
      query,
      buildUserMap(admin),
    ]);
    // Fallback nếu chưa chạy migration thêm cột actor_id
    if (logErr && /actor_id/.test(logErr.message)) {
      let fb = admin
        .from('ai_credit_logs')
        .select('id, user_id, delta, reason, note, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (userId) fb = fb.eq('user_id', userId);
      const { data: fbLogs, error: fbErr } = await fb;
      if (fbErr) return jsonResp({ error: fbErr.message }, 500, origin);
      const items = (fbLogs || []).map(l => ({
        id: l.id,
        user_id: l.user_id,
        email: byId.get(l.user_id)?.email || '',
        delta: l.delta,
        reason: l.reason,
        note: l.note || '',
        actor_email: '',
        created_at: l.created_at,
      }));
      return jsonResp({ ok: true, logs: items }, 200, origin);
    }
    if (logErr) return jsonResp({ error: logErr.message }, 500, origin);
    const items = (logs || []).map(l => ({
      id: l.id,
      user_id: l.user_id,
      email: byId.get(l.user_id)?.email || '',
      delta: l.delta,
      reason: l.reason,
      note: l.note || '',
      actor_email: l.actor_id ? (byId.get(l.actor_id)?.email || '') : '',
      created_at: l.created_at,
    }));
    return jsonResp({ ok: true, logs: items }, 200, origin);
  }

  // 3d. Cộng / trừ lượt quét AI (bắt buộc ghi lý do, lưu lịch sử kèm actor_id)
  if (action === 'admin_gift' || action === 'admin_adjust_credits') {
    const targetUserId = String(body.userId || '').trim();
    const targetRaw = String(body.target || '').trim().toLowerCase();
    const rawDelta = Number(body.delta ?? body.credits ?? 0);
    const delta = Number.isFinite(rawDelta) ? Math.trunc(rawDelta) : 0;
    const note = String(body.note || '').trim().slice(0, 200);

    if (!targetUserId && !targetRaw) {
      return jsonResp({ error: 'Vui lòng chọn người dùng hoặc nhập Email.' }, 400, origin);
    }
    if (!Number.isInteger(rawDelta) || delta === 0 || Math.abs(delta) > 1000) {
      return jsonResp({ error: 'Số lượt điều chỉnh phải là số nguyên khác 0 (-1.000..1.000).' }, 400, origin);
    }
    if (note.length < 3) {
      return jsonResp({ error: 'Bắt buộc ghi lý do điều chỉnh (tối thiểu 3 ký tự).' }, 400, origin);
    }

    const { users } = await buildUserMap(admin);
    const targetUser = users.find(u => {
      if (targetUserId && u.id === targetUserId) return true;
      if (!targetRaw) return false;
      return String(u.email || '').toLowerCase() === targetRaw
        || String(u.user_metadata?.username || '').toLowerCase() === targetRaw
        || String(u.email || '').toLowerCase() === `${targetRaw}@bigboss.app`;
    });
    if (!targetUser) {
      return jsonResp({ error: `Không tìm thấy tài khoản "${targetUserId || targetRaw}".` }, 404, origin);
    }

    // Gọi bản mới có p_actor_id; nếu chưa chạy migration v4 thì fallback bản 3 tham số
    let newBal: unknown = null;
    let adjErr: { message: string } | null = null;
    const r1 = await admin.rpc('admin_adjust_credits', {
      p_user_id: targetUser.id,
      p_delta: delta,
      p_note: note,
      p_actor_id: caller.id,
    });
    if (r1.error && /Could not find the function|PGRST202/i.test(r1.error.message)) {
      const r2 = await admin.rpc('admin_adjust_credits', {
        p_user_id: targetUser.id,
        p_delta: delta,
        p_note: note,
      });
      newBal = r2.data;
      adjErr = r2.error;
    } else {
      newBal = r1.data;
      adjErr = r1.error;
    }
    if (adjErr) return jsonResp({ error: adjErr.message }, 500, origin);

    return jsonResp({
      ok: true,
      user_id: targetUser.id,
      email: String(targetUser.email || ''),
      target: String(targetUser.user_metadata?.display_name || targetUser.user_metadata?.username || targetUser.email),
      delta,
      note,
      bonus_credits: newBal,
    }, 200, origin);
  }

  return jsonResp({ error: 'Action không hợp lệ.' }, 400, origin);
});
