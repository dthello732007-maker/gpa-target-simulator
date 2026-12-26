-- Sửa resolve_login_email để KHÔNG bao giờ lộ email của tài khoản admin (bigboss) cho khách / người dùng thường.
-- Khi gọi từ service_role (Edge Function username-auth), vẫn tìm được email admin để đăng nhập bigboss.
-- LƯU Ý: Chưa GRANT lại cho anon / authenticated ở file này.
-- Chỉ GRANT sau khi kiểm tra resolve_login_email('bigboss') trả về NULL!

create or replace function public.resolve_login_email(p_username text)
returns text
language sql
security definer
set search_path = public
as $$
  select u.email
  from auth.users u
  where lower(u.raw_user_meta_data->>'username') = lower(trim(coalesce(p_username, '')))
    and (
      coalesce((select auth.jwt())->>'role', '') = 'service_role'
      or (
        u.id <> 'ee81c2f8-dcdd-4caa-82fb-b0e945f4e5b9'::uuid
        and lower(trim(coalesce(p_username, ''))) <> 'bigboss'
      )
    )
  limit 1;
$$;

-- Bước 2 (CHỈ chạy sau khi đã kiểm tra resolve_login_email('bigboss') trả về NULL):
-- grant execute on function public.resolve_login_email(text) to anon, authenticated, service_role;
