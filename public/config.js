/*
 * Cấu hình học phí tập trung cho MyGPA HaUI.
 *
 * Cách đổi đơn giá khi trường cập nhật mức thu mới:
 * 1. Sửa `defaultPrice` sang đơn giá mới (ví dụ: 847000).
 * 2. Cập nhật mảng `presets` nếu cần đổi các nút chọn nhanh.
 * 3. Thêm 1 mục vào `legacyPriceMigrations`, ví dụ:
 *    { from: 770000, to: 847000, beforePriceVer: 3 }
 *    (hệ thống chỉ chuyển nếu priceVer đã lưu < beforePriceVer và giá đúng bằng `from`,
 *    không đụng tới giá người dùng tự nhập).
 * 4. Tăng `priceVer` lên 1 (ví dụ: 2 -> 3).
 * 5. Tăng `CACHE_NAME` trong public/service-worker.js (ví dụ: v51 -> v52)
 *    để trình duyệt tải lại config.js mới khi có mạng.
 *
 * SITE_CONFIG và PROMPTS_CONFIG bên dưới là nội dung mặc định khi chưa có
 * cấu hình trên Supabase (key `site`, `prompts`) hoặc khi mất mạng.
 */
globalThis.TUITION_CONFIG = {
  defaultRule: 'k20',
  defaultPrice: 770000,
  defaultHlhp: 1,
  priceVer: 2,
  legacyPriceMigrations: [
    { from: 700000, to: 770000, beforePriceVer: 2 },
  ],
  stepPercent: 10,
  presets: [
    { price: 770000, label: '770k' },
    { price: 847000, label: '847k' },
    { price: 931700, label: '932k' },
    { price: 1024870, label: '1.025k' },
  ],
  rules: {
    k20: {
      label: 'K20+',
      note: 'HaUI K20+: Lý thuyết ×1.0 · Thực hành ×2.5 · Ngoại ngữ, Thực tập, Đồ án ×1.5 · GDTC/QP-AN ×1.0. Bấm ✎ trên từng môn để chỉnh riêng.',
      defaultMult: { lt: 1.0, th: 2.5 },
      byCat: {
        pe: { flat: 1.0 },
        lang: { flat: 1.5 },
        intern: { flat: 1.5 },
        project: { flat: 1.5 },
      },
    },
    k19: {
      label: '≤ K19',
      note: 'HaUI ≤ K19: Đại cương LT×1.0/TH×2.0 · Chuyên ngành LT×1.1/TH×2.5 · Phòng máy LT×1.5/TH×2.5 · Ngoại ngữ & Đồ án ×1.5 · Thực tập ×1.1.',
      defaultMult: { lt: 1.1, th: 2.5 },
      byCat: {
        pe: { flat: 1.0 },
        lang: { flat: 1.5 },
        project: { flat: 1.5 },
        intern: { flat: 1.1 },
        general: { lt: 1.0, th: 2.0 },
        lab: { lt: 1.5, th: 2.5 },
      },
    },
  },
};

globalThis.SITE_CONFIG = {
  banner: {
    enabled: false,
    message: '',
    style: 'info',
    linkUrl: '',
    linkLabel: '',
    imageUrl: '',
    autoHideSec: 0,
    targetMode: 'all',
    targetEmails: [],
    startAt: '',
    endAt: '',
  },
  features: {
    aiScan: true,
    aiTopup: true,
    seasonalTheme: true,
  },
};

globalThis.PROMPTS_CONFIG = {
  chatgptPrompt: `Hãy đọc danh sách môn học / bảng điểm / ảnh chương trình đào tạo mà tôi gửi kèm và chuyển sang ĐÚNG định dạng sau (CHỈ trả về 1 khối code thuần, không thêm giải thích thừa):

Kỳ | Tên môn học | TC | TH | Nhóm | Nhãn | Điểm
1 | Giải tích | 3 | 0 | Đại cương | Bắt buộc | 8.5
2 | Kỹ thuật lập trình | 3 | 1 | Cơ sở ngành | Bắt buộc |

Quy tắc bắt buộc:
- Kỳ: số học kỳ từ 1 đến 8 (nếu không rõ ghi 1).
- TC: tổng số tín chỉ (số nguyên, vd: 2, 3, 4, 5).
- TH: số tín chỉ thực hành / thí nghiệm (nếu không có ghi 0; nếu môn có thực hành ghi đúng số TC thực hành).
- Nhóm: CHỈ chọn 1 trong 8 giá trị: Đại cương, Cơ sở ngành, Chuyên ngành, Phòng máy, Đồ án, Thực tập, Ngoại ngữ, GDTC.
- Nhãn: CHỈ chọn 1 trong 4 giá trị: Bắt buộc, Tự chọn, Kỳ xuân, Kỳ hè.
- Điểm: điểm hệ 10 (nếu chưa có điểm thì để trống).

Đây là dữ liệu môn học của tôi:
[DÁN DANH SÁCH HOẶC GỬI ẢNH CHƯƠNG TRÌNH ĐÀO TẠO VÀO ĐÂY]`,
  aiSampleText: `Kỳ | Tên môn học | TC | TH | Nhóm | Nhãn | Điểm
1 | Giải tích | 3 | 0 | Đại cương | Bắt buộc | 8.5
1 | Đại số tuyến tính | 3 | 0 | Đại cương | Bắt buộc | 8.0
2 | Kỹ thuật lập trình | 3 | 1 | Cơ sở ngành | Bắt buộc |
3 | Lập trình hướng đối tượng | 3 | 1 | Cơ sở ngành | Bắt buộc |
3 | Mạng máy tính | 3 | 1 | Chuyên ngành | Bắt buộc |
5 | Đồ án cơ sở ngành | 2 | 0 | Đồ án | Bắt buộc |`,
};

globalThis.BILLING_CONFIG = {
  dailyFreeLimit: 3,
  packages: [
    { id: 'p3k', amount: 3000, credits: 8, label: '3.000đ · +8 lượt', sub: '~375đ / lượt quét', hot: false, enabled: true },
    { id: 'p6k', amount: 6000, credits: 16, label: '6.000đ · +16 lượt', sub: '~375đ / lượt quét', hot: false, enabled: true },
    { id: 'p15k', amount: 15000, credits: 40, label: '15.000đ · +40 lượt', sub: 'Dùng cả năm', hot: true, enabled: true },
    { id: 'p30k', amount: 30000, credits: 80, label: '30.000đ · +80 lượt', sub: 'Tiết kiệm cho nhóm', hot: false, enabled: true },
  ],
};
