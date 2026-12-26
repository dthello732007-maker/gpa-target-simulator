-- Đợt 1: Bảng & hàm giới hạn số lần thử đăng nhập / quên mật khẩu bằng tên người dùng
-- Không dùng dịch vụ trả phí. Chỉ service_role (Edge Function username-auth) được truy cập.

create table if not exists public.auth_rate_limits (
  key text primary key,
  attempts integer not null default 0 check (attempts >= 0),
  window_started_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.auth_rate_limits enable row level security;

-- Không tạo policy cho anon / authenticated => chặn tuyệt đối từ trình duyệt.
revoke all on table public.auth_rate_limits from public, anon, authenticated;
grant all on table public.auth_rate_limits to service_role;

-- Kiểm tra và tăng bộ đếm một cách nguyên tử (atomic).
create or replace function public.check_and_bump_auth_rate_limit(
  p_key text,
  p_max_attempts integer default 8,
  p_window_seconds integer default 600,
  p_lock_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.auth_rate_limits%rowtype;
  v_window interval := make_interval(secs => greatest(60, p_window_seconds));
  v_lock interval := make_interval(secs => greatest(60, p_lock_seconds));
  v_retry integer;
begin
  if p_key is null or char_length(trim(p_key)) < 4 then
    return jsonb_build_object('allowed', false, 'remaining', 0, 'retry_after_sec', 60);
  end if;

  insert into public.auth_rate_limits (key, attempts, window_started_at, locked_until, updated_at)
  values (p_key, 0, v_now, null, v_now)
  on conflict (key) do nothing;

  select * into v_row
  from public.auth_rate_limits
  where key = p_key
  for update;

  -- Đang bị khóa tạm thời
  if v_row.locked_until is not null and v_row.locked_until > v_now then
    v_retry := greatest(1, ceil(extract(epoch from (v_row.locked_until - v_now)))::integer);
    return jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'retry_after_sec', v_retry
    );
  end if;

  -- Hết cửa sổ đếm cũ (hoặc vừa hết thời gian khóa) => reset về 1
  if v_row.window_started_at + v_window <= v_now or (v_row.locked_until is not null and v_row.locked_until <= v_now) then
    update public.auth_rate_limits
    set attempts = 1,
        window_started_at = v_now,
        locked_until = null,
        updated_at = v_now
    where key = p_key;

    return jsonb_build_object(
      'allowed', true,
      'remaining', greatest(0, p_max_attempts - 1),
      'retry_after_sec', 0
    );
  end if;

  -- Đã đạt giới hạn trong cửa sổ hiện tại => khóa
  if v_row.attempts >= p_max_attempts then
    update public.auth_rate_limits
    set attempts = v_row.attempts + 1,
        locked_until = v_now + v_lock,
        updated_at = v_now
    where key = p_key;

    return jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'retry_after_sec', greatest(60, p_lock_seconds)
    );
  end if;

  -- Còn lượt trong cửa sổ hiện tại
  update public.auth_rate_limits
  set attempts = v_row.attempts + 1,
      updated_at = v_now
  where key = p_key;

  return jsonb_build_object(
    'allowed', true,
    'remaining', greatest(0, p_max_attempts - (v_row.attempts + 1)),
    'retry_after_sec', 0
  );
end;
$$;

revoke execute on function public.check_and_bump_auth_rate_limit(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.check_and_bump_auth_rate_limit(text, integer, integer, integer) to service_role;

-- Xóa bộ đếm khi người dùng đăng nhập thành công
create or replace function public.reset_auth_rate_limit(p_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.auth_rate_limits where key = p_key;
end;
$$;

revoke execute on function public.reset_auth_rate_limit(text) from public, anon, authenticated;
grant execute on function public.reset_auth_rate_limit(text) to service_role;
