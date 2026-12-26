-- app_config_history_delete.sql
-- Cho phép quản trị viên (public.is_admin()) xóa bản lịch sử cũ trong app_config_history
-- nhưng CHẶN xóa phiên bản đang dùng hiện tại trong app_config.
--
-- Chạy SAU:
--   1. supabase/migrations/app_config.sql
--   2. supabase/migrations/app_config_is_admin.sql
--
-- Không đưa service_role key ra frontend.

grant delete on public.app_config_history to authenticated;

drop policy if exists "app_config_history_admin_delete" on public.app_config_history;
create policy "app_config_history_admin_delete"
  on public.app_config_history for delete
  to authenticated
  using (public.is_admin());

create or replace function public.delete_app_config_history(
  p_key text,
  p_version integer
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_cur_ver integer;
  v_deleted integer;
begin
  if not public.is_admin() then
    raise exception 'permission_denied: chỉ quản trị viên mới được xóa lịch sử'
      using errcode = '42501';
  end if;

  if p_key is null or p_key not in ('tuition', 'site', 'prompts', 'billing') then
    raise exception 'invalid_key: key không hợp lệ';
  end if;

  select version into v_cur_ver
  from public.app_config
  where key = p_key;

  if v_cur_ver is not null and p_version = v_cur_ver then
    raise exception 'cannot_delete_current: không thể xóa phiên bản đang dùng (v%)', v_cur_ver;
  end if;

  delete from public.app_config_history
  where config_key = p_key and version = p_version;

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.delete_app_config_history(text, integer) from public, anon;
grant execute on function public.delete_app_config_history(text, integer) to authenticated;
