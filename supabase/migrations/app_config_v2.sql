-- app_config v2: mở rộng publish_app_config cho các key 'tuition' | 'site' | 'prompts'.
-- Chạy SAU supabase/migrations/app_config.sql. KHÔNG đụng billing, AI credits, dữ liệu sinh viên.
-- Thay <YOUR_ADMIN_USER_ID> bằng UUID tài khoản admin (Authentication -> Users) trước khi chạy.
--
-- Không đổi bảng, RLS hay quyền:
--   - app_config: ai cũng đọc được; chỉ admin ghi.
--   - app_config_history: CHỈ admin đọc/thêm.
-- Chỉ thay thân hàm publish_app_config (cùng chữ ký) để kiểm tra dữ liệu theo từng key.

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
  v_now timestamptz := now();
begin
  if auth.uid() is null or auth.uid() <> '<YOUR_ADMIN_USER_ID>'::uuid then
    raise exception 'permission_denied: chỉ quản trị viên mới được xuất bản cấu hình'
      using errcode = '42501';
  end if;

  if p_key is null or p_key not in ('tuition', 'site', 'prompts') then
    raise exception 'invalid_key: key phải là tuition, site hoặc prompts';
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
