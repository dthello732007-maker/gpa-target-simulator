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
