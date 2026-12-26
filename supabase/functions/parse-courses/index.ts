// Supabase Edge Function: parse-courses
// Deploy via Supabase CLI or paste straight into Dashboard -> Edge Functions -> New function ("parse-courses")
// Required Secret: GEMINI_API_KEY (Dashboard -> Edge Functions -> Secrets)
// Built-in env vars provided automatically by Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const LIMIT_PER_24H = 3;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGES = 4;
const MAX_TOTAL_BASE64_BYTES = 6 * 1024 * 1024; // ~6MB payload guard
const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/webp', 'image/png']);
const ALLOWED_CATS = new Set(['foundation', 'major', 'general', 'lab', 'project', 'intern', 'lang', 'pe']);
const ALLOWED_TAGS = new Set(['Bắt buộc', 'Tự chọn', 'Kỳ xuân', 'Kỳ hè']);
const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'];

const SYSTEM_PROMPT = `Bạn là trợ lý trích xuất dữ liệu học phần từ ảnh chụp bảng điểm hoặc khung chương trình đào tạo đại học Việt Nam (đặc biệt HaUI).
Hãy đọc TẤT CẢ các ảnh đính kèm và trả về ĐÚNG 1 mảng JSON (không markdown, không giải thích).
Mỗi phần tử là 1 môn học duy nhất (gộp/bỏ trùng lặp nếu ảnh chồng nhau) với cấu trúc:
{
  "sem": 1,              // Số nguyên học kỳ 1..8 (không rõ thì để 1)
  "n": "Tên môn học",    // Chuỗi tên môn rõ ràng tiếng Việt
  "c": 3,                // Tổng số tín chỉ (số nguyên >= 1)
  "th": 0,               // Số tín chỉ thực hành / thí nghiệm (số >= 0, <= c; nếu không thấy cột TH để 0)
  "cat": "major",        // CHỈ 1 trong: "general", "foundation", "major", "lab", "project", "intern", "lang", "pe"
  "t": "Bắt buộc",       // CHỈ 1 trong: "Bắt buộc", "Tự chọn", "Kỳ xuân", "Kỳ hè"
  "d": ""                // Điểm hệ 10 dạng chuỗi (vd "8.5"); chưa có điểm để ""
}
Quy tắc phân loại cat:
- general: Triết học, KTCT, CNXHKH, Tư tưởng HCM, Lịch sử Đảng, Pháp luật, Toán, Xác suất, Vật lý đại cương
- lang: Tiếng Anh, Ngoại ngữ
- pe: Giáo dục thể chất, GDTC, Giáo dục quốc phòng, QP-AN
- project: Đồ án, Dự án, Khóa luận, KLTN
- intern: Thực tập doanh nghiệp, Thực tập tốt nghiệp
- lab: Môn ghi rõ thực hành phòng máy
- foundation: Môn cơ sở ngành (lập trình cơ bản, OOP, CTDL, kiến trúc máy tính, cơ sở dữ liệu...)
- major: Các môn chuyên ngành còn lại.
Nếu ảnh mờ hoặc không có môn học nào, trả về [].`;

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

function normalizeCourseItem(raw: Record<string, unknown>) {
  const name = String(raw?.n ?? '').trim().slice(0, 120);
  if (!name) return null;
  const semRaw = Math.round(Number(raw?.sem));
  const sem = Number.isFinite(semRaw) ? Math.min(8, Math.max(1, semRaw)) : 1;
  const cRaw = Math.round(Number(raw?.c));
  const c = Number.isFinite(cRaw) && cRaw >= 1 ? Math.min(15, cRaw) : 3;
  const thRaw = Number(raw?.th);
  const th = Number.isFinite(thRaw) && thRaw > 0 ? Math.min(c, Math.round(thRaw * 2) / 2) : 0;
  const catStr = String(raw?.cat ?? 'major').trim().toLowerCase();
  const cat = ALLOWED_CATS.has(catStr) ? catStr : 'major';
  const tagStr = String(raw?.t ?? 'Bắt buộc').trim();
  const t = ALLOWED_TAGS.has(tagStr) ? tagStr : 'Bắt buộc';
  let d = '';
  const dRaw = String(raw?.d ?? '').trim().replace(',', '.');
  if (dRaw !== '') {
    const num = Number(dRaw);
    if (Number.isFinite(num) && num >= 0 && num <= 10) {
      d = String(Math.round(num * 10) / 10);
    }
  }
  return { sem, n: name, c, th, cat, t, d };
}

async function getDailyFreeLimit(admin: ReturnType<typeof createClient>): Promise<number> {
  try {
    const { data, error } = await admin
      .from('app_config')
      .select('value_json')
      .eq('key', 'billing')
      .maybeSingle();
    if (error || !data?.value_json || typeof data.value_json !== 'object') {
      return LIMIT_PER_24H;
    }
    const raw = Number((data.value_json as Record<string, unknown>).dailyFreeLimit);
    if (Number.isInteger(raw) && raw >= 0 && raw <= 50) return raw;
    return LIMIT_PER_24H;
  } catch {
    return LIMIT_PER_24H;
  }
}

async function getQuotaState(admin: ReturnType<typeof createClient>, userId: string) {
  const cutoffIso = new Date(Date.now() - WINDOW_MS).toISOString();
  const [{ data, error }, { data: wallet }, dailyLimit] = await Promise.all([
    admin
      .from('ai_parse_usage')
      .select('created_at')
      .eq('user_id', userId)
      .gt('created_at', cutoffIso)
      .order('created_at', { ascending: true }),
    admin
      .from('ai_credit_wallets')
      .select('bonus_credits')
      .eq('user_id', userId)
      .maybeSingle(),
    getDailyFreeLimit(admin),
  ]);

  if (error) throw new Error(`Không kiểm tra được hạn mức AI: ${error.message}`);
  const rows = data || [];
  const used = rows.length;
  const remaining = Math.max(0, dailyLimit - used);
  const bonus_credits = Math.max(0, Number(wallet?.bonus_credits || 0));
  const oldestAt = rows[0]?.created_at ? new Date(rows[0].created_at).getTime() : 0;
  const reset_at = remaining === 0 && oldestAt ? new Date(oldestAt + WINDOW_MS).toISOString() : null;
  return { used, remaining, bonus_credits, total_available: remaining + bonus_credits, limit: dailyLimit, reset_at };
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
  const geminiKey = Deno.env.get('GEMINI_API_KEY') || '';

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResp({ error: 'Thiếu cấu hình Supabase trên server.' }, 500, origin);
  }

  // 1. Xác thực JWT người dùng (chặn khách / bot chưa đăng nhập)
  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResp({ error: 'Vui lòng đăng nhập tài khoản để sử dụng tính năng quét ảnh AI.' }, 401, origin);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user?.id) {
    return jsonResp({ error: 'Phiên đăng nhập hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.' }, 401, origin);
  }
  const userId = userData.user.id;

  const admin = createClient(supabaseUrl, serviceRoleKey);

  let body: { action?: string; images?: Array<{ mime?: string; data?: string }> } = {};
  try {
    body = await req.json();
  } catch {
    return jsonResp({ error: 'Dữ liệu gửi lên không hợp lệ.' }, 400, origin);
  }

  // 2. Chế độ chỉ kiểm tra lượt còn lại
  if (body?.action === 'status') {
    try {
      const q = await getQuotaState(admin, userId);
      return jsonResp(q, 200, origin);
    } catch (e) {
      return jsonResp({ error: (e as Error).message }, 500, origin);
    }
  }

  // 3. Kiểm tra hạn mức (3 lượt miễn phí / 24h + lượt đã nạp/tặng) trước khi gọi Gemini
  let quota;
  try {
    quota = await getQuotaState(admin, userId);
  } catch (e) {
    return jsonResp({ error: (e as Error).message }, 500, origin);
  }
  if (quota.total_available <= 0) {
    return jsonResp({
      error: 'Bạn đã dùng hết 3 lượt miễn phí trong 24h và hết lượt nạp. Hãy nạp thêm (3.000đ = +8 lượt) hoặc dùng nút Copy Prompt cho ChatGPT.',
      remaining: 0,
      bonus_credits: 0,
      total_available: 0,
      limit: LIMIT_PER_24H,
      reset_at: quota.reset_at,
    }, 429, origin);
  }

  // 4. Kiểm tra danh sách ảnh (1..4 ảnh, MIME & dung lượng)
  const rawImages = Array.isArray(body?.images) ? body.images : [];
  if (rawImages.length < 1 || rawImages.length > MAX_IMAGES) {
    return jsonResp({ error: `Vui lòng chọn từ 1 đến ${MAX_IMAGES} ảnh.` }, 400, origin);
  }

  let totalBytes = 0;
  const parts: Array<Record<string, unknown>> = [{ text: SYSTEM_PROMPT }];
  for (const img of rawImages) {
    const mime = String(img?.mime || 'image/jpeg').toLowerCase().trim();
    const b64 = String(img?.data || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!ALLOWED_MIME.has(mime)) {
      return jsonResp({ error: 'Định dạng ảnh không được hỗ trợ (chỉ nhận JPG, PNG, WebP).' }, 400, origin);
    }
    if (!b64) {
      return jsonResp({ error: 'Dữ liệu ảnh bị trống.' }, 400, origin);
    }
    totalBytes += Math.floor((b64.length * 3) / 4);
    if (totalBytes > MAX_TOTAL_BASE64_BYTES) {
      return jsonResp({ error: 'Tổng dung lượng ảnh quá lớn (> 6MB). Vui lòng chọn ảnh gọn hơn.' }, 413, origin);
    }
    parts.push({ inline_data: { mime_type: mime === 'image/jpg' ? 'image/jpeg' : mime, data: b64 } });
  }

  if (!geminiKey) {
    return jsonResp({ error: 'Server chưa cấu hình GEMINI_API_KEY trong Supabase Secrets.' }, 500, origin);
  }

  // 5. Gọi Gemini Vision AI ép trả về JSON mảng (tự động fallback nếu model cũ bị ngưng hỗ trợ)
  const overrideModel = (Deno.env.get('GEMINI_MODEL') || '').trim();
  const modelsToTry = overrideModel
    ? [overrideModel, ...DEFAULT_GEMINI_MODELS.filter(m => m !== overrideModel)]
    : DEFAULT_GEMINI_MODELS;

  let items: Array<ReturnType<typeof normalizeCourseItem>> = [];
  try {
    let gemRes: Response | null = null;
    let gemData: Record<string, any> = {};
    let lastMsg = '';
    for (const model of modelsToTry) {
      gemRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          }),
        },
      );
      gemData = await gemRes.json().catch(() => ({}));
      if (gemRes.ok) break;
      lastMsg = gemData?.error?.message || `Gemini API lỗi HTTP ${gemRes.status}`;
      const isModelUnavailable = gemRes.status === 404 ||
        /no longer available|not found|not supported|deprecated/i.test(lastMsg);
      if (!isModelUnavailable) break;
    }
    if (!gemRes || !gemRes.ok) {
      return jsonResp({ error: `Không đọc được ảnh lúc này (không trừ lượt): ${lastMsg || 'Gemini API không phản hồi'}` }, 502, origin);
    }
    const textOut = (gemData?.candidates?.[0]?.content?.parts || [])
      .map((p: { text?: string }) => p.text || '')
      .join('\n')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    const parsed = JSON.parse(textOut || '[]');
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
    items = arr
      .map((row: Record<string, unknown>) => normalizeCourseItem(row))
      .filter((x: unknown): x is NonNullable<ReturnType<typeof normalizeCourseItem>> => x !== null);
  } catch (err) {
    return jsonResp({
      error: `Không phân tích được kết quả từ AI (không trừ lượt): ${(err as Error).message || 'Lỗi không xác định'}`,
    }, 502, origin);
  }

  if (!items.length) {
    return jsonResp({
      error: 'Không tìm thấy môn học rõ ràng trong ảnh (không trừ lượt). Hãy cắt gọn vùng bảng môn rõ nét hơn.',
      remaining: quota.remaining,
      bonus_credits: quota.bonus_credits,
      total_available: quota.total_available,
      limit: LIMIT_PER_24H,
      reset_at: quota.reset_at,
    }, 422, origin);
  }

  // 6. Trừ lượt SAU KHI đọc thành công: ưu tiên 3 lượt miễn phí / 24h trước, hết mới trừ lượt nạp
  let usedBonus = false;
  if (quota.remaining > 0) {
    await admin.from('ai_parse_usage').insert({
      user_id: userId,
      image_count: rawImages.length,
    });
  } else {
    const { data: balAfter, error: cErr } = await admin.rpc('consume_bonus_credit', {
      p_user_id: userId,
      p_note: `Quét ${rawImages.length} ảnh AI`,
    });
    if (cErr || balAfter === -1) {
      return jsonResp({
        error: 'Hết lượt nạp khả dụng. Vui lòng nạp thêm hoặc đợi reset sau 24h.',
        remaining: 0,
        bonus_credits: 0,
        total_available: 0,
        limit: LIMIT_PER_24H,
        reset_at: quota.reset_at,
      }, 429, origin);
    }
    usedBonus = true;
  }

  const updated = await getQuotaState(admin, userId);
  return jsonResp({
    items,
    used_bonus: usedBonus,
    remaining: updated.remaining,
    bonus_credits: updated.bonus_credits,
    total_available: updated.total_available,
    limit: LIMIT_PER_24H,
    reset_at: updated.reset_at,
  }, 200, origin);
});
