# MyGPA HaUI

## Nguồn sự thật (theo thứ tự)
1. Code đang chạy (index.html) và tests/golden.json.
2. Quy chế đào tạo HaUI chính thức (QĐ 744, sửa đổi bởi QĐ 666).
3. Bản báo cáo kiến trúc: chỉ để tham khảo, có nhiều chỗ sai. Không lấy số liệu hay công thức từ đó.

## Thang điểm đúng (không đổi)
F <4.0 | D 4.0 | D+ 4.7 | C 5.5 | C+ 6.2 | B 7.0 | B+ 7.7 | A 8.5

## Phạm vi đợt này
- Chỉ chuyển dữ liệu cấu hình (thang điểm, đơn giá, hệ số TCHP, chương trình mặc định) sang D1 + KV.
- Giữ nguyên Supabase (đăng nhập Google, lưu dữ liệu sinh viên, AI credits, thanh toán).
- Giữ nguyên khóa localStorage, cấu trúc dữ liệu môn {n,c,d,k,th,t,cat,off}, đồng bộ Google Sheet.
- Không thêm tính năng mới (cảnh báo học vụ, học bổng...) nếu chưa được yêu cầu.

## Luật làm việc
- Trước và sau mỗi thay đổi: chạy `node tests/golden.mjs`.
- Không sửa, xóa hay chụp lại tests/golden.mjs và tests/golden.json. Chỉ được sửa tests/load-logic.mjs khi hàm chuyển file, không được chép logic vào đó.
- Test lỗi thì dừng và báo, không tự "sửa cho pass".
- Mỗi bước một commit, làm trên nhánh riêng.
- Không deploy, không chạy lệnh --remote, không đụng supabase/ nếu chưa được đồng ý.
- wrangler.jsonc đang phục vụ cả thư mục gốc: trước khi thêm src/ hay .dev.vars, phải chuyển file web vào public/ và trỏ assets.directory vào đó.
