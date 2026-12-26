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
    autoHideSec: 0,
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

globalThis.CURRICULUM_CONFIG = {
  schemaVer: 1,
  semesters: [
    [
      {"id": "c1_triet_hoc_mac_lenin", "n": "Triết học Mác-Lênin", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c1_dai_so_tuyen_tinh", "n": "Đại số tuyến tính", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c1_giai_tich", "n": "Giải tích", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c1_nhap_mon_ve_ky_thuat", "n": "Nhập môn về kỹ thuật", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c1_quan_ly_du_an_tu_chon", "n": "Quản lý dự án (tự chọn)", "c": 2, "th": 0, "t": "Tự chọn"},
    ],
    [
      {"id": "c2_kinh_te_chinh_tri_mac_lenin", "n": "Kinh tế chính trị Mác-Lênin", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c2_vat_ly_dai_cuong", "n": "Vật lý đại cương", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c2_ky_thuat_lap_trinh", "n": "Kỹ thuật lập trình", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c2_ky_thuat_so", "n": "Kỹ thuật số", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c2_doi_moi_sang_tao_va_khoi_ngh", "n": "Đổi mới sáng tạo và khởi nghiệp", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c2_am_nhac_dai_cuong_tu_chon", "n": "Âm nhạc đại cương (tự chọn)", "c": 2, "th": 0, "t": "Tự chọn"},
    ],
    [
      {"id": "c3_lich_su_dang_csvn", "n": "Lịch sử Đảng CSVN", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_tu_tuong_ho_chi_minh", "n": "Tư tưởng Hồ Chí Minh", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_xac_suat_thong_ke", "n": "Xác suất thống kê", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_toan_roi_rac", "n": "Toán rời rạc", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_kien_truc_may_tinh", "n": "Kiến trúc máy tính", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_co_so_du_lieu", "n": "Cơ sở dữ liệu", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_lap_trinh_huong_doi_tuong", "n": "Lập trình hướng đối tượng", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c3_toi_uu_hoa_phuong_phap_so_tu", "n": "Tối ưu hóa / Phương pháp số (tự chọn)", "c": 3, "th": 0, "t": "Tự chọn"},
    ],
    [
      {"id": "c4_chu_nghia_xa_hoi_khoa_hoc", "n": "Chủ nghĩa xã hội khoa học", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_giao_tiep_lien_van_hoa", "n": "Giao tiếp liên văn hóa", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_nguyen_ly_he_dieu_hanh", "n": "Nguyên lý hệ điều hành", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_cau_truc_du_lieu_va_giai_thu", "n": "Cấu trúc dữ liệu và giải thuật", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_phan_tich_thiet_ke_he_thong", "n": "Phân tích thiết kế hệ thống", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_mang_may_tinh", "n": "Mạng máy tính", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_ky_thuat_truyen_thong_so", "n": "Kỹ thuật truyền thông số", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c4_tieng_anh_cntt_1", "n": "Tiếng Anh CNTT 1", "c": 5, "th": 0, "t": "Bắt buộc"},
    ],
    [
      {"id": "c5_phap_luat_dai_cuong", "n": "Pháp luật đại cương", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c5_an_toan_va_bao_mat_thong_tin", "n": "An toàn và bảo mật thông tin", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c5_do_an_co_so_nganh", "n": "Đồ án cơ sở ngành", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c5_tri_tue_nhan_tao", "n": "Trí tuệ nhân tạo", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c5_quan_tri_he_thong_mang", "n": "Quản trị hệ thống mạng", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c5_lap_trinh_net_java_php_pytho", "n": "Lập trình .NET/Java/PHP/Python", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c5_tieng_anh_cntt_2", "n": "Tiếng Anh CNTT 2", "c": 5, "th": 0, "t": "Bắt buộc"},
    ],
    [
      {"id": "c6_lap_trinh_mang", "n": "Lập trình mạng", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c6_truyen_thong_khong_day", "n": "Truyền thông không dây", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c6_thiet_ke_va_trien_khai_he_th", "n": "Thiết kế và triển khai hệ thống mạng", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c6_dien_toan_dam_may", "n": "Điện toán đám mây", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c6_an_toan_mang_may_tinh", "n": "An toàn mạng máy tính", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c6_mon_tu_chon_ky_6", "n": "Môn tự chọn kỳ 6", "c": 3, "th": 0, "t": "Tự chọn"},
    ],
    [
      {"id": "c7_kiem_thu_va_danh_gia_hieu_na", "n": "Kiểm thử và đánh giá hiệu năng mạng", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c7_an_toan_mang_khong_day_va_di", "n": "An toàn mạng không dây và di động", "c": 2, "th": 0, "t": "Bắt buộc"},
      {"id": "c7_do_an_chuyen_nganh", "n": "Đồ án chuyên ngành", "c": 3, "th": 0, "t": "Bắt buộc"},
      {"id": "c7_lap_trinh_nhung_va_iot", "n": "Lập trình nhúng và IoT", "c": 3, "th": 0, "t": "Bắt buộc"},
    ],
    [
      {"id": "c8_thuc_tap_doanh_nghiep", "n": "Thực tập doanh nghiệp", "c": 7, "th": 0, "t": "Bắt buộc"},
      {"id": "c8_do_an_tot_nghiep", "n": "Đồ án tốt nghiệp", "c": 8, "th": 0, "t": "Bắt buộc"},
    ],
  ],
};
