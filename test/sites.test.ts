// Several sites in one install (the cera_sites migration): each site's pages,
// files, settings, submissions and people are its own.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { addMember, addNetworkAdmin, addSite, addUser, createTestDb, queryAs } from './support/db.ts';

let db: PGlite;
let main: string; // the default site
let shop: string;
const people = {} as Record<'mainAdmin' | 'mainEditor' | 'shopAdmin' | 'shopEditor' | 'shopViewer' | 'both' | 'network' | 'nobody', string>;

before(async () => {
  db = await createTestDb();
  main = (await db.query<{ id: string }>('select id from public.cera_sites where is_default')).rows[0]!.id;
  shop = await addSite(db, 'shop', { pathPrefix: 'shop' });
  people.mainAdmin = await addUser(db, 'admin');
  people.mainEditor = await addUser(db, 'editor');
  people.shopAdmin = await addUser(db, 'admin', shop);
  people.shopEditor = await addUser(db, 'editor', shop);
  people.shopViewer = await addUser(db, 'viewer', shop);
  // An editor on the default site who only reads the shop.
  people.both = await addUser(db, 'editor');
  await addMember(db, people.both, 'viewer', shop);
  people.network = await addNetworkAdmin(db);
  people.nobody = await addUser(db, null);
});

type Person = keyof typeof people;
const code = (expected: string) => (error: { code?: string }) => error.code === expected;
const server = <Row = Record<string, unknown>>(sql: string, params: unknown[] = []) => queryAs<Row>(db, 'service_role', sql, params);
const as = <Row = Record<string, unknown>>(person: Person, sql: string, params: unknown[] = []) => queryAs<Row>(db, 'authenticated', sql, params, { sub: people[person] });

let counter = 0;
const page = (site: string | undefined, slug = `page-${++counter}`, extra: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  ...(site && { siteId: site }),
  contentType: 'landing_page',
  slug,
  title: slug,
  boxes: {},
  panels: [],
  ...extra,
});

async function save(person: Person, stored: object, expected = 0, publish = false) {
  const [row] = await server<{ r: { id: string; version: number; revisionId: string } }>('select public.cera_save_page($1, $2, $3, $4) as r', [JSON.stringify(stored), expected, publish, people[person]]);
  return row!.r;
}

const siteOf = async (table: string, column: string, id: string) => (await server<{ site_id: string }>(`select site_id from public.${table} where ${column} = $1`, [id]))[0]?.site_id;

test('a page belongs to the site it names, or to the default site; its revisions follow it', async () => {
  const unnamed = page(undefined);
  const named = page(shop);
  const { revisionId } = await save('mainEditor', unnamed);
  await save('shopEditor', named);
  assert.equal(await siteOf('cera_pages', 'id', unnamed.id), main);
  assert.equal(await siteOf('cera_page_revisions', 'id', revisionId), main);
  assert.equal(await siteOf('cera_pages', 'id', named.id), shop);
  assert.equal(await siteOf('cera_page_revisions', 'page_id', named.id), shop);

  // A later save needn't name the site, and can't name another.
  const { siteId: _site, ...withoutSite } = named;
  assert.equal((await save('shopEditor', withoutSite, 1)).version, 2);
  await assert.rejects(save('network', { ...named, siteId: main }, 2), code('CE404'));
  // Nothing moves a page, a revision or a file to another site.
  await assert.rejects(server('update public.cera_pages set site_id = $1 where id = $2', [main, named.id]), code('CE400'));
  await assert.rejects(server('update public.cera_page_revisions set site_id = $1 where page_id = $2', [main, named.id]), code('CE400'));
  // A site that doesn't exist takes no pages.
  await assert.rejects(save('network', page(crypto.randomUUID())), code('23503'));
});

test('roles are per site: a role on one site does nothing on another', async () => {
  await assert.rejects(save('mainEditor', page(shop)), code('42501'));
  await assert.rejects(save('shopEditor', page(undefined)), code('42501'));
  await assert.rejects(save('shopViewer', page(shop)), code('42501'));
  await assert.rejects(save('nobody', page(shop)), code('42501'));
  // A viewer on the shop who edits the default site: each role where it's held.
  await assert.rejects(save('both', page(shop)), code('42501'));
  const own = page(main);
  await save('both', own, 0, true);

  // Someone else's page: no edits, no unpublishing, no deleting.
  const theirs = page(shop);
  await save('shopEditor', theirs, 0, true);
  await assert.rejects(save('mainEditor', { ...theirs, title: 'Taken over' }, 1), code('42501'));
  await assert.rejects(server('select public.cera_unpublish_page($1, $2)', [theirs.id, people.mainEditor]), code('42501'));
  await assert.rejects(server('select public.cera_delete_page($1, 1, $2)', [theirs.id, people.mainAdmin]), code('42501'));
  await server('select public.cera_unpublish_page($1, $2)', [theirs.id, people.shopEditor]);

  // A missing page is "not found" only to someone who could have changed one.
  await assert.rejects(server('select public.cera_unpublish_page($1, $2)', [crypto.randomUUID(), people.shopEditor]), code('CE404'));
  await assert.rejects(server('select public.cera_unpublish_page($1, $2)', [crypto.randomUUID(), people.shopViewer]), code('42501'));
});

test('a network admin is an admin on every site', async () => {
  await save('network', page(main), 0, true);
  await save('network', page(shop), 0, true);
  assert.deepEqual(await server('select public.cera_user_role($1, $2) as role', [people.network, shop]), [{ role: 'admin' }]);
  assert.deepEqual((await as<{ key: string }>('network', 'select key from public.cera_sites order by key')).map((site) => site.key), ['default', 'shop']);
  // The flag is read from the account, not from what a session claims.
  const claimed = await queryAs(db, 'authenticated', 'select key from public.cera_sites', [], { sub: people.nobody, app_metadata: { cera_network_admin: true } });
  assert.deepEqual(claimed, []);
});

test('slugs are unique per site: two sites can each have /about, live at once', async () => {
  const ours = page(main, 'about');
  const theirs = page(shop, 'about');
  await save('mainEditor', ours, 0, true);
  await save('shopEditor', theirs, 0, true);
  await assert.rejects(save('shopEditor', page(shop, 'about')), code('23505'));
  const live = await queryAs<{ site_id: string }>(db, 'anon', `select site_id from public.cera_page_revisions where slug = 'about' and is_published order by site_id`);
  assert.deepEqual(live.map((row) => row.site_id).sort(), [main, shop].sort());

  // Scheduling checks the address on the page's own site only.
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  await server('select public.cera_schedule_page($1, 0, $2, $3)', [JSON.stringify(page(main, 'contact')), soon, people.mainEditor]);
  const taken = page(shop, 'contact');
  await save('shopEditor', taken, 0, true);
  await assert.rejects(server('select public.cera_schedule_page($1, 0, $2, $3)', [JSON.stringify(page(shop, 'contact')), soon, people.shopEditor]), code('23505'));
});

test('staff read their own sites; visitors read what is live, on any site', async () => {
  const ours = page(main, 'main-draft');
  const theirs = page(shop, 'shop-draft');
  await save('mainEditor', ours);
  await save('shopEditor', theirs);
  const visible = async (person: Person) => (await as<{ slug: string }>(person, `select slug from public.cera_pages where slug in ('main-draft', 'shop-draft') order by slug`)).map((row) => row.slug);
  assert.deepEqual(await visible('mainEditor'), ['main-draft']);
  assert.deepEqual(await visible('shopViewer'), ['shop-draft']);
  assert.deepEqual(await visible('both'), ['main-draft', 'shop-draft']);
  assert.deepEqual(await visible('network'), ['main-draft', 'shop-draft']);
  assert.deepEqual(await visible('nobody'), []);
  // Drafts' revisions, the page list and the links to a page follow the same rule.
  assert.deepEqual(await as('mainEditor', 'select 1 from public.cera_page_revisions where page_id = $1', [theirs.id]), []);
  assert.equal((await as('shopViewer', 'select 1 from public.cera_page_revisions where page_id = $1', [theirs.id])).length, 1);
  const listed = async (person: Person, site: string | null) => (await as<{ slug: string }>(person, 'select slug from public.cera_page_summaries(null, $1)', [site])).map((row) => row.slug);
  assert.ok((await listed('both', null)).includes('main-draft') && (await listed('both', null)).includes('shop-draft'));
  assert.ok((await listed('both', shop)).includes('shop-draft') && !(await listed('both', shop)).includes('main-draft'));
  assert.deepEqual(await listed('mainEditor', shop), []);

  // Sites, domains and members.
  await server(`insert into public.cera_site_domains (domain, site_id, is_primary) values ('shop.example.com', $1, true)`, [shop]);
  assert.deepEqual(await as('shopViewer', 'select key, path_prefix from public.cera_sites'), [{ key: 'shop', path_prefix: 'shop' }]);
  assert.deepEqual(await as('shopViewer', 'select domain from public.cera_site_domains'), [{ domain: 'shop.example.com' }]);
  assert.deepEqual(await as('mainEditor', 'select domain from public.cera_site_domains'), []);
  await assert.rejects(queryAs(db, 'anon', 'select * from public.cera_sites'), /permission denied/);
  await assert.rejects(queryAs(db, 'anon', 'select * from public.cera_site_domains'), /permission denied/);
  await assert.rejects(queryAs(db, 'anon', 'select * from public.cera_members'), /permission denied/);
  // People see their own roles; a site's admins see its members; nobody writes them from a browser.
  assert.deepEqual(await as('both', 'select role from public.cera_members order by role'), [{ role: 'editor' }, { role: 'viewer' }]);
  assert.equal((await as('shopAdmin', 'select 1 from public.cera_members')).length, 4);
  assert.equal((await as('shopEditor', 'select 1 from public.cera_members')).length, 1);
  await assert.rejects(as('shopAdmin', `insert into public.cera_members (site_id, user_id, role) values ($1, $2, 'admin')`, [main, people.shopAdmin]), /permission denied/);
  await assert.rejects(as('shopAdmin', `update public.cera_members set role = 'admin'`), /permission denied/);
  await assert.rejects(as('shopAdmin', 'select public.cera_set_member($1, $2, $3, $2)', [main, people.shopAdmin, 'admin']), /permission denied/);
  await assert.rejects(as('shopAdmin', 'select public.cera_user_role($1, $2)', [people.mainAdmin, main]), /permission denied/);
  // Their own role, asked for directly.
  assert.deepEqual(await as('both', 'select public.cera_site_role($1) as here, public.cera_site_role($2) as there', [main, shop]), [{ here: 'editor', there: 'viewer' }]);
  assert.deepEqual(await as('nobody', 'select public.cera_site_role($1) as here', [main]), [{ here: '' }]);
});

test('site domains and path prefixes are checked', async () => {
  for (const domain of ['Shop.example.com', 'shop.example.com:3000', 'https://shop.example.com', 'shop..example.com', '']) {
    await assert.rejects(server('insert into public.cera_site_domains (domain, site_id) values ($1, $2)', [domain, shop]), code('23514'), domain);
  }
  await server(`insert into public.cera_site_domains (domain, site_id) values ('shop.localhost', $1)`, [shop]);
  // One address, one site; one primary domain per site; one default site.
  await assert.rejects(server(`insert into public.cera_site_domains (domain, site_id) values ('shop.localhost', $1)`, [main]), code('23505'));
  await server(`insert into public.cera_site_domains (domain, site_id, is_primary) values ('primary.test', $1, true) on conflict do nothing`, [main]);
  await assert.rejects(server(`insert into public.cera_site_domains (domain, site_id, is_primary) values ('second.test', $1, true)`, [main]), code('23505'));
  await assert.rejects(server(`insert into public.cera_sites (key, is_default) values ('another-default', true)`), code('23505'));
  for (const prefix of ['admin', 'api', 'Shop', 'a/b']) {
    await assert.rejects(server('insert into public.cera_sites (key, path_prefix) values ($1, $2)', [`prefix-${crypto.randomUUID().slice(0, 8)}`, prefix]), code('23514'), prefix);
  }
  await assert.rejects(server(`insert into public.cera_sites (key, path_prefix) values ('other-shop', 'shop')`), code('23505'));
  // A site with pages can't be deleted from under them.
  await save('shopEditor', page(shop));
  await assert.rejects(server('delete from public.cera_sites where id = $1', [shop]), code('23001'));
});

test('members: a site’s admins set roles there, and the site keeps an admin', async () => {
  const site = await addSite(db, 'members');
  const admin = await addUser(db, 'admin', site);
  const second = await addUser(db, null);
  const set = (user: string, role: string | null, acting: string, on = site) => server('select public.cera_set_member($1, $2, $3, $4)', [on, user, role, acting]);
  const roleOf = async (user: string) => (await server<{ role: string }>('select public.cera_user_role($1, $2) as role', [user, site]))[0]!.role;

  await set(second, 'editor', admin);
  assert.equal(await roleOf(second), 'editor');
  await set(second, 'author', admin);
  assert.equal(await roleOf(second), 'author');
  // Not an admin here (whatever they are elsewhere), an unknown role, site or account.
  await assert.rejects(set(second, 'admin', second), code('42501'));
  await assert.rejects(set(second, 'admin', people.mainAdmin), code('42501'));
  await assert.rejects(set(second, 'owner', admin), code('CE400'));
  await assert.rejects(set(crypto.randomUUID(), 'editor', admin), code('CE404'));
  await assert.rejects(set(second, 'editor', people.network, crypto.randomUUID()), code('CE404'));
  // Not their own role, and not the last admin's.
  await assert.rejects(set(admin, 'editor', admin), code('42501'));
  await set(second, 'admin', admin);
  await set(admin, 'viewer', second);
  await assert.rejects(set(admin, 'admin', admin), code('42501'));
  assert.equal(await roleOf(admin), 'viewer');
  await set(admin, 'admin', second);
  await set(second, null, admin);
  assert.equal(await roleOf(second), '');
  await assert.rejects(set(admin, null, second), code('42501'));
  // A network admin may do either: they can always put it right.
  await set(admin, null, people.network);
  assert.equal(await roleOf(admin), '');
  await set(people.network, 'viewer', people.network);
  assert.equal(await roleOf(people.network), 'admin');
});

test('settings and approvals are per site', async () => {
  const configure = (site: string | null, person: Person, tiers: string[], version = 0) =>
    server('select public.cera_save_settings($1, $2, $3, $4, $5)', ['approvals', JSON.stringify({ tiers: tiers.length ? { landing_page: tiers } : {}, someoneElse: false }), version, people[person], site]);
  // Only that site's admins.
  await assert.rejects(configure(shop, 'mainAdmin', ['admin']), code('42501'));
  await assert.rejects(configure(shop, 'shopEditor', ['admin']), code('42501'));
  await configure(shop, 'shopAdmin', ['admin']);
  assert.deepEqual(await as('shopViewer', `select value -> 'tiers' as tiers from public.cera_settings`), [{ tiers: { landing_page: ['admin'] } }]);
  assert.deepEqual(await as('mainEditor', 'select 1 from public.cera_settings'), []);

  // The shop's editors now need an admin's approval; the default site's publish as before.
  await assert.rejects(save('shopEditor', page(shop), 0, true), code('CE423'));
  await save('mainEditor', page(main), 0, true);
  // With no site named, the default site's settings are saved, at their own version.
  await configure(null, 'mainAdmin', []);
  assert.deepEqual((await server<{ site_id: string }>('select site_id from public.cera_settings order by site_id')).map((row) => row.site_id).sort(), [main, shop].sort());

  // A request is decided by the page's site's people.
  const waiting = page(shop);
  const [submitted] = await server<{ r: { approvalId: string } }>('select public.cera_submit_page($1, 0, null, null, $2) as r', [JSON.stringify(waiting), people.shopEditor]);
  const approval = submitted!.r.approvalId;
  assert.equal(await siteOf('cera_approvals', 'id', approval), shop);
  assert.equal(await siteOf('cera_approval_events', 'approval_id', approval), shop);
  const decide = (person: Person) => server<{ r: { outcome: string } }>(`select public.cera_decide_approval($1, 'approve', null, null, $2) as r`, [approval, people[person]]);
  await assert.rejects(decide('mainAdmin'), code('42501'));
  await assert.rejects(decide('shopEditor'), code('CE423'));
  // The default site's staff don't see it; the shop's do.
  assert.deepEqual(await as('mainAdmin', 'select id from public.cera_pending_approvals()'), []);
  assert.deepEqual(await as('both', 'select id from public.cera_pending_approvals($1)', [main]), []);
  assert.deepEqual(await as('shopViewer', 'select id, awaiting from public.cera_pending_approvals()'), [{ id: approval, awaiting: 'admin' }]);
  assert.equal((await decide('shopAdmin'))[0]!.r.outcome, 'published');
  await assert.rejects(server('select public.cera_withdraw_approval($1, $2)', [crypto.randomUUID(), people.shopViewer]), code('42501'));
  await assert.rejects(server('select public.cera_withdraw_approval($1, $2)', [crypto.randomUUID(), people.shopEditor]), code('CE404'));
  await configure(shop, 'shopAdmin', [], 1);
});

test('each site has its own media library', async () => {
  const add = async (person: Person, site: string | undefined, name: string) => {
    const path = `2026/12/${crypto.randomUUID().slice(0, 8)}-${name}.png`;
    const [row] = await server<{ r: { id: string; path: string } }>('select public.cera_add_media($1, $2) as r', [JSON.stringify({ path, kind: 'image', ...(site && { siteId: site }) }), people[person]]);
    return row!.r;
  };
  await assert.rejects(add('mainEditor', shop, 'intruder'), code('42501'));
  const ours = await add('mainEditor', undefined, 'ours');
  const theirs = await add('shopEditor', shop, 'theirs');
  assert.equal(await siteOf('cera_media', 'id', ours.id), main);
  assert.equal(await siteOf('cera_media', 'id', theirs.id), shop);

  const library = async (person: Person) => (await as<{ id: string }>(person, 'select id from public.cera_media where id = any($1::uuid[])', [[ours.id, theirs.id]])).map((row) => row.id).sort();
  assert.deepEqual(await library('mainEditor'), [ours.id]);
  assert.deepEqual(await library('shopViewer'), [theirs.id]);
  assert.deepEqual(await library('both'), [ours.id, theirs.id].sort());
  assert.deepEqual(await library('nobody'), []);
  assert.deepEqual(await queryAs(db, 'anon', 'select id from public.cera_media'), []);
  const unused = async (person: Person, site: string | null) =>
    (await as<{ r: Array<{ id: string }> }>(person, 'select public.cera_unused_media(200, null, $1) as r', [site]))[0]!.r.map((item) => item.id).filter((id) => id === ours.id || id === theirs.id);
  assert.deepEqual(await unused('both', shop), [theirs.id]);
  assert.deepEqual(await unused('mainEditor', shop), []);

  // Another site's editor can't change, replace or delete it.
  await assert.rejects(server(`select public.cera_update_media($1, '{"alt":"x"}'::jsonb, $2)`, [theirs.id, people.mainEditor]), code('42501'));
  await assert.rejects(server('select public.cera_delete_media($1, $2)', [theirs.id, people.mainAdmin]), code('42501'));
  await assert.rejects(server(`select public.cera_replace_media($1, '{"path":"2026/12/x.png"}'::jsonb, $2)`, [theirs.id, people.mainEditor]), code('42501'));
  await assert.rejects(server(`select public.cera_update_media($1, '{"alt":"x"}'::jsonb, $2)`, [crypto.randomUUID(), people.shopEditor]), code('CE404'));

  // Replacing a file updates its own site's pages. A page elsewhere that
  // holds the same path keeps it, and keeps the old file from being deleted.
  const media = { id: theirs.id, path: theirs.path, kind: 'image' };
  const inShop = page(shop, undefined, { boxes: { seo: { image: media } } });
  const inMain = page(main, undefined, { boxes: { seo: { image: media } } });
  await save('shopEditor', inShop);
  await save('mainEditor', inMain);
  await assert.rejects(server('select public.cera_delete_media($1, $2)', [theirs.id, people.shopEditor]), code('CE409'));
  const next = `2026/12/${crypto.randomUUID().slice(0, 8)}-next.png`;
  const [replaced] = await server<{ r: { pages: number } }>('select public.cera_replace_media($1, $2, $3) as r', [theirs.id, JSON.stringify({ path: next, kind: 'image' }), people.shopEditor]);
  assert.equal(replaced!.r.pages, 1);
  const pathOn = async (id: string) => (await server<{ path: string }>(`select boxes #>> '{seo,image,path}' as path from public.cera_pages where id = $1`, [id]))[0]!.path;
  assert.equal(await pathOn(inShop.id), next);
  assert.equal(await pathOn(inMain.id), theirs.path);
  assert.deepEqual(await server('select public.cera_media_in_use($1) as used', [theirs.path]), [{ used: true }]);
});

test('form submissions stay with their form’s site', async () => {
  const form = (site: string) => page(site, undefined, { contentType: 'cera_form' });
  const ours = form(main);
  const theirs = form(shop);
  await save('mainEditor', ours, 0, true);
  await save('shopEditor', theirs, 0, true);
  const send = async (formId: string, email: string, sender = crypto.randomUUID()) =>
    (await server<{ id: string }>(`select public.cera_add_submission($1, 1, '[]'::jsonb, $2, '/contact', $3) as id`, [formId, email, sender]))[0]!.id;
  const mine = await send(ours.id, 'visitor@example.test');
  const yours = await send(theirs.id, 'visitor@example.test');
  assert.equal(await siteOf('cera_form_submissions', 'id', mine), main);
  assert.equal(await siteOf('cera_form_submissions', 'id', yours), shop);

  // Editors read their site's; an editor on one site and viewer on the other reads only the first.
  const read = async (person: Person, site: string | null = null) => (await as<{ id: string }>(person, 'select id from public.cera_list_submissions(null, null, 50, $1)', [site])).map((row) => row.id).filter((id) => id === mine || id === yours);
  assert.deepEqual(await read('mainEditor'), [mine]);
  assert.deepEqual(await read('shopEditor'), [yours]);
  assert.deepEqual(await read('both'), [mine]);
  assert.deepEqual(await read('shopViewer'), []);
  assert.deepEqual((await read('network')).sort(), [mine, yours].sort());
  assert.deepEqual(await read('network', shop), [yours]);
  assert.deepEqual((await as<{ form_id: string }>('network', 'select form_id from public.cera_submission_counts($1)', [shop])).map((row) => row.form_id), [theirs.id]);

  // Each site sends its own confirmation to an address; a second one on the same site waits.
  const claim = async (id: string) => (await server<{ sent: boolean }>('select public.cera_claim_confirmation($1) as sent', [id]))[0]!.sent;
  assert.equal(await claim(mine), true);
  assert.equal(await claim(yours), true);
  assert.equal(await claim(await send(ours.id, 'Visitor@Example.test')), false);

  // Deleting reaches only the sites where the user is an editor.
  const remove = async (person: Person, ids: string[] | null, formId: string | null = null) => (await server<{ n: number }>('select public.cera_delete_submissions($1, $2, $3) as n', [ids, formId, people[person]]))[0]!.n;
  await assert.rejects(remove('shopViewer', [yours]), code('42501'));
  assert.equal(await remove('mainEditor', [mine, yours]), 1);
  assert.equal(await remove('mainEditor', null, theirs.id), 0);
  assert.deepEqual(await read('network', shop), [yours]);
  assert.equal(await remove('shopEditor', null, theirs.id), 1);
});

test('upgrading: what there was becomes the default site, with its people and their roles', async () => {
  const ids = { admin: crypto.randomUUID(), editor: crypto.randomUUID(), none: crypto.randomUUID(), page: crypto.randomUUID(), form: crypto.randomUUID(), submission: '' };
  const upgraded = await createTestDb({
    before: {
      cera_sites: async (old) => {
        await old.query(`insert into auth.users (id, raw_app_meta_data) values ($1, '{"cera_role":"admin","provider":"email"}'), ($2, '{"cera_role":"editor"}'), ($3, '{"cera_role":"owner"}')`, [ids.admin, ids.editor, ids.none]);
        const call = (sql: string, params: unknown[]) => queryAs<{ r: unknown }>(old, 'service_role', sql, params);
        await call('select public.cera_save_page($1, 0, true, $2) as r', [JSON.stringify({ id: ids.page, contentType: 'landing_page', slug: 'home', title: 'Home', boxes: {}, panels: [] }), ids.editor]);
        await call('select public.cera_save_page($1, 0, true, $2) as r', [JSON.stringify({ id: ids.form, contentType: 'cera_form', slug: 'contact', title: 'Contact', boxes: {}, panels: [] }), ids.admin]);
        await call(`select public.cera_add_media('{"path":"2026/11/old.png","kind":"image"}'::jsonb, $1) as r`, [ids.editor]);
        await call(`select public.cera_save_settings('approvals', '{"tiers":{"landing_page":["admin"]},"someoneElse":false}'::jsonb, 0, $1) as r`, [ids.admin]);
        await call('select public.cera_submit_page($1, 1, null, null, $2) as r', [JSON.stringify({ id: ids.page, contentType: 'landing_page', slug: 'home', title: 'Home 2', boxes: {}, panels: [] }), ids.editor]);
        const [sent] = await call(`select public.cera_add_submission($1, 1, '[]'::jsonb, 'a@example.test', '/', 'sender') as r`, [ids.form]);
        ids.submission = sent!.r as string;
      },
    },
  });
  const all = <Row>(sql: string, params: unknown[] = []) => queryAs<Row>(upgraded, 'service_role', sql, params);
  const [site] = await all<{ id: string; key: string; is_default: boolean }>('select id, key, is_default from public.cera_sites');
  assert.deepEqual({ key: site!.key, is_default: site!.is_default }, { key: 'default', is_default: true });
  for (const table of ['cera_pages', 'cera_page_revisions', 'cera_media', 'cera_settings', 'cera_form_submissions', 'cera_approvals', 'cera_approval_events']) {
    const rows = await all<{ site_id: string }>(`select distinct site_id from public.${table}`);
    assert.deepEqual(rows, [{ site_id: site!.id }], table);
  }
  assert.deepEqual(await all('select user_id, role from public.cera_members order by role'), [
    { user_id: ids.admin, role: 'admin' },
    { user_id: ids.editor, role: 'editor' },
  ]);
  // Admins manage the whole install, as before; their other metadata is kept.
  assert.deepEqual((await upgraded.query('select raw_app_meta_data as meta from auth.users where id = $1', [ids.admin])).rows, [{ meta: { cera_role: 'admin', provider: 'email', cera_network_admin: true } }]);
  assert.deepEqual((await upgraded.query(`select raw_app_meta_data ? 'cera_network_admin' as flagged from auth.users where id = $1`, [ids.editor])).rows, [{ flagged: false }]);

  // And it works as it did: the editor reads and saves, the request waits for the admin, visitors read the live page.
  assert.equal((await queryAs(upgraded, 'authenticated', 'select 1 from public.cera_pages', [], { sub: ids.editor })).length, 2);
  assert.deepEqual(await queryAs(upgraded, 'authenticated', 'select awaiting from public.cera_pending_approvals()', [], { sub: ids.editor }), [{ awaiting: 'admin' }]);
  assert.deepEqual(await queryAs(upgraded, 'anon', `select title, site_id from public.cera_page_revisions where slug = 'home'`), [{ title: 'Home', site_id: site!.id }]);
  await all('select public.cera_save_page($1, 2, false, $2)', [JSON.stringify({ id: ids.page, contentType: 'landing_page', slug: 'home', title: 'Home 3', boxes: {}, panels: [] }), ids.editor]);
  await assert.rejects(all('select public.cera_save_page($1, 3, true, $2)', [JSON.stringify({ id: ids.page, contentType: 'landing_page', slug: 'home', title: 'Home 4', boxes: {}, panels: [] }), ids.editor]), code('CE423'));
  await assert.rejects(all('select public.cera_save_page($1, 0, false, $2)', [JSON.stringify({ id: crypto.randomUUID(), contentType: 'landing_page', slug: 'x', title: 'X', boxes: {}, panels: [] }), ids.none]), code('42501'));
});
