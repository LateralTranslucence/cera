-- A site's settings (defineSettings in the package): one row of cera_settings
-- per site, under the key 'site', holding { group: { field: value } }. Like
-- the approval settings they're readable by staff only; the site's server
-- reads them with the secret key.
--
-- Editors may save them (a definition can ask for admins, which the package
-- checks); every other key, approvals included, stays for admins.
--
-- Files and pages the settings use count as used, as a page's do: a file
-- can't be deleted, replacing one updates the settings, and the settings are
-- listed where uses are (contentType 'cera_settings', the site's id).
--
-- All of these are replaced in place, so they keep their grants.

create or replace function public.cera_save_settings(p_key text, p_value jsonb, p_expected_version integer, p_user uuid, p_site uuid default null) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_site    uuid := public.cera_site_or_default(p_site);
  v_version integer;
begin
  if public.cera_role_rank(public.cera_user_role(p_user, v_site)) < (case when p_key = 'site' then 3 else 4 end) then
    raise exception 'cera: user % may not change settings', p_user using errcode = '42501';
  end if;
  if p_key = 'approvals' and not public.cera_valid_approvals(p_value) then
    raise exception 'cera: invalid approval settings' using errcode = 'CE400';
  end if;

  if p_key = 'site' and jsonb_typeof(p_value) is distinct from 'object' then
    raise exception 'cera: a site''s settings are an object' using errcode = 'CE400';
  end if;

  if coalesce(p_expected_version, 0) = 0 then
    insert into public.cera_settings (site_id, key, value, updated_by) values (v_site, p_key, p_value, p_user)
    on conflict (site_id, key) do nothing
    returning version into v_version;
  else
    update public.cera_settings
    set value = p_value, version = version + 1, updated_at = now(), updated_by = p_user
    where site_id = v_site and key = p_key and version = p_expected_version
    returning version into v_version;
  end if;
  if v_version is null then
    raise exception 'cera: settings were changed by someone else' using errcode = 'CE409';
  end if;
  return jsonb_build_object('version', v_version);
end
$$;

-- As in cera_media_editing, with settings.
create or replace function public.cera_media_usage(p_path text) returns jsonb
language sql stable
set search_path = ''
as $$
  with uses as (
    select p.id, p.title, p.slug, p.content_type, true as draft, false as live
    from public.cera_pages p
    where strpos(p.boxes::text || p.panels::text, p_path) > 0
    union all
    select r.page_id, r.title, r.slug, r.content_type, false, true
    from public.cera_page_revisions r
    where r.is_published and strpos(r.boxes::text || r.panels::text, p_path) > 0
    union all
    select s.site_id, 'Settings', 'settings', 'cera_settings', true, true
    from public.cera_settings s
    where s.key = 'site' and strpos(s.value::text, p_path) > 0
  )
  select coalesce(jsonb_agg(u order by u.title, u.slug), '[]'::jsonb)
  from (
    select id,
           -- Prefer the working copy's title and address: they're what editors see.
           (array_agg(title order by draft desc))[1] as title,
           (array_agg(slug order by draft desc))[1] as slug,
           (array_agg(content_type order by draft desc))[1] as "contentType",
           bool_or(draft) as draft,
           bool_or(live) as live
    from uses
    where coalesce(p_path, '') <> ''
    group by id
  ) u
$$;

-- As in cera_approvals, with settings.
create or replace function public.cera_media_in_use(p_path text) returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(p_path, '') <> '' and (
    exists (select 1 from public.cera_settings s where s.key = 'site' and strpos(s.value::text, p_path) > 0)
    or exists (select 1 from public.cera_pages p where strpos(p.boxes::text || p.panels::text, p_path) > 0)
    or exists (
      select 1 from public.cera_page_revisions r
      where (
          r.is_published
          or (r.kind = 'schedule' and r.schedule_status = 'pending')
          or (r.kind = 'submit' and exists (select 1 from public.cera_approvals a where a.revision_id = r.id and a.status = 'pending'))
        )
        and strpos(r.boxes::text || r.panels::text, p_path) > 0
    )
  )
$$;

-- As in cera_sites, with settings: `pages` counts them too.
create or replace function public.cera_replace_media(p_id uuid, p_media jsonb, p_user uuid) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.cera_media;
  v_site uuid;
  v_old_path text;
  v_pages integer;
  v_settings integer;
  v_swap jsonb;
  v_type text;
begin
  select * into v_row from public.cera_media where id = p_id for update;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: media % not found', p_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_editor(v_row.site_id, p_user);
  if coalesce(p_media ->> 'kind', v_row.kind) <> v_row.kind then
    raise exception 'cera: a % can only be replaced with another', v_row.kind using errcode = 'CE409';
  end if;
  v_site := v_row.site_id;
  v_old_path := v_row.path;

  for v_type in
    select distinct r.content_type from public.cera_page_revisions r
    where r.site_id = v_site
      and (r.is_published or (r.kind = 'schedule' and r.schedule_status = 'pending'))
      and strpos(r.boxes::text || r.panels::text, v_old_path) > 0
  loop
    perform public.cera_assert_approver(v_site, v_type, p_user);
  end loop;

  update public.cera_media
  set path = p_media ->> 'path',
      mime_type = p_media ->> 'mimeType',
      width = (p_media ->> 'width')::integer,
      height = (p_media ->> 'height')::integer,
      size_bytes = (p_media ->> 'sizeBytes')::bigint
  where id = p_id
  returning * into v_row;

  v_swap := jsonb_build_object('path', v_row.path, 'kind', v_row.kind, 'width', v_row.width, 'height', v_row.height);

  update public.cera_pages
  set boxes = public.cera_swap_media(boxes, p_id::text, v_old_path, v_swap),
      panels = public.cera_swap_media(panels, p_id::text, v_old_path, v_swap)
  where site_id = v_site and strpos(boxes::text || panels::text, v_old_path) > 0;
  get diagnostics v_pages = row_count;

  update public.cera_page_revisions r
  set boxes = public.cera_swap_media(boxes, p_id::text, v_old_path, v_swap),
      panels = public.cera_swap_media(panels, p_id::text, v_old_path, v_swap)
  where site_id = v_site
    and (
      is_published
      or (kind = 'schedule' and schedule_status = 'pending')
      or (kind = 'submit' and exists (select 1 from public.cera_approvals a where a.revision_id = r.id and a.status = 'pending'))
    )
    and strpos(boxes::text || panels::text, v_old_path) > 0;

  update public.cera_settings
  set value = public.cera_swap_media(value, p_id::text, v_old_path, v_swap)
  where site_id = v_site and key = 'site' and strpos(value::text, v_old_path) > 0;
  get diagnostics v_settings = row_count;

  return jsonb_build_object('item', public.cera_media_json(v_row), 'oldPath', v_old_path, 'pages', v_pages + v_settings);
end
$$;

-- As in cera_sites, with the site's settings.
create or replace function public.cera_page_links(p_page_id uuid) returns jsonb
language sql stable
set search_path = ''
as $$
  with target as (
    select p.site_id from public.cera_pages p where p.id = p_page_id
  ), uses as (
    select p.id, p.title, p.slug, p.content_type, true as draft, false as live
    from public.cera_pages p, target
    where p.site_id = target.site_id and p.id <> p_page_id and strpos(p.boxes::text || p.panels::text, p_page_id::text) > 0
    union all
    select r.page_id, r.title, r.slug, r.content_type, false, true
    from public.cera_page_revisions r, target
    where r.site_id = target.site_id and r.is_published and r.page_id <> p_page_id and strpos(r.boxes::text || r.panels::text, p_page_id::text) > 0
    union all
    select s.site_id, 'Settings', 'settings', 'cera_settings', true, true
    from public.cera_settings s, target
    where s.site_id = target.site_id and s.key = 'site' and strpos(s.value::text, p_page_id::text) > 0
  )
  select coalesce(jsonb_agg(u order by u.title, u.slug), '[]'::jsonb)
  from (
    select id,
           (array_agg(title order by draft desc))[1] as title,
           (array_agg(slug order by draft desc))[1] as slug,
           (array_agg(content_type order by draft desc))[1] as "contentType",
           bool_or(draft) as draft,
           bool_or(live) as live
    from uses
    group by id
  ) u
$$;
