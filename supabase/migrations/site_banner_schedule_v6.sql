-- site_banner_schedule_v6.sql
-- Mở rộng publish_app_config cho các trường tùy chọn của key 'site':
--   - banner.targetMode: 'all' | 'selected'
--   - banner.targetEmails: mảng email (tối đa 100 email)
--   - banner.startAt / banner.endAt: mốc thời gian ISO 8601 (tùy chọn)
--
-- Tương thích ngược hoàn toàn với các bản 'site' cũ chưa có các trường này.
-- Thay <YOUR_ADMIN_USER_ID> bằng UUID tài khoản admin trước khi chạy.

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
  v_img text;
  v_auto numeric;
  v_mode text;
  v_emails jsonb;
  v_em text;
  v_start_at text;
  v_end_at text;
  v_start_ts timestamptz;
  v_end_ts timestamptz;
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
    if (v_banner->>'enabled')::boolean and btrim(v_msg) = '' and coalesce(btrim(v_banner->>'imageUrl'), '') = '' then
      raise exception 'invalid_config: bật thông báo nổi thì phải có nội dung hoặc ảnh';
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
    if (v_banner ? 'imageUrl') then
      if coalesce(jsonb_typeof(v_banner->'imageUrl'), '') <> 'string' then
        raise exception 'invalid_config: banner.imageUrl phải là chuỗi';
      end if;
      v_img := v_banner->>'imageUrl';
      if v_img <> '' and not (
           (v_img ~* '^https?://[^\s]+$')
           or (v_img ~ '^/[^\s]*$' and v_img !~ '^//')
         ) then
        raise exception 'invalid_config: banner.imageUrl phải để trống, bắt đầu bằng http(s):// hoặc /';
      end if;
      if char_length(v_img) > 500 then
        raise exception 'invalid_config: imageUrl tối đa 500 ký tự';
      end if;
    end if;
    if coalesce(jsonb_typeof(v_banner->'autoHideSec'), '') <> 'number' then
      raise exception 'invalid_config: banner.autoHideSec phải là số';
    end if;
    v_auto := (v_banner->>'autoHideSec')::numeric;
    if v_auto < 0 or v_auto > 3600 or v_auto <> trunc(v_auto) then
      raise exception 'invalid_config: banner.autoHideSec phải là số nguyên 0..3600';
    end if;
    -- Đối tượng nhận thông báo (tùy chọn)
    v_mode := coalesce(v_banner->>'targetMode', 'all');
    if v_mode not in ('all', 'selected') then
      raise exception 'invalid_config: targetMode phải là all hoặc selected';
    end if;
    if (v_banner ? 'targetEmails') then
      v_emails := v_banner->'targetEmails';
      if coalesce(jsonb_typeof(v_emails), '') <> 'array' then
        raise exception 'invalid_config: targetEmails phải là mảng';
      end if;
      if jsonb_array_length(v_emails) > 100 then
        raise exception 'invalid_config: tối đa 100 email nhận thông báo';
      end if;
      for v_em in select jsonb_array_elements_text(v_emails)
      loop
        if v_em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
          raise exception 'invalid_config: email không hợp lệ (%)', v_em;
        end if;
      end loop;
    end if;
    if (v_banner->>'enabled')::boolean and v_mode = 'selected'
       and (v_emails is null or jsonb_array_length(v_emails) = 0) then
      raise exception 'invalid_config: chọn chỉ người được chọn thì phải có ít nhất 1 email';
    end if;
    -- Lịch hiển thị (tùy chọn)
    v_start_at := coalesce(v_banner->>'startAt', '');
    v_end_at := coalesce(v_banner->>'endAt', '');
    if v_start_at <> '' then
      begin
        v_start_ts := v_start_at::timestamptz;
      exception when others then
        raise exception 'invalid_config: startAt không phải ngày giờ hợp lệ';
      end;
    end if;
    if v_end_at <> '' then
      begin
        v_end_ts := v_end_at::timestamptz;
      exception when others then
        raise exception 'invalid_config: endAt không phải ngày giờ hợp lệ';
      end;
    end if;
    if v_start_ts is not null and v_end_ts is not null and v_end_ts <= v_start_ts then
      raise exception 'invalid_config: endAt phải sau startAt';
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
