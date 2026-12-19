-- Deleting a site, by a network admin (the admin's Network screen).
--
-- Everything the site holds goes with its row, in one transaction: pages
-- with their revisions and approvals, form submissions, the media library's
-- rows, settings, domains and memberships. Accounts stay: a person keeps
-- their sign-in and their roles on other sites.
--
-- The files themselves are in Storage, which SQL doesn't reach: the function
-- returns their paths and the server removes them afterwards
-- (deleteSite in the package).
--
-- The default site can't be deleted. p_key has to be the site's key: the
-- caller passes what the person typed to confirm.
--
-- Error codes: 42501 not a network admin, CE404 no such site, CE400 the
-- default site, or a key that isn't this site's.

create function public.cera_delete_site(p_site uuid, p_key text, p_acting uuid) returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_site public.cera_sites;
  v_paths text[];
begin
  perform public.cera_assert_network_admin(p_acting);
  select * into v_site from public.cera_sites s where s.id = p_site for update;
  if not found then
    raise exception 'cera: no site %', p_site using errcode = 'CE404';
  end if;
  if v_site.is_default then
    raise exception 'cera: the default site can''t be deleted' using errcode = 'CE400';
  end if;
  if p_key is distinct from v_site.key then
    raise exception 'cera: % is not the key of the site to delete', coalesce(p_key, 'null') using errcode = 'CE400';
  end if;

  select coalesce(array_agg(m.path), '{}') into v_paths from public.cera_media m where m.site_id = p_site;

  -- Submissions hold their form's page (on delete restrict), so they go first.
  delete from public.cera_form_submissions where site_id = p_site;
  delete from public.cera_approval_events where site_id = p_site;
  delete from public.cera_approvals where site_id = p_site;
  delete from public.cera_page_revisions where site_id = p_site;
  delete from public.cera_pages where site_id = p_site;
  delete from public.cera_media where site_id = p_site;
  -- Settings, domains and memberships go with the row (on delete cascade).
  delete from public.cera_sites where id = p_site;
  return v_paths;
end
$$;

revoke all on function public.cera_delete_site(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.cera_delete_site(uuid, text, uuid) to service_role;
