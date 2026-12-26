-- Sửa resolve_login_email để KHÔNG bao giờ lộ email của tài khoản admin (bigboss) cho khách / người dùng thường.
-- Giữ nguyên cách tìm tên cũ: lower(raw_user_meta_data->>'username') = lower(trim(p_username))
-- Khi gọi bằng service_role (Edge Function username-auth), ưu tiên UID admin nếu nhiều tài khoản trùng tên.
-- LƯU Ý: Chưa GRANT lại cho anon / authenticated ở file này.
-- Chỉ GRANT sau khi đã kiểm tra cả 3 điều kiện đều đạt!

create or replace function public.resolve_login_email(p_username text)
returns text
language sql
security definer
set search_path = public
as $$
  select email
  from auth.users
  where lower(raw_user_meta_data->>'username') = lower(trim(p_username))
    and (
      coalesce((select auth.jwt())->>'role', '') = 'service_role'
      or (
        id <> 'ee81c2f8-dcdd-4caa-82fb-b0e945f4e5b9'::uuid
        and lower(trim(p_username)) <> 'bigboss'
      )
    )
  order by (id = 'ee81c2f8-dcdd-4caa-82fb-b0e945f4e5b9'::uuid) desc
  limit 1;
$$;

-- Bước 2 (CHỈ chạy sau khi cả 3 kiểm tra đều đạt):
-- grant execute on function public.resolve_login_email(text) to anon, authenticated, service_role;
