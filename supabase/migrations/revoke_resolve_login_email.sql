-- BƯỚC CUỐI CỦA ĐỢT 1 — CHỈ CHẠY SAU KHI:
-- 1. Đã deploy Edge Function username-auth (--no-verify-jwt)
-- 2. Đã đưa web mới (public/index.html) lên chạy thật
-- 3. Bạn đã xác nhận đăng nhập & quên mật khẩu bằng tên người dùng hoạt động bình thường

revoke execute on function public.resolve_login_email(text) from public, anon, authenticated;
grant execute on function public.resolve_login_email(text) to service_role;
