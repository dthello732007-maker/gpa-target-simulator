-- app_config_billing_v4.sql
-- Chạy SAU:
--   1. supabase/migrations/ai_credits_billing.sql
--   2. supabase/migrations/app_config.sql
--   3. supabase/migrations/app_config_v2.sql
--   4. supabase/migrations/app_config_is_admin.sql
--
-- Thay <YOUR_ADMIN_USER_ID> bằng UUID tài khoản admin (Authentication -> Users) trước khi chạy.
--
-- Thay đổi:
--   1. Mở rộng publish_app_config cho key 'tuition' | 'site' | 'prompts' | 'billing' (bỏ 'curriculum').
--   2. Kiểm tra chặt cấu trúc key 'billing' (dailyFreeLimit, packages).
--   3. Thêm cột actor_id (nullable) vào public.ai_credit_logs để lưu admin nào cộng/trừ lượt.
--   4. Cập nhật public.admin_adjust_credits để bắt buộc lý do (p_note) và ghi nhận actor_id.
--
-- Không đổi RLS hiện có, không đưa service_role ra frontend.

alter table public.ai_credit_logs
  add column if not exists actor_id uuid references auth.users(id) on delete set null;

create index if not exists ai_credit_logs_created_idx
  on public.ai_credit_logs (created_at desc);

create or replace function public.publish_app_config(
  p_key text,
  p_expected_version integer,
  p_value_json jsonb,
  p_note text default '',
  p_action text default 'publish',
  p_restored_from_version integer default null
)
returns table (
  key text,
  version integer,
  value_json jsonb,
  note text,
  updated_at timestamptz
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_cur public.app_config%rowtype;
  v_next_ver integer;
  v_default_price numeric;
  v_price_ver numeric;
  v_banner jsonb;
  v_features jsonb;
  v_msg text;
  v_link text;
  v_auto numeric;
  v_daily numeric;
  v_pkgs jsonb;
  v_pkg jsonb;
  v_pkg_id text;
  v_pkg_amt numeric;
  v_pkg_cr numeric;
  v_seen_ids text[] := array[]::text[];
  v_enabled_count integer := 0;
  v_now timestamptz := now();
begin
  if auth.uid() is null or auth.uid() <> '<YOUR_ADMIN_USER_ID>'::uuid then
    raise exception 'permission_denied: chỉ quản trị viên mới được xuất bản cấu hình'
      using errcode = '42501';
  end if;

  if p_key is null or p_key not in ('tuition', 'site', 'prompts', 'billing') then
    raise exception 'invalid_key: key phải là tuition, site, prompts hoặc billing';
  end if;

  if p_action not in ('publish', 'restore') then
    raise exception 'invalid_action: action phải là publish hoặc restore';
  end if;

  if coalesce(jsonb_typeof(p_value_json), '') <> 'object' then
    raise exception 'invalid_config: value_json phải là object';
  end if;

  -- ===== Kiểm tra theo từng key =====
  if p_key = 'tuition' then
    if coalesce(jsonb_typeof(p_value_json->'defaultPrice'), '') <> 'number'
       or coalesce(jsonb_typeof(p_value_json->'priceVer'), '') <> 'number' then
      raise exception 'invalid_config: defaultPrice và priceVer phải là số';
    end if;
    v_default_price := (p_value_json->>'defaultPrice')::numeric;
    v_price_ver := (p_value_json->>'priceVer')::numeric;
    if v_default_price <= 0 or v_default_price <> trunc(v_default_price) then
      raise exception 'invalid_config: defaultPrice phải là số nguyên > 0';
    end if;
    if v_price_ver < 1 or v_price_ver <> trunc(v_price_ver) then
      raise exception 'invalid_config: priceVer phải là số nguyên >= 1';
    end if;
    if coalesce(jsonb_typeof(p_value_json->'rules'), '') <> 'object' then
      raise exception 'invalid_config: rules phải là object';
    end if;
    if coalesce(jsonb_typeof(p_value_json->'defaultRule'), '') <> 'string'
       or not (p_value_json->'rules') ? (p_value_json->>'defaultRule') then
      raise exception 'invalid_config: defaultRule phải tồn tại trong rules';
    end if;

  elsif p_key = 'site' then
    v_banner := p_value_json->'banner';
    v_features := p_value_json->'features';
    if coalesce(jsonb_typeof(v_banner), '') <> 'object' or coalesce(jsonb_typeof(v_features), '') <> 'object' then
      raise exception 'invalid_config: site cần banner và features là object';
    end if;
    if coalesce(jsonb_typeof(v_banner->'enabled'), '') <> 'boolean' then
      raise exception 'invalid_config: banner.enabled phải là true/false';
    end if;
    if coalesce(jsonb_typeof(v_banner->'message'), '') <> 'string' then
      raise exception 'invalid_config: banner.message phải là chuỗi';
    end if;
    v_msg := v_banner->>'message';
    if char_length(v_msg) > 500 then
      raise exception 'invalid_config: banner.message tối đa 500 ký tự';
    end if;
    if (v_banner->>'enabled')::boolean and btrim(v_msg) = '' then
      raise exception 'invalid_config: bật banner thì phải có nội dung';
    end if;
    if coalesce(v_banner->>'style', '') not in ('info', 'warning', 'success') then
      raise exception 'invalid_config: banner.style phải là info, warning hoặc success';
    end if;
    if coalesce(jsonb_typeof(v_banner->'linkUrl'), '') <> 'string'
       or coalesce(jsonb_typeof(v_banner->'linkLabel'), '') <> 'string' then
      raise exception 'invalid_config: banner.linkUrl và banner.linkLabel phải là chuỗi';
    end if;
    v_link := v_banner->>'linkUrl';
    if v_link <> '' and not (
         (v_link ~* '^https?://[^\s]+$')
         or (v_link ~ '^/[^\s]*$' and v_link !~ '^//')
       ) then
      raise exception 'invalid_config: banner.linkUrl phải để trống, bắt đầu bằng http(s):// hoặc /';
    end if;
    if char_length(v_link) > 500 or char_length(v_banner->>'linkLabel') > 60 then
      raise exception 'invalid_config: linkUrl tối đa 500, linkLabel tối đa 60 ký tự';
    end if;
    if coalesce(jsonb_typeof(v_banner->'autoHideSec'), '') <> 'number' then
      raise exception 'invalid_config: banner.autoHideSec phải là số';
    end if;
    v_auto := (v_banner->>'autoHideSec')::numeric;
    if v_auto < 0 or v_auto > 3600 or v_auto <> trunc(v_auto) then
      raise exception 'invalid_config: banner.autoHideSec phải là số nguyên 0..3600';
    end if;
    if coalesce(jsonb_typeof(v_features->'aiScan'), '') <> 'boolean'
       or coalesce(jsonb_typeof(v_features->'aiTopup'), '') <> 'boolean'
       or coalesce(jsonb_typeof(v_features->'seasonalTheme'), '') <> 'boolean' then
      raise exception 'invalid_config: features.aiScan, aiTopup, seasonalTheme phải là true/false';
    end if;

  elsif p_key = 'prompts' then
    if coalesce(jsonb_typeof(p_value_json->'chatgptPrompt'), '') <> 'string'
       or coalesce(jsonb_typeof(p_value_json->'aiSampleText'), '') <> 'string' then
      raise exception 'invalid_config: chatgptPrompt và aiSampleText phải là chuỗi';
    end if;
    if btrim(p_value_json->>'chatgptPrompt') = '' or btrim(p_value_json->>'aiSampleText') = '' then
      raise exception 'invalid_config: chatgptPrompt và aiSampleText không được để trống';
    end if;
    if char_length(p_value_json->>'chatgptPrompt') > 8000 or char_length(p_value_json->>'aiSampleText') > 8000 then
      raise exception 'invalid_config: mỗi prompt tối đa 8000 ký tự';
    end if;

  elsif p_key = 'billing' then
    if coalesce(jsonb_typeof(p_value_json->'dailyFreeLimit'), '') <> 'number' then
      raise exception 'invalid_config: dailyFreeLimit phải là số';
    end if;
    v_daily := (p_value_json->>'dailyFreeLimit')::numeric;
    if v_daily < 0 or v_daily > 50 or v_daily <> trunc(v_daily) then
      raise exception 'invalid_config: dailyFreeLimit phải là số nguyên 0..50';
    end if;
    v_pkgs := p_value_json->'packages';
    if coalesce(jsonb_typeof(v_pkgs), '') <> 'array' then
      raise exception 'invalid_config: packages phải là mảng';
    end if;
    if jsonb_array_length(v_pkgs) < 1 or jsonb_array_length(v_pkgs) > 8 then
      raise exception 'invalid_config: packages phải có từ 1 đến 8 gói';
    end if;
    for v_pkg in select * from jsonb_array_elements(v_pkgs)
    loop
      if coalesce(jsonb_typeof(v_pkg), '') <> 'object' then
        raise exception 'invalid_config: mỗi gói phải là object';
      end if;
      v_pkg_id := coalesce(v_pkg->>'id', '');
      if v_pkg_id !~ '^[a-z0-9_-]{2,20}$' then
        raise exception 'invalid_config: mã gói (%) chỉ gồm chữ thường, số, _ hoặc - (2..20 ký tự)', v_pkg_id;
      end if;
      if v_pkg_id = any(v_seen_ids) then
        raise exception 'invalid_config: mã gói bị trùng (%)', v_pkg_id;
      end if;
      v_seen_ids := array_append(v_seen_ids, v_pkg_id);

      if coalesce(jsonb_typeof(v_pkg->'amount'), '') <> 'number'
         or coalesce(jsonb_typeof(v_pkg->'credits'), '') <> 'number' then
        raise exception 'invalid_config: gói % cần amount và credits là số', v_pkg_id;
      end if;
      v_pkg_amt := (v_pkg->>'amount')::numeric;
      v_pkg_cr := (v_pkg->>'credits')::numeric;
      if v_pkg_amt < 1000 or v_pkg_amt > 10000000 or v_pkg_amt <> trunc(v_pkg_amt) then
        raise exception 'invalid_config: giá gói % phải là số nguyên 1.000..10.000.000đ', v_pkg_id;
      end if;
      if v_pkg_cr < 1 or v_pkg_cr > 10000 or v_pkg_cr <> trunc(v_pkg_cr) then
        raise exception 'invalid_config: số lượt gói % phải là số nguyên 1..10.000', v_pkg_id;
      end if;
      if coalesce(jsonb_typeof(v_pkg->'enabled'), '') <> 'boolean'
         or coalesce(jsonb_typeof(v_pkg->'hot'), '') <> 'boolean' then
        raise exception 'invalid_config: gói % cần enabled và hot là true/false', v_pkg_id;
      end if;
      if coalesce(jsonb_typeof(v_pkg->'label'), '') <> 'string'
         or coalesce(jsonb_typeof(v_pkg->'sub'), '') <> 'string' then
        raise exception 'invalid_config: gói % cần label và sub là chuỗi', v_pkg_id;
      end if;
      if char_length(v_pkg->>'label') > 60 or char_length(v_pkg->>'sub') > 60 then
        raise exception 'invalid_config: gói % có label/sub vượt quá 60 ký tự', v_pkg_id;
      end if;
      if (v_pkg->>'enabled')::boolean then
        v_enabled_count := v_enabled_count + 1;
      end if;
    end loop;
    if v_enabled_count < 1 then
      raise exception 'invalid_config: phải bật ít nhất 1 gói nạp';
    end if;
  end if;

  -- ===== Optimistic lock + ghi trong cùng giao dịch =====
  select * into v_cur
  from public.app_config
  where public.app_config.key = p_key
  for update;

  if not found then
    if p_expected_version <> 0 then
      raise exception 'version_conflict: chưa có cấu hình %, expected_version=%', p_key, p_expected_version
        using errcode = '40001';
    end if;
    v_next_ver := 1;
    insert into public.app_config (key, version, value_json, note, updated_by, updated_at)
    values (p_key, v_next_ver, p_value_json, coalesce(p_note, ''), auth.uid(), v_now);
  else
    if p_expected_version <> v_cur.version then
      raise exception 'version_conflict: version hiện tại là %, expected_version=%', v_cur.version, p_expected_version
        using errcode = '40001';
    end if;
    if p_key = 'tuition'
       and v_price_ver < coalesce((v_cur.value_json->>'priceVer')::numeric, 1) then
      raise exception 'invalid_config: không được hạ priceVer (hiện tại %, mới %)',
        (v_cur.value_json->>'priceVer'), v_price_ver;
    end if;
    v_next_ver := v_cur.version + 1;
    update public.app_config
    set version = v_next_ver,
        value_json = p_value_json,
        note = coalesce(p_note, ''),
        updated_by = auth.uid(),
        updated_at = v_now
    where public.app_config.key = p_key;
  end if;

  insert into public.app_config_history (
    config_key, version, value_json, note, action, restored_from_version, created_by, created_at
  )
  values (
    p_key, v_next_ver, p_value_json, coalesce(p_note, ''), p_action, p_restored_from_version, auth.uid(), v_now
  );

  return query
    select c.key, c.version, c.value_json, c.note, c.updated_at
    from public.app_config c
    where c.key = p_key;
end;
$$;

revoke all on function public.publish_app_config(text, integer, jsonb, text, text, integer) from public, anon;
grant execute on function public.publish_app_config(text, integer, jsonb, text, text, integer) to authenticated;

-- Cập nhật hàm điều chỉnh lượt: bắt buộc lý do (p_note) và ghi nhận actor_id.
drop function if exists public.admin_adjust_credits(uuid, integer, text);
create or replace function public.admin_adjust_credits(
  p_user_id uuid,
  p_delta integer,
  p_note text,
  p_actor_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_balance integer;
  v_clean_note text;
begin
  v_clean_note := btrim(coalesce(p_note, ''));
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000 then
    raise exception 'invalid_delta: số lượt điều chỉnh phải khác 0 và trong khoảng -1000..1000';
  end if;
  if char_length(v_clean_note) < 3 or char_length(v_clean_note) > 200 then
    raise exception 'invalid_note: bắt buộc nhập lý do (3..200 ký tự)';
  end if;

  insert into public.ai_credit_wallets (user_id, bonus_credits, updated_at)
  values (p_user_id, greatest(0, p_delta), now())
  on conflict (user_id) do update
    set bonus_credits = greatest(0, public.ai_credit_wallets.bonus_credits + p_delta),
        updated_at = now()
  returning bonus_credits into v_new_balance;

  insert into public.ai_credit_logs (user_id, delta, reason, note, actor_id)
  values (p_user_id, p_delta, 'gift', v_clean_note, p_actor_id);

  return v_new_balance;
end;
$$;

revoke all on function public.admin_adjust_credits(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_adjust_credits(uuid, integer, text, uuid) to service_role;
