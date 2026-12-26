-- Hàm SQL is_admin() dùng cho giao diện public/admin.html kiểm tra quyền quản trị
-- mà KHÔNG cần ghi UID admin vào code frontend.
-- KHÔNG đổi bảng, quyền hay RLS hiện có.
-- Thay <YOUR_ADMIN_USER_ID> bằng UUID tài khoản admin (Authentication -> Users) trước khi chạy.

create or replace function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select auth.uid() is not null and auth.uid() = '<YOUR_ADMIN_USER_ID>'::uuid;
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
