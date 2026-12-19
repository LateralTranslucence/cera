-- Several sites in one install.
--
-- Model
--   cera_sites         one row per site. `key` matches the site's definition
--                      in code; `path_prefix` serves it under a path when it
--                      has no domain (/prefix/…). One site is the default: a
--                      page or file saved without naming a site belongs to
--                      it, which is what an install with one site does.
--   cera_site_domains  the hosts that serve a site.
--   cera_members       a person's role on a site.
--
-- Pages, media, settings, form submissions and approvals each belong to one
-- site (site_id). A page's revisions, submissions and approval requests take
-- their site from the page (a trigger), and a page or file never moves to
-- another site. Slugs are unique per site and scope. A site's action never
-- changes another site's pages.
--
-- Roles
--   A person's role is per site (cera_members), no longer
--   app_metadata.cera_role. A network admin (app_metadata.cera_network_admin,
--   which users can't set themselves) is an admin on every site. Roles are
--   read fresh on every check, for reads as well as writes, so a change
--   applies at once.
--
-- Upgrading
--   Everything there is moves to a site called "default". Each account's
--   cera_role becomes its role on that site, and its admins become network
--   admins, so they can add sites.
--
-- Error codes, as in cera_init: 42501 the user's role on the site may not do
-- this, CE404 not found (also: a page saved to a site it isn't on), CE409
-- conflict, CE400 bad input (also: no site named and no default site).

/* ------------------------------------------------------------------ */
/* Sites, domains and members                                          */
/* ------------------------------------------------------------------ */

create table public.cera_sites (
  id           uuid primary key default gen_random_uuid(),
  -- The site's name in code (defineSite's key). Stable: files are stored under it.
  key          text not null unique,
  name         text not null default '',
  -- Serves the site at /<path_prefix>/… on hosts that aren't a site's domain. Null: only by domain.
  path_prefix  text unique,
  is_default   boolean not null default false,
  created_at   timestamptz not null default now(),
  constraint cera_sites_key_format check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint cera_sites_path_prefix_format check (path_prefix ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- Addresses Cera or Next.js use themselves.
  constraint cera_sites_path_prefix_free check (path_prefix not in ('admin', 'api', 'sites'))
);

create unique index cera_sites_one_default on public.cera_sites ((true)) where is_default;

create table public.cera_site_domains (
  -- A host as browsers send it, lowercase and without a port: example.com, www.example.com, shop.localhost.
  domain      text primary key,
  site_id     uuid not null references public.cera_sites (id) on delete cascade,
  -- The one the site's links and emails use.
  is_primary  boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint cera_site_domains_format check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$')
);

create index cera_site_domains_site on public.cera_site_domains (site_id);
create unique index cera_site_domains_one_primary on public.cera_site_domains (site_id) where is_primary;

create table public.cera_members (
  site_id     uuid not null references public.cera_sites (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('admin', 'editor', 'author', 'viewer')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (site_id, user_id)
);

create index cera_members_user on public.cera_members (user_id);

/* ------------------------------------------------------------------ */
/* Upgrading: everything there is belongs to the default site          */
/* ------------------------------------------------------------------ */

insert into public.cera_sites (key, name, is_default) values ('default', 'Default site', true);

insert into public.cera_members (site_id, user_id, role)
select s.id, u.id, u.raw_app_meta_data ->> 'cera_role'
from auth.users u, public.cera_sites s
where s.is_default and u.raw_app_meta_data ->> 'cera_role' in ('admin', 'editor', 'author', 'viewer');

-- The admins so far managed the whole install, so they stay able to.
do $$
begin
  update auth.users
  set raw_app_meta_data = raw_app_meta_data || '{"cera_network_admin": true}'::jsonb
  where raw_app_meta_data ->> 'cera_role' = 'admin';
exception when insufficient_privilege then
  raise notice 'cera: could not mark the admins as network admins (no access to auth.users). Set app_metadata.cera_network_admin on one account to manage sites.';
end
$$;

alter table public.cera_pages add column site_id uuid references public.cera_sites (id) on delete restrict;
update public.cera_pages set site_id = (select id from public.cera_sites where is_default);
alter table public.cera_pages
  alter column site_id set not null,
  drop constraint cera_pages_slug_unique,
  add constraint cera_pages_slug_unique unique (site_id, slug_scope, slug);
create index cera_pages_site_type on public.cera_pages (site_id, content_type);

alter table public.cera_page_revisions add column site_id uuid references public.cera_sites (id);
update public.cera_page_revisions r set site_id = p.site_id from public.cera_pages p where p.id = r.page_id;
alter table public.cera_page_revisions alter column site_id set not null;
drop index public.cera_page_revisions_published_slug;
create unique index cera_page_revisions_published_slug
  on public.cera_page_revisions (site_id, slug_scope, slug) where is_published;

alter table public.cera_media add column site_id uuid references public.cera_sites (id) on delete restrict;
update public.cera_media set site_id = (select id from public.cera_sites where is_default);
alter table public.cera_media alter column site_id set not null;
drop index public.cera_media_created_at;
create index cera_media_created_at on public.cera_media (site_id, created_at desc);

alter table public.cera_settings add column site_id uuid references public.cera_sites (id) on delete cascade;
update public.cera_settings set site_id = (select id from public.cera_sites where is_default);
alter table public.cera_settings
  alter column site_id set not null,
  drop constraint cera_settings_pkey,
  add primary key (site_id, key);

alter table public.cera_form_submissions add column site_id uuid references public.cera_sites (id);
update public.cera_form_submissions s set site_id = p.site_id from public.cera_pages p where p.id = s.form_id;
alter table public.cera_form_submissions alter column site_id set not null;
create index cera_form_submissions_site on public.cera_form_submissions (site_id, created_at desc);

alter table public.cera_approvals add column site_id uuid references public.cera_sites (id);
update public.cera_approvals a set site_id = p.site_id from public.cera_pages p where p.id = a.page_id;
alter table public.cera_approvals alter column site_id set not null;
create index cera_approvals_site_pending on public.cera_approvals (site_id, submitted_at) where status = 'pending';

alter table public.cera_approval_events add column site_id uuid references public.cera_sites (id);
update public.cera_approval_events e set site_id = p.site_id from public.cera_pages p where p.id = e.page_id;
alter table public.cera_approval_events alter column site_id set not null;

-- Visitors' column-by-column grants (cera_private_boxes) need the new column named.
grant select (site_id) on public.cera_pages, public.cera_page_revisions to anon;

/* ------------------------------------------------------------------ */
/* A row's site comes from its page, and never changes                 */
/* ------------------------------------------------------------------ */

-- For rows that hang off a page: tg_argv[0] is the column with the page's id.
create function public.cera_site_from_page() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_page uuid;
begin
  execute format('select ($1).%I', tg_argv[0]) using new into v_page;
  new.site_id := (select p.site_id from public.cera_pages p where p.id = v_page);
  return new;
end
$$;

create trigger cera_page_revisions_site before insert on public.cera_page_revisions
  for each row execute function public.cera_site_from_page('page_id');
create trigger cera_form_submissions_site before insert on public.cera_form_submissions
  for each row execute function public.cera_site_from_page('form_id');
create trigger cera_approvals_site before insert on public.cera_approvals
  for each row execute function public.cera_site_from_page('page_id');
create trigger cera_approval_events_site before insert on public.cera_approval_events
  for each row execute function public.cera_site_from_page('page_id');

create function public.cera_keep_site() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.site_id is distinct from old.site_id then
    raise exception 'cera: a row can''t move to another site' using errcode = 'CE400';
  end if;
  return new;
end
$$;

create trigger cera_pages_keep_site before update of site_id on public.cera_pages
  for each row execute function public.cera_keep_site();
create trigger cera_page_revisions_keep_site before update of site_id on public.cera_page_revisions
  for each row execute function public.cera_keep_site();
create trigger cera_media_keep_site before update of site_id on public.cera_media
  for each row execute function public.cera_keep_site();
create trigger cera_form_submissions_keep_site before update of site_id on public.cera_form_submissions
  for each row execute function public.cera_keep_site();
create trigger cera_approvals_keep_site before update of site_id on public.cera_approvals
  for each row execute function public.cera_keep_site();
create trigger cera_approval_events_keep_site before update of site_id on public.cera_approval_events
  for each row execute function public.cera_keep_site();

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

-- The policies and functions below replace everything that read the single role.
drop policy "staff read pages" on public.cera_pages;
drop policy "staff read all revisions" on public.cera_page_revisions;
drop policy "anyone reads media" on public.cera_media;
drop policy "editors read submissions" on public.cera_form_submissions;
drop policy "staff read settings" on public.cera_settings;
drop policy "staff read approvals" on public.cera_approvals;
drop policy "staff read approval events" on public.cera_approval_events;

drop function public.cera_role();
drop function public.cera_user_role(uuid);
drop function public.cera_assert_editor(uuid);
drop function public.cera_assert_author(uuid);
drop function public.cera_approval_tiers(text);
drop function public.cera_approval_someone_else();
drop function public.cera_awaiting_role(text, text);
drop function public.cera_assert_approver(text, uuid);
drop function public.cera_assert_publisher(text, uuid);
drop function public.cera_assert_slug_free(uuid, text, text);
drop function public.cera_save_settings(text, jsonb, integer, uuid);
drop function public.cera_pending_approvals();
drop function public.cera_page_summaries(text);
drop function public.cera_list_submissions(uuid, timestamptz, integer);
drop function public.cera_submission_counts();
drop function public.cera_unused_media(integer, timestamptz);

-- Whoever is calling, from their session.
create function public.cera_uid() returns uuid
language sql stable
set search_path = ''
as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

-- security definer: auth.users isn't readable by every role.
create function public.cera_is_network_admin(p_user uuid) returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select coalesce((select u.raw_app_meta_data -> 'cera_network_admin' = 'true'::jsonb from auth.users u where u.id = p_user), false)
$$;

-- A user's role on a site, read fresh: 'admin' for a network admin, else
-- their membership, else ''. Only the service role may call it.
create function public.cera_user_role(p_user uuid, p_site uuid) returns text
language sql stable
security definer
set search_path = ''
as $$
  select case
    when p_user is null or p_site is null then ''
    when public.cera_is_network_admin(p_user) then 'admin'
    else coalesce((select m.role from public.cera_members m where m.user_id = p_user and m.site_id = p_site), '')
  end
$$;

-- The caller's own role on a site ('' for none): the default site when none is named.
create function public.cera_site_role(p_site uuid default null) returns text
language sql stable
security definer
set search_path = ''
as $$
  select public.cera_user_role(public.cera_uid(), coalesce(p_site, (select s.id from public.cera_sites s where s.is_default)))
$$;

-- The sites where the caller has at least this role. Row-level security
-- uses it as `site_id in (select public.cera_my_sites())`, which Postgres
-- works out once per query rather than per row.
create function public.cera_my_sites(p_minimum text default 'viewer') returns setof uuid
language sql stable
security definer
set search_path = ''
as $$
  select s.id from public.cera_sites s
  where public.cera_role_rank(public.cera_user_role(public.cera_uid(), s.id)) >= greatest(public.cera_role_rank(p_minimum), 1)
$$;

create function public.cera_assert_author(p_site uuid, p_user uuid) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if public.cera_role_rank(public.cera_user_role(p_user, p_site)) < 2 then
    raise exception 'cera: user % may not edit pages', p_user using errcode = '42501';
  end if;
end
$$;

create function public.cera_assert_editor(p_site uuid, p_user uuid) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if public.cera_role_rank(public.cera_user_role(p_user, p_site)) < 3 then
    raise exception 'cera: user % may not edit pages', p_user using errcode = '42501';
  end if;
end
$$;

-- For something that wasn't found, so its site is unknown: refuses whoever
-- has this rank (cera_role_rank) on no site at all, before they're told so.
create function public.cera_assert_somewhere(p_user uuid, p_rank integer) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if not exists (select 1 from public.cera_sites s where public.cera_role_rank(public.cera_user_role(p_user, s.id)) >= p_rank) then
    raise exception 'cera: user % may not edit pages', p_user using errcode = '42501';
  end if;
end
$$;

-- The site that was named, or the default site when none was.
create function public.cera_site_or_default(p_site uuid) returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_site uuid := coalesce(p_site, (select s.id from public.cera_sites s where s.is_default));
begin
  if v_site is null then
    raise exception 'cera: no site was named and there is no default site' using errcode = 'CE400';
  end if;
  return v_site;
end
$$;

-- The site a page being saved belongs to: an existing page's own (a save
-- that names another is refused, as if the page weren't there), a new
-- page's from p_page ->> 'siteId', or the default site.
create function public.cera_page_site(p_page jsonb) returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_id    uuid := (p_page ->> 'id')::uuid;
  v_named uuid := nullif(p_page ->> 'siteId', '')::uuid;
  v_site  uuid;
begin
  select p.site_id into v_site from public.cera_pages p where p.id = v_id;
  if not found then
    return public.cera_site_or_default(v_named);
  end if;
  if v_named is not null and v_named <> v_site then
    raise exception 'cera: page % not found', v_id using errcode = 'CE404';
  end if;
  return v_site;
end
$$;

/* ------------------------------------------------------------------ */
/* Row-level security                                                  */
/* ------------------------------------------------------------------ */

create policy "staff read pages" on public.cera_pages
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

create policy "staff read all revisions" on public.cera_page_revisions
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

-- Each site has its own library. The files themselves stay public (the
-- bucket is); their list and details are for the site's staff.
create policy "staff read media" on public.cera_media
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

create policy "editors read submissions" on public.cera_form_submissions
  for select to authenticated
  using (site_id in (select public.cera_my_sites('editor')));

create policy "staff read settings" on public.cera_settings
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

create policy "staff read approvals" on public.cera_approvals
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

create policy "staff read approval events" on public.cera_approval_events
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

-- Sites, domains and members are written by the server only. Staff read
-- their own sites; a site's admins read who its members are. Visitors read
-- none of it: the server matches a request to a site with the secret key.
alter table public.cera_sites enable row level security;
alter table public.cera_site_domains enable row level security;
alter table public.cera_members enable row level security;
revoke all on public.cera_sites, public.cera_site_domains, public.cera_members from anon, authenticated;
grant select on public.cera_sites, public.cera_site_domains, public.cera_members to authenticated;
grant all on public.cera_sites, public.cera_site_domains, public.cera_members to service_role;

create policy "staff read their sites" on public.cera_sites
  for select to authenticated
  using (id in (select public.cera_my_sites()));

create policy "staff read their sites' domains" on public.cera_site_domains
  for select to authenticated
  using (site_id in (select public.cera_my_sites()));

create policy "people read their own roles, admins their site's" on public.cera_members
  for select to authenticated
  using (user_id = public.cera_uid() or site_id in (select public.cera_my_sites('admin')));

-- Who saved a page, for staff of any site and the server.
create or replace function public.cera_user_email(p_user uuid) returns text
language sql stable
security definer
set search_path = ''
as $$
  select u.email::text from auth.users u
  where u.id = p_user
    and (current_setting('role', true) = 'service_role' or exists (select 1 from public.cera_my_sites()))
$$;

/* ------------------------------------------------------------------ */
/* Members                                                             */
/* ------------------------------------------------------------------ */

-- Sets someone's role on a site, or removes them from it with a null role.
-- p_acting must be an admin there. Unless p_acting is a network admin, they
-- can't change their own role, and the site keeps at least one admin, so it
-- can't lose its admins. Error codes: 42501 not an admin (or their own
-- role), CE404 no such site or account, CE409 the site's only admin, CE400
-- not a role.
create function public.cera_set_member(p_site uuid, p_user uuid, p_role text, p_acting uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_network boolean := public.cera_is_network_admin(p_acting);
  v_current text;
begin
  if public.cera_user_role(p_acting, p_site) <> 'admin' then
    raise exception 'cera: user % may not manage people on this site', p_acting using errcode = '42501';
  end if;
  if p_role is not null and public.cera_role_rank(p_role) = 0 then
    raise exception 'cera: unknown role %', p_role using errcode = 'CE400';
  end if;
  -- One change to a site's members at a time, so two can't each remove "the other" admin.
  perform 1 from public.cera_sites s where s.id = p_site for update;
  if not found then
    raise exception 'cera: site % not found', p_site using errcode = 'CE404';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'cera: account % not found', p_user using errcode = 'CE404';
  end if;

  select m.role into v_current from public.cera_members m where m.site_id = p_site and m.user_id = p_user;
  if not v_network then
    if p_user = p_acting then
      raise exception 'cera: you can''t change your own role' using errcode = '42501';
    end if;
    if v_current = 'admin' and p_role is distinct from 'admin'
       and (select count(*) from public.cera_members m where m.site_id = p_site and m.role = 'admin') <= 1 then
      raise exception 'cera: this is the site''s only admin' using errcode = 'CE409';
    end if;
  end if;

  if p_role is null then
    delete from public.cera_members m where m.site_id = p_site and m.user_id = p_user;
  else
    insert into public.cera_members (site_id, user_id, role) values (p_site, p_user, p_role)
    on conflict (site_id, user_id) do update set role = excluded.role, updated_at = now();
  end if;
end
$$;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

-- As in cera_approvals, for one site (the default site when none is named).
-- The site's admins only.
create function public.cera_save_settings(p_key text, p_value jsonb, p_expected_version integer, p_user uuid, p_site uuid default null) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_site    uuid := public.cera_site_or_default(p_site);
  v_version integer;
begin
  if public.cera_user_role(p_user, v_site) <> 'admin' then
    raise exception 'cera: user % may not change settings', p_user using errcode = '42501';
  end if;
  if p_key = 'approvals' and not public.cera_valid_approvals(p_value) then
    raise exception 'cera: invalid approval settings' using errcode = 'CE400';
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

/* ------------------------------------------------------------------ */
/* Who may change a site's live pages                                  */
/* ------------------------------------------------------------------ */

-- These are cera_approvals' functions, reading the page's site's settings
-- and the user's role on that site.

create function public.cera_approval_tiers(p_site uuid, p_content_type text) returns text[]
language sql stable
set search_path = ''
as $$
  select coalesce(
    (select array_agg(t.role order by t.position)
     from public.cera_settings s, jsonb_array_elements_text(s.value -> 'tiers' -> p_content_type) with ordinality as t(role, position)
     where s.site_id = p_site and s.key = 'approvals' and jsonb_typeof(s.value -> 'tiers' -> p_content_type) = 'array'),
    '{}'::text[])
$$;

create function public.cera_approval_someone_else(p_site uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce((select (s.value ->> 'someoneElse')::boolean from public.cera_settings s where s.site_id = p_site and s.key = 'approvals'), false)
$$;

create function public.cera_awaiting_role(p_site uuid, p_content_type text, p_cleared text) returns text
language sql stable
set search_path = ''
as $$
  select coalesce(
    (select t.role from unnest(tiers.list) with ordinality as t(role, position)
     where public.cera_role_rank(t.role) > public.cera_role_rank(p_cleared)
     order by t.position limit 1),
    tiers.list[cardinality(tiers.list)],
    'editor')
  from (select public.cera_approval_tiers(p_site, p_content_type) as list) tiers
$$;

create function public.cera_assert_approver(p_site uuid, p_content_type text, p_user uuid) returns void
language plpgsql stable
set search_path = ''
as $$
declare
  v_tiers text[] := public.cera_approval_tiers(p_site, p_content_type);
begin
  perform public.cera_assert_editor(p_site, p_user);
  if public.cera_role_rank(public.cera_user_role(p_user, p_site)) < public.cera_role_rank(v_tiers[cardinality(v_tiers)]) then
    raise exception 'cera: changing live % pages needs % approval', p_content_type, v_tiers[cardinality(v_tiers)] using errcode = 'CE423';
  end if;
end
$$;

create function public.cera_assert_publisher(p_site uuid, p_content_type text, p_user uuid) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  perform public.cera_assert_approver(p_site, p_content_type, p_user);
  if cardinality(public.cera_approval_tiers(p_site, p_content_type)) > 0 and public.cera_approval_someone_else(p_site) then
    raise exception 'cera: publishing % pages needs someone else''s approval', p_content_type using errcode = 'CE423';
  end if;
end
$$;

-- The address a page would go live at isn't another live page's on its site.
create function public.cera_assert_slug_free(p_site uuid, p_page_id uuid, p_scope text, p_slug text) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.cera_page_revisions r
    where r.is_published and r.page_id <> p_page_id and r.site_id = p_site and r.slug_scope = p_scope and r.slug = p_slug
  ) then
    raise exception 'cera: slug % is live on another page', p_slug using errcode = '23505';
  end if;
end
$$;

create or replace function public.cera_log_approval(p_approval public.cera_approvals, p_action text, p_comment text, p_user uuid) returns void
language sql
set search_path = ''
as $$
  insert into public.cera_approval_events (approval_id, page_id, action, comment, role, created_by)
  values (p_approval.id, p_approval.page_id, p_action, nullif(btrim(p_comment), ''), nullif(public.cera_user_role(p_user, p_approval.site_id), ''), p_user)
$$;

/* ------------------------------------------------------------------ */
/* Saving, publishing and scheduling                                   */
/* ------------------------------------------------------------------ */

-- As in cera_approvals, on the page's site (cera_page_site): the user's role
-- there decides, and a new page is created there.
create or replace function public.cera_save_page(
  p_page jsonb,
  p_expected_version integer,
  p_publish boolean,
  p_user uuid
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_id       uuid := (p_page ->> 'id')::uuid;
  v_scope    text := coalesce(nullif(p_page ->> 'slugScope', ''), p_page ->> 'contentType');
  v_site     uuid := public.cera_page_site(p_page);
  v_version  integer;
  v_revision uuid;
begin
  perform public.cera_assert_author(v_site, p_user);
  if p_publish then
    perform public.cera_assert_publisher(v_site, p_page ->> 'contentType', p_user);
  end if;

  if coalesce(p_expected_version, 0) = 0 then
    insert into public.cera_pages (id, site_id, content_type, slug_scope, slug, title, boxes, panels, version, updated_by)
    values (
      v_id,
      v_site,
      p_page ->> 'contentType',
      v_scope,
      p_page ->> 'slug',
      coalesce(p_page ->> 'title', ''),
      coalesce(p_page -> 'boxes', '{}'::jsonb),
      coalesce(p_page -> 'panels', '[]'::jsonb),
      1,
      p_user
    )
    returning version into v_version;
  else
    update public.cera_pages p
    set slug       = p_page ->> 'slug',
        slug_scope = v_scope,
        title      = coalesce(p_page ->> 'title', ''),
        boxes      = coalesce(p_page -> 'boxes', '{}'::jsonb),
        panels     = coalesce(p_page -> 'panels', '[]'::jsonb),
        version    = p.version + 1,
        updated_at = now(),
        updated_by = p_user
    where p.id = v_id
      and p.content_type = p_page ->> 'contentType'
      and p.version = p_expected_version
    returning p.version into v_version;

    if not found then
      if exists (select 1 from public.cera_pages where id = v_id) then
        raise exception 'cera: page % was changed by someone else (expected version %)', v_id, p_expected_version
          using errcode = 'CE409';
      end if;
      raise exception 'cera: page % not found', v_id using errcode = 'CE404';
    end if;
  end if;

  -- The revision takes its site from the page (cera_site_from_page).
  insert into public.cera_page_revisions (page_id, page_version, kind, content_type, slug_scope, slug, title, boxes, panels, created_by)
  select p.id, p.version, case when p_publish then 'publish' else 'draft' end,
         p.content_type, p.slug_scope, p.slug, p.title, p.boxes, p.panels, p_user
  from public.cera_pages p where p.id = v_id
  returning id into v_revision;

  if p_publish then
    -- Unset the old live revision first: the partial unique index allows one per page.
    update public.cera_page_revisions set is_published = false
    where page_id = v_id and is_published and id <> v_revision;
    update public.cera_page_revisions set is_published = true where id = v_revision;
    -- What's live now is newer than any pending schedule or request.
    update public.cera_page_revisions set schedule_status = 'cancelled'
    where page_id = v_id and schedule_status = 'pending';
    perform public.cera_replace_approval(v_id, p_user);
  end if;

  return jsonb_build_object('id', v_id, 'version', v_version, 'revisionId', v_revision);
end
$$;

create or replace function public.cera_schedule_page(
  p_page jsonb,
  p_expected_version integer,
  p_publish_at timestamptz,
  p_user uuid
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_saved jsonb;
  v_id    uuid := (p_page ->> 'id')::uuid;
  v_site  uuid := public.cera_page_site(p_page);
begin
  perform public.cera_assert_publisher(v_site, p_page ->> 'contentType', p_user);
  if p_publish_at is null or p_publish_at <= now() then
    raise exception 'cera: the publish time must be in the future' using errcode = 'CE400';
  end if;
  -- Catch a slug that's already live elsewhere now, rather than when the schedule runs.
  perform public.cera_assert_slug_free(v_site, v_id, coalesce(nullif(p_page ->> 'slugScope', ''), p_page ->> 'contentType'), p_page ->> 'slug');

  v_saved := public.cera_save_page(p_page, p_expected_version, false, p_user);

  update public.cera_page_revisions set schedule_status = 'cancelled'
  where page_id = v_id and schedule_status = 'pending';
  update public.cera_page_revisions
  set kind = 'schedule', scheduled_for = p_publish_at, schedule_status = 'pending'
  where id = (v_saved ->> 'revisionId')::uuid;
  perform public.cera_replace_approval(v_id, p_user);

  return v_saved;
end
$$;

create or replace function public.cera_unpublish_page(p_page_id uuid, p_user uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_page public.cera_pages;
begin
  select * into v_page from public.cera_pages where id = p_page_id;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: page % not found', p_page_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_approver(v_page.site_id, v_page.content_type, p_user);
  update public.cera_page_revisions set is_published = false where page_id = p_page_id and is_published;
  update public.cera_page_revisions set schedule_status = 'cancelled' where page_id = p_page_id and schedule_status = 'pending';
end
$$;

create or replace function public.cera_cancel_schedule(p_page_id uuid, p_user uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_page public.cera_pages;
begin
  select * into v_page from public.cera_pages where id = p_page_id;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: page % not found', p_page_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_approver(v_page.site_id, v_page.content_type, p_user);
  update public.cera_page_revisions set schedule_status = 'cancelled'
  where page_id = p_page_id and schedule_status = 'pending';
end
$$;

create or replace function public.cera_restore_revision(
  p_page jsonb,
  p_from integer,
  p_expected_version integer,
  p_user uuid
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_saved jsonb;
  v_id    uuid := (p_page ->> 'id')::uuid;
begin
  perform public.cera_assert_author(public.cera_page_site(p_page), p_user);
  if not exists (select 1 from public.cera_page_revisions where page_id = v_id and page_version = p_from) then
    raise exception 'cera: page % has no version %', v_id, p_from using errcode = 'CE404';
  end if;
  if coalesce(p_expected_version, 0) = 0 then
    raise exception 'cera: restoring needs the current version of page %', v_id using errcode = 'CE409';
  end if;

  v_saved := public.cera_save_page(p_page, p_expected_version, false, p_user);
  update public.cera_page_revisions set restored_from = p_from where id = (v_saved ->> 'revisionId')::uuid;
  return v_saved;
end
$$;

-- As in cera_page_history, with the role the user has on the page's site.
create or replace function public.cera_delete_page(p_page_id uuid, p_expected_version integer, p_user uuid) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_page public.cera_pages;
begin
  select * into v_page from public.cera_pages where id = p_page_id for update;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: page % not found', p_page_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_editor(v_page.site_id, p_user);
  if v_page.version <> p_expected_version then
    raise exception 'cera: page % was changed by someone else (expected version %)', p_page_id, p_expected_version
      using errcode = 'CE409';
  end if;
  if exists (select 1 from public.cera_page_revisions where page_id = p_page_id and is_published) then
    raise exception 'cera: page % is live; unpublish it first', p_page_id using errcode = 'CE422';
  end if;

  -- Revisions (and any pending schedule) go with it: on delete cascade.
  delete from public.cera_pages where id = p_page_id;
  return jsonb_build_object('id', v_page.id, 'contentType', v_page.content_type, 'slug', v_page.slug);
end
$$;

-- As in cera_page_history, among the page's own site's pages.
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

/* ------------------------------------------------------------------ */
/* Submitting and deciding                                             */
/* ------------------------------------------------------------------ */

create or replace function public.cera_submit_page(
  p_page jsonb,
  p_expected_version integer,
  p_requested_for timestamptz,
  p_note text,
  p_user uuid
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_saved    jsonb;
  v_id       uuid := (p_page ->> 'id')::uuid;
  v_type     text := p_page ->> 'contentType';
  v_site     uuid := public.cera_page_site(p_page);
  v_approval public.cera_approvals;
begin
  perform public.cera_assert_author(v_site, p_user);
  if cardinality(public.cera_approval_tiers(v_site, v_type)) = 0 then
    raise exception 'cera: % pages don''t need approval', v_type using errcode = 'CE400';
  end if;
  if p_requested_for is not null and p_requested_for <= now() then
    raise exception 'cera: the publish time must be in the future' using errcode = 'CE400';
  end if;
  perform public.cera_assert_slug_free(v_site, v_id, coalesce(nullif(p_page ->> 'slugScope', ''), v_type), p_page ->> 'slug');

  v_saved := public.cera_save_page(p_page, p_expected_version, false, p_user);
  update public.cera_page_revisions set kind = 'submit' where id = (v_saved ->> 'revisionId')::uuid;

  perform public.cera_replace_approval(v_id, p_user);
  insert into public.cera_approvals (page_id, revision_id, page_version, content_type, cleared_role, requested_for, submitted_by)
  values (v_id, (v_saved ->> 'revisionId')::uuid, (v_saved ->> 'version')::integer, v_type, public.cera_user_role(p_user, v_site), p_requested_for, p_user)
  returning * into v_approval;
  perform public.cera_log_approval(v_approval, 'submitted', p_note, p_user);

  return v_saved || jsonb_build_object('approvalId', v_approval.id);
end
$$;

create or replace function public.cera_decide_approval(
  p_approval_id uuid,
  p_decision text,
  p_publish_at timestamptz,
  p_comment text,
  p_user uuid
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row      public.cera_approvals;
  v_revision public.cera_page_revisions;
  v_site     uuid;
  v_role     text;
  v_tiers    text[];
  v_outcome  text;
begin
  -- The request's site decides whose role counts.
  select a.site_id into v_site from public.cera_approvals a where a.id = p_approval_id;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: approval % not found', p_approval_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_editor(v_site, p_user);
  v_role := public.cera_user_role(p_user, v_site);
  if p_decision not in ('approve', 'send_back') then
    raise exception 'cera: unknown decision %', p_decision using errcode = 'CE400';
  end if;

  -- The page first, as saving does, so the two can't wait on each other.
  perform 1 from public.cera_pages
  where id = (select page_id from public.cera_approvals where id = p_approval_id) for update;
  select * into v_row from public.cera_approvals where id = p_approval_id for update;
  if not found then
    raise exception 'cera: approval % not found', p_approval_id using errcode = 'CE404';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'cera: approval % was already decided or replaced', p_approval_id using errcode = 'CE409';
  end if;

  if public.cera_role_rank(v_role) < public.cera_role_rank(public.cera_awaiting_role(v_site, v_row.content_type, v_row.cleared_role)) then
    raise exception 'cera: this needs a higher role''s approval' using errcode = 'CE423';
  end if;
  if v_row.submitted_by = p_user and public.cera_approval_someone_else(v_site) then
    raise exception 'cera: someone else must approve this' using errcode = 'CE423';
  end if;

  if p_decision = 'send_back' then
    update public.cera_approvals set status = 'sent_back' where id = v_row.id;
    v_outcome := 'sent_back';
  else
    if public.cera_role_rank(v_role) > public.cera_role_rank(v_row.cleared_role) then
      v_row.cleared_role := v_role;
    end if;
    v_tiers := public.cera_approval_tiers(v_site, v_row.content_type);

    if exists (select 1 from unnest(v_tiers) t(role) where public.cera_role_rank(t.role) > public.cera_role_rank(v_row.cleared_role)) then
      update public.cera_approvals set cleared_role = v_row.cleared_role where id = v_row.id;
      v_outcome := 'approved';
    else
      if p_publish_at is not null and p_publish_at <= now() then
        raise exception 'cera: the publish time must be in the future' using errcode = 'CE400';
      end if;
      select * into v_revision from public.cera_page_revisions where id = v_row.revision_id;
      perform public.cera_assert_slug_free(v_site, v_revision.page_id, v_revision.slug_scope, v_revision.slug);

      -- What was just approved is newer than any pending schedule.
      update public.cera_page_revisions set schedule_status = 'cancelled'
      where page_id = v_row.page_id and schedule_status = 'pending';
      if p_publish_at is null then
        update public.cera_page_revisions set is_published = false
        where page_id = v_row.page_id and is_published;
        update public.cera_page_revisions set is_published = true, kind = 'publish' where id = v_row.revision_id;
        v_outcome := 'published';
      else
        update public.cera_page_revisions
        set kind = 'schedule', scheduled_for = p_publish_at, schedule_status = 'pending'
        where id = v_row.revision_id;
        v_outcome := 'scheduled';
      end if;
      update public.cera_approvals set status = 'approved', cleared_role = v_row.cleared_role where id = v_row.id;
    end if;
  end if;

  perform public.cera_log_approval(v_row, v_outcome, p_comment, p_user);
  return jsonb_build_object('pageId', v_row.page_id, 'version', v_row.page_version, 'outcome', v_outcome);
end
$$;

create or replace function public.cera_withdraw_approval(p_approval_id uuid, p_user uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_row public.cera_approvals;
begin
  select * into v_row from public.cera_approvals where id = p_approval_id for update;
  if not found then
    perform public.cera_assert_somewhere(p_user, 2);
    raise exception 'cera: approval % not found', p_approval_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_author(v_row.site_id, p_user);
  if v_row.submitted_by is distinct from p_user then
    raise exception 'cera: only whoever submitted it may withdraw it' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'cera: approval % was already decided or replaced', p_approval_id using errcode = 'CE409';
  end if;
  update public.cera_approvals set status = 'withdrawn' where id = v_row.id;
  perform public.cera_log_approval(v_row, 'withdrawn', null, p_user);
end
$$;

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

create or replace function public.cera_page_approval(p_page_id uuid) returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id,
    'status', a.status,
    'version', a.page_version,
    'awaiting', case when a.status = 'pending' then public.cera_awaiting_role(a.site_id, a.content_type, a.cleared_role) end,
    'requestedFor', a.requested_for,
    'submittedAt', a.submitted_at,
    'submittedBy', a.submitted_by,
    'submittedByEmail', public.cera_user_email(a.submitted_by),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'action', e.action, 'at', e.created_at, 'by', public.cera_user_email(e.created_by), 'role', e.role, 'comment', e.comment
      ) order by e.id), '[]'::jsonb)
      from public.cera_approval_events e where e.approval_id = a.id
    )
  )
  from (
    select * from public.cera_approvals
    where page_id = p_page_id
    order by page_version desc limit 1
  ) a
  where a.status = 'pending'
    or (a.status = 'sent_back' and not exists (
      select 1 from public.cera_page_revisions r
      where r.page_id = p_page_id and r.page_version > a.page_version and (r.is_published or r.schedule_status = 'pending')
    ))
$$;

-- As in cera_approvals, for one site, or with no site named, every site the
-- caller may read (row-level security).
create function public.cera_pending_approvals(p_site uuid default null) returns table (
  id uuid,
  page_id uuid,
  content_type text,
  title text,
  page_version integer,
  awaiting text,
  requested_for timestamptz,
  submitted_at timestamptz,
  submitted_by uuid,
  submitted_by_email text
)
language sql stable
set search_path = ''
as $$
  select a.id, a.page_id, a.content_type, r.title, a.page_version,
         public.cera_awaiting_role(a.site_id, a.content_type, a.cleared_role),
         a.requested_for, a.submitted_at, a.submitted_by, public.cera_user_email(a.submitted_by)
  from public.cera_approvals a
  join public.cera_page_revisions r on r.id = a.revision_id
  where a.status = 'pending' and (p_site is null or a.site_id = p_site)
  order by a.submitted_at
$$;

create function public.cera_page_summaries(p_content_type text default null, p_site uuid default null)
returns table (
  id uuid,
  content_type text,
  slug text,
  title text,
  version integer,
  updated_at timestamptz,
  updated_by_email text,
  panel_count integer,
  live_version integer,
  -- The working copy differs from what's live (title, address, boxes or panels).
  live_differs boolean,
  scheduled_for timestamptz,
  scheduled_version integer,
  schedule_failed text,
  -- 'pending' or 'sent_back', as cera_page_approval decides.
  approval_status text,
  approval_awaiting text
)
language sql stable
set search_path = ''
as $$
  select p.id, p.content_type, p.slug, p.title, p.version, p.updated_at,
         public.cera_user_email(p.updated_by),
         jsonb_array_length(p.panels),
         live.page_version,
         live.page_version is not null
           and (p.title, p.slug, p.boxes, p.panels) is distinct from (live.title, live.slug, live.boxes, live.panels),
         sched.scheduled_for,
         sched.page_version,
         case when last_schedule.schedule_status = 'failed'
                   and (live.page_version is null or live.page_version < last_schedule.page_version)
              then last_schedule.schedule_error end,
         case when request.status = 'pending' then 'pending'
              when request.status = 'sent_back' and greatest(live.page_version, sched.page_version, 0) < request.page_version then 'sent_back' end,
         case when request.status = 'pending' then public.cera_awaiting_role(p.site_id, request.content_type, request.cleared_role) end
  from public.cera_pages p
  left join public.cera_page_revisions live on live.page_id = p.id and live.is_published
  left join public.cera_page_revisions sched on sched.page_id = p.id and sched.schedule_status = 'pending'
  left join lateral (
    select r.schedule_status, r.schedule_error, r.page_version from public.cera_page_revisions r
    where r.page_id = p.id and r.kind = 'schedule'
    order by r.page_version desc limit 1
  ) last_schedule on true
  left join lateral (
    select a.status, a.page_version, a.content_type, a.cleared_role from public.cera_approvals a
    where a.page_id = p.id
    order by a.page_version desc limit 1
  ) request on true
  where (p_content_type is null or p.content_type = p_content_type)
    and (p_site is null or p.site_id = p_site)
$$;

/* ------------------------------------------------------------------ */
/* Form submissions                                                    */
/* ------------------------------------------------------------------ */

-- cera_add_submission is unchanged: a submission takes its site from its
-- form (cera_site_from_page).

-- As in cera_forms, where the user is an editor or admin of the
-- submissions' site; others' are left alone.
create or replace function public.cera_delete_submissions(p_ids uuid[], p_form_id uuid, p_user uuid) returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform public.cera_assert_somewhere(p_user, 3);
  if p_ids is not null then
    delete from public.cera_form_submissions s
    where s.id = any (p_ids) and (p_form_id is null or s.form_id = p_form_id)
      and public.cera_role_rank(public.cera_user_role(p_user, s.site_id)) >= 3;
  elsif p_form_id is not null then
    delete from public.cera_form_submissions s
    where s.form_id = p_form_id
      and public.cera_role_rank(public.cera_user_role(p_user, s.site_id)) >= 3;
  else
    return 0;
  end if;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

create function public.cera_submission_counts(p_site uuid default null) returns table (form_id uuid, total integer, latest timestamptz)
language sql stable
set search_path = ''
as $$
  select s.form_id, count(*)::integer, max(s.created_at)
  from public.cera_form_submissions s
  where p_site is null or s.site_id = p_site
  group by s.form_id
$$;

create function public.cera_list_submissions(p_form_id uuid default null, p_before timestamptz default null, p_limit integer default 50, p_site uuid default null)
returns table (id uuid, form_id uuid, form_version integer, data jsonb, email text, page_path text, created_at timestamptz)
language sql stable
set search_path = ''
as $$
  select s.id, s.form_id, s.form_version, s.data, s.email, s.page_path, s.created_at
  from public.cera_form_submissions s
  where (p_form_id is null or s.form_id = p_form_id) and (p_before is null or s.created_at < p_before)
    and (p_site is null or s.site_id = p_site)
  order by s.created_at desc, s.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500)
$$;

-- As in cera_form_confirmations, with both limits per site: one site's
-- confirmations don't use up another's.
create or replace function public.cera_claim_confirmation(p_submission uuid, p_window interval default '1 day', p_hourly_max integer default 50) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_email text;
  v_site  uuid;
begin
  select lower(email), site_id into v_email, v_site from public.cera_form_submissions where id = p_submission;
  if v_email is null or v_email = '' then
    return false;
  end if;
  -- One claim at a time, so two submissions can't both pass the checks.
  perform pg_advisory_xact_lock(hashtext('cera_claim_confirmation'));
  if exists (
    select 1 from public.cera_form_submissions
    where site_id = v_site and lower(email) = v_email and confirmation_sent_at > now() - p_window
  ) then
    return false;
  end if;
  if p_hourly_max > 0 and (
    select count(*) from public.cera_form_submissions where site_id = v_site and confirmation_sent_at > now() - interval '1 hour'
  ) >= p_hourly_max then
    return false;
  end if;
  update public.cera_form_submissions set confirmation_sent_at = now() where id = p_submission;
  return true;
end
$$;

/* ------------------------------------------------------------------ */
/* Media                                                               */
/* ------------------------------------------------------------------ */

-- Paths are unique across the install, so "in use" (cera_media_usage,
-- cera_media_in_use, cera_media_orphans) still means used by any page of any
-- site: a file is never deleted from under a page.

-- As in cera_approvals, into one site's library: p_media ->> 'siteId', or
-- the default site.
create or replace function public.cera_add_media(p_media jsonb, p_user uuid) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_site uuid := public.cera_site_or_default(nullif(p_media ->> 'siteId', '')::uuid);
  v_row  public.cera_media;
begin
  perform public.cera_assert_author(v_site, p_user);

  insert into public.cera_media (site_id, path, kind, mime_type, alt, width, height, size_bytes, created_by)
  values (
    v_site,
    p_media ->> 'path',
    coalesce(p_media ->> 'kind', 'image'),
    p_media ->> 'mimeType',
    nullif(p_media ->> 'alt', ''),
    (p_media ->> 'width')::integer,
    (p_media ->> 'height')::integer,
    (p_media ->> 'sizeBytes')::bigint,
    p_user
  )
  returning * into v_row;

  return public.cera_media_json(v_row);
end
$$;

create or replace function public.cera_update_media(p_id uuid, p_media jsonb, p_user uuid) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.cera_media;
begin
  select * into v_row from public.cera_media where id = p_id for update;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: media % not found', p_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_editor(v_row.site_id, p_user);

  update public.cera_media
  set alt = nullif(btrim(p_media ->> 'alt'), '')
  where id = p_id
  returning * into v_row;

  return public.cera_media_json(v_row);
end
$$;

create or replace function public.cera_delete_media(p_id uuid, p_user uuid) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.cera_media;
begin
  select * into v_row from public.cera_media where id = p_id for update;
  if not found then
    perform public.cera_assert_somewhere(p_user, 3);
    raise exception 'cera: media % not found', p_id using errcode = 'CE404';
  end if;
  perform public.cera_assert_editor(v_row.site_id, p_user);
  if jsonb_array_length(public.cera_media_usage(v_row.path)) > 0 or public.cera_media_in_use(v_row.path) then
    raise exception 'cera: media % is used on a page', p_id using errcode = 'CE409';
  end if;

  delete from public.cera_media where id = p_id;
  return jsonb_build_object('path', v_row.path);
end
$$;

-- As in cera_approvals, within the file's site: its pages are the ones
-- updated, and its settings and the user's role there decide.
create or replace function public.cera_replace_media(p_id uuid, p_media jsonb, p_user uuid) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.cera_media;
  v_site uuid;
  v_old_path text;
  v_pages integer;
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

  return jsonb_build_object('item', public.cera_media_json(v_row), 'oldPath', v_old_path, 'pages', v_pages);
end
$$;

-- As in cera_media_maintenance, for one site, or with no site named, every
-- site the caller may read (row-level security).
create function public.cera_unused_media(p_limit integer default 60, p_before timestamptz default null, p_site uuid default null) returns jsonb
language sql stable
set search_path = ''
as $$
  -- Built here rather than with cera_media_json, which only the server may call.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'path', m.path, 'kind', m.kind, 'mimeType', m.mime_type, 'alt', m.alt,
    'width', m.width, 'height', m.height, 'sizeBytes', m.size_bytes, 'createdAt', m.created_at
  ) order by m.created_at desc), '[]'::jsonb)
  from (
    select m.*
    from public.cera_media m
    where (p_before is null or m.created_at < p_before)
      and (p_site is null or m.site_id = p_site)
      and not public.cera_media_in_use(m.path)
    order by m.created_at desc
    limit least(greatest(p_limit, 1), 200)
  ) m
$$;

/* ------------------------------------------------------------------ */
/* Who may call what                                                   */
/* ------------------------------------------------------------------ */

-- Functions replaced in place (create or replace) keep the grants they had.

revoke execute on function public.cera_site_from_page() from public, anon, authenticated;
revoke execute on function public.cera_keep_site() from public, anon, authenticated;
revoke execute on function public.cera_uid() from public, anon;
revoke execute on function public.cera_is_network_admin(uuid) from public, anon, authenticated;
revoke execute on function public.cera_user_role(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.cera_site_role(uuid) from public, anon;
revoke execute on function public.cera_my_sites(text) from public, anon;
revoke execute on function public.cera_assert_author(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.cera_assert_editor(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.cera_assert_somewhere(uuid, integer) from public, anon, authenticated;
revoke execute on function public.cera_site_or_default(uuid) from public, anon, authenticated;
revoke execute on function public.cera_page_site(jsonb) from public, anon, authenticated;
revoke execute on function public.cera_set_member(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.cera_save_settings(text, jsonb, integer, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.cera_approval_tiers(uuid, text) from public, anon;
revoke execute on function public.cera_approval_someone_else(uuid) from public, anon;
revoke execute on function public.cera_awaiting_role(uuid, text, text) from public, anon;
revoke execute on function public.cera_assert_approver(uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.cera_assert_publisher(uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.cera_assert_slug_free(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.cera_pending_approvals(uuid) from public, anon;
revoke execute on function public.cera_page_summaries(text, uuid) from public, anon;
revoke execute on function public.cera_submission_counts(uuid) from public, anon;
revoke execute on function public.cera_list_submissions(uuid, timestamptz, integer, uuid) from public, anon;
revoke execute on function public.cera_unused_media(integer, timestamptz, uuid) from public, anon;

grant execute on function public.cera_uid() to authenticated, service_role;
grant execute on function public.cera_is_network_admin(uuid) to service_role;
grant execute on function public.cera_user_role(uuid, uuid) to service_role;
grant execute on function public.cera_site_role(uuid) to authenticated, service_role;
grant execute on function public.cera_my_sites(text) to authenticated, service_role;
grant execute on function public.cera_assert_author(uuid, uuid) to service_role;
grant execute on function public.cera_assert_editor(uuid, uuid) to service_role;
grant execute on function public.cera_assert_somewhere(uuid, integer) to service_role;
grant execute on function public.cera_site_or_default(uuid) to service_role;
grant execute on function public.cera_page_site(jsonb) to service_role;
grant execute on function public.cera_set_member(uuid, uuid, text, uuid) to service_role;
grant execute on function public.cera_save_settings(text, jsonb, integer, uuid, uuid) to service_role;
grant execute on function public.cera_approval_tiers(uuid, text) to authenticated, service_role;
grant execute on function public.cera_approval_someone_else(uuid) to authenticated, service_role;
grant execute on function public.cera_awaiting_role(uuid, text, text) to authenticated, service_role;
grant execute on function public.cera_assert_approver(uuid, text, uuid) to service_role;
grant execute on function public.cera_assert_publisher(uuid, text, uuid) to service_role;
grant execute on function public.cera_assert_slug_free(uuid, uuid, text, text) to service_role;
grant execute on function public.cera_pending_approvals(uuid) to authenticated, service_role;
grant execute on function public.cera_page_summaries(text, uuid) to authenticated, service_role;
grant execute on function public.cera_submission_counts(uuid) to authenticated, service_role;
grant execute on function public.cera_list_submissions(uuid, timestamptz, integer, uuid) to authenticated, service_role;
grant execute on function public.cera_unused_media(integer, timestamptz, uuid) to authenticated, service_role;
