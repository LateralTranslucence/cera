-- Managing the network: a site's row, name, path prefix and domains, by
-- network admins (the admin's Network screen).
--
-- A site is defined in code (defineSite); its row here is what gives it a
-- name and addresses. Only the service role calls these, with the acting
-- user's id from a verified session.
--
-- Error codes: 42501 not a network admin, CE404 no such site, CE400 bad
-- input, CE409 the address is taken (a prefix or domain another site has,
-- or a prefix that is another site's key).

create function public.cera_assert_network_admin(p_user uuid) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if not public.cera_is_network_admin(p_user) then
    raise exception 'cera: user % may not manage the network', p_user using errcode = '42501';
  end if;
end
$$;

-- Adds the row for a site defined in code. Returns its id.
create function public.cera_add_site(p_key text, p_name text, p_acting uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.cera_assert_network_admin(p_acting);
  if p_key is null or p_key !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'cera: % can''t be a site''s key', coalesce(p_key, 'null') using errcode = 'CE400';
  end if;
  if exists (select 1 from public.cera_sites s where s.key = p_key) then
    raise exception 'cera: the site % exists already', p_key using errcode = 'CE409';
  end if;
  -- On hosts that are no site's domain a site answers to its key, so no other site's prefix may be it.
  if exists (select 1 from public.cera_sites s where s.path_prefix = p_key) then
    raise exception 'cera: % is another site''s path prefix', p_key using errcode = 'CE409';
  end if;
  insert into public.cera_sites (key, name) values (p_key, coalesce(nullif(btrim(p_name), ''), p_key)) returning id into v_id;
  return v_id;
end
$$;

-- A site's name and path prefix (null or '': reached by its domains only).
create function public.cera_save_site(p_site uuid, p_name text, p_path_prefix text, p_acting uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix text := nullif(btrim(coalesce(p_path_prefix, '')), '');
  v_site public.cera_sites;
begin
  perform public.cera_assert_network_admin(p_acting);
  select * into v_site from public.cera_sites s where s.id = p_site for update;
  if not found then
    raise exception 'cera: site % not found', p_site using errcode = 'CE404';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'cera: a site needs a name' using errcode = 'CE400';
  end if;
  if v_prefix is not null then
    if v_site.is_default then
      raise exception 'cera: the default site has no path prefix' using errcode = 'CE400';
    end if;
    if v_prefix !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or v_prefix in ('admin', 'api', 'sites') then
      raise exception 'cera: % can''t be a path prefix', v_prefix using errcode = 'CE400';
    end if;
    if exists (select 1 from public.cera_sites s where s.id <> p_site and (s.path_prefix = v_prefix or s.key = v_prefix)) then
      raise exception 'cera: the path prefix % is taken', v_prefix using errcode = 'CE409';
    end if;
  end if;
  update public.cera_sites s set name = btrim(p_name), path_prefix = v_prefix where s.id = p_site;
end
$$;

-- Replaces a site's domains. p_primary is the one its links use: one of
-- p_domains, or null for the first. Domains are lowercased; a port, a
-- scheme or a path is refused.
create function public.cera_set_site_domains(p_site uuid, p_domains text[], p_primary text, p_acting uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_domains text[];
  v_primary text := nullif(lower(btrim(coalesce(p_primary, ''))), '');
  v_domain text;
begin
  perform public.cera_assert_network_admin(p_acting);
  perform 1 from public.cera_sites s where s.id = p_site for update;
  if not found then
    raise exception 'cera: site % not found', p_site using errcode = 'CE404';
  end if;
  select coalesce(array_agg(distinct d), '{}') into v_domains
  from (select lower(btrim(u)) as d from unnest(coalesce(p_domains, '{}')) u) t where d <> '';
  foreach v_domain in array v_domains loop
    if v_domain !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$' then
      raise exception 'cera: % isn''t a domain', v_domain using errcode = 'CE400';
    end if;
    if exists (select 1 from public.cera_site_domains d where d.domain = v_domain and d.site_id <> p_site) then
      raise exception 'cera: the domain % belongs to another site', v_domain using errcode = 'CE409';
    end if;
  end loop;
  if v_primary is not null and not (v_primary = any (v_domains)) then
    raise exception 'cera: the primary domain % isn''t one of the site''s', v_primary using errcode = 'CE400';
  end if;
  if v_primary is null and cardinality(v_domains) > 0 then
    v_primary := (select min(d) from unnest(v_domains) d);
  end if;

  delete from public.cera_site_domains d where d.site_id = p_site;
  insert into public.cera_site_domains (domain, site_id, is_primary)
  select d, p_site, d = v_primary from unnest(v_domains) d;
end
$$;

revoke execute on function public.cera_assert_network_admin(uuid) from public, anon, authenticated;
revoke execute on function public.cera_add_site(text, text, uuid) from public, anon, authenticated;
revoke execute on function public.cera_save_site(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.cera_set_site_domains(uuid, text[], text, uuid) from public, anon, authenticated;

grant execute on function public.cera_assert_network_admin(uuid) to service_role;
grant execute on function public.cera_add_site(text, text, uuid) to service_role;
grant execute on function public.cera_save_site(uuid, text, text, uuid) to service_role;
grant execute on function public.cera_set_site_domains(uuid, text[], text, uuid) to service_role;
