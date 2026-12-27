// The admin of several sites: each site's admin under its key, the switcher, preview on the admin's host, and the Network screen's changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ReactElement } from 'react';
import { NextRequest } from 'next/server';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createCera, defineSite } from '../src/next/index.ts';
import { createNetworkAdmin } from '../src/next/network.tsx';
import { createCeraProxy } from '../src/next/proxy.ts';
import { matchSite, siteAddress, siteBase, type SiteInfo } from '../src/sites.ts';
import { addSite as addSiteRow, cleanDomain, deleteSite, getOwnRole, listCeraUsers, listNetworkAdmins, listSites, savePage, saveSite, setNetworkAdmin, setSiteDomains } from '../src/supabase/index.ts';
import { roleAtLeast, type CeraRole } from '../src/roles.ts';
import type { SidebarSite } from '../src/admin/AdminSidebar.tsx';
import { contentTypes } from '../examples/next-site/sites/default/content-types/index.ts';
import { landingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';
import { addNetworkAdmin, addSite, addUser, createTestDb, fakeServer, fakeSupabase } from './support/db.ts';

const site = (key: string, extra: Partial<SiteInfo> = {}): SiteInfo => ({ id: `id-${key}`, key, name: key, pathPrefix: null, isDefault: false, domains: [], ...extra });
const main = site('default', { isDefault: true, domains: ['example.com'], primaryDomain: 'example.com' });
const shop = site('shop', { pathPrefix: 'shop' });
const blog = site('blog', { domains: ['blog.example.com'], primaryDomain: 'blog.example.com' });
const all = [main, shop, blog];

test('in preview, a site with a domain is shown under its key on the host the admin is open at', () => {
  // Not in preview: it lives at its domain.
  assert.equal(matchSite(all, 'example.com', '/blog/hello')?.site.key, 'default');
  assert.equal(siteBase(all, blog, 'example.com'), '');
  // In preview: under its key, with links that stay there.
  const match = matchSite(all, 'example.com', '/blog/hello', { preview: true });
  assert.deepEqual([match?.site.key, match?.base, match?.path, match?.redirect], ['blog', '/blog', '/hello', undefined]);
  assert.equal(siteBase(all, blog, 'example.com', { preview: true }), '/blog');
  // On its own domain nothing changes.
  assert.equal(siteBase(all, blog, 'blog.example.com', { preview: true }), '');
  assert.equal(matchSite(all, 'blog.example.com', '/hello', { preview: true })?.site.key, 'blog');
  // From one site's domain, another is still reached under its prefix.
  assert.deepEqual(matchSite(all, 'blog.example.com', '/shop/hats', { preview: true })?.site.key, 'shop');
  assert.equal(matchSite(all, 'example.com', '/about', { preview: true })?.site.key, 'default');
});

test('where "View site" leads: a site’s domain from a real address, its prefix elsewhere', () => {
  assert.equal(siteAddress(all, blog, 'example.com'), 'https://blog.example.com/');
  assert.equal(siteAddress(all, blog, 'blog.example.com'), '/');
  assert.equal(siteAddress(all, blog, 'localhost:3000'), '/blog');
  assert.equal(siteAddress(all, shop, 'example.com'), '/shop');
  assert.equal(siteAddress(all, main, 'example.com'), '/');
  assert.equal(siteAddress(all, main, 'blog.example.com'), 'https://example.com/');
  assert.equal(siteAddress(all, main, 'localhost:3000'), '/');
});

test('the proxy serves a previewed site under its key instead of sending the browser to its domain', async () => {
  const proxy = createCeraProxy({ sites: async () => all });
  const ask = (url: string, cookie?: string) => proxy(new NextRequest(url, cookie ? { headers: { cookie } } : undefined));
  const plain = await ask('https://example.com/blog/hello');
  assert.equal(plain.headers.get('x-middleware-rewrite'), null);
  const previewed = await ask('https://example.com/blog/hello', '__prerender_bypass=abc');
  // Under its key on this host, so its links start with /blog.
  assert.equal(new URL(previewed.headers.get('x-middleware-rewrite')!).pathname, '/sites/blog/blog/hello');
});

/* ------------------------------------------------------------------ */
/* The Network screen's changes, in the database                       */
/* ------------------------------------------------------------------ */

test('only network admins add sites and set their names, prefixes and domains', async () => {
  const db = await createTestDb();
  const server = fakeServer(db);
  const boss = await addNetworkAdmin(db);
  const admin = await addUser(db, 'admin');
  const by = (user: string) => ({ actingUserId: user });

  // A site's own admin isn't a network admin.
  assert.deepEqual(await addSiteRow(server, { key: 'shop' }, by(admin)), { ok: false, message: 'Only network admins can change sites.' });
  const added = await addSiteRow(server, { key: 'shop', name: 'The Shop' }, by(boss));
  assert.equal(added.ok, true, JSON.stringify(added));
  if (!added.ok) return;
  assert.equal((await addSiteRow(server, { key: 'shop' }, by(boss))).ok, false);
  assert.equal((await addSiteRow(server, { key: 'My Shop' }, by(boss))).ok, false);
  const blogId = await addSite(db, 'blog');
  const defaultId = (await listSites(server)).find((info) => info.isDefault)!.id;

  assert.equal((await saveSite(server, { siteId: added.id, name: 'Shop', pathPrefix: '/Store/' }, by(admin))).ok, false);
  assert.deepEqual(await saveSite(server, { siteId: added.id, name: ' Shop ', pathPrefix: '/Store/' }, by(boss)), { ok: true });
  // Taken by another site, as its prefix or as its key (which it answers to on localhost).
  assert.match(JSON.stringify(await saveSite(server, { siteId: blogId, name: 'Blog', pathPrefix: 'store' }, by(boss))), /already uses/);
  assert.match(JSON.stringify(await saveSite(server, { siteId: blogId, name: 'Blog', pathPrefix: 'shop' }, by(boss))), /already uses/);
  // Addresses Cera uses itself, and the default site, have no prefix.
  assert.equal((await saveSite(server, { siteId: blogId, name: 'Blog', pathPrefix: 'admin' }, by(boss))).ok, false);
  assert.equal((await saveSite(server, { siteId: blogId, name: 'Blog', pathPrefix: 'a b' }, by(boss))).ok, false);
  assert.equal((await saveSite(server, { siteId: defaultId, name: 'Main', pathPrefix: 'main' }, by(boss))).ok, false);
  assert.equal((await saveSite(server, { siteId: blogId, name: '  ' }, by(boss))).ok, false);
  assert.deepEqual(await saveSite(server, { siteId: defaultId, name: 'Main' }, by(boss)), { ok: true });

  assert.equal((await setSiteDomains(server, { siteId: added.id, domains: ['shop.example.com'] }, by(admin))).ok, false);
  assert.deepEqual(await setSiteDomains(server, { siteId: added.id, domains: ['https://Shop.Example.com/', 'www.shop.example.com', 'shop.example.com'], primary: 'www.shop.example.com' }, by(boss)), { ok: true });
  assert.match(JSON.stringify(await setSiteDomains(server, { siteId: blogId, domains: ['shop.example.com'] }, by(boss))), /belongs to another site/);
  assert.equal((await setSiteDomains(server, { siteId: blogId, domains: ['blog.example.com:8080'] }, by(boss))).ok, false);
  assert.equal((await setSiteDomains(server, { siteId: blogId, domains: ['not a domain'] }, by(boss))).ok, false);

  const sites = await listSites(server);
  const saved = sites.find((info) => info.key === 'shop')!;
  assert.deepEqual([saved.name, saved.pathPrefix, saved.domains, saved.primaryDomain], ['Shop', 'store', ['shop.example.com', 'www.shop.example.com'], 'www.shop.example.com']);
  assert.equal(sites.find((info) => info.isDefault)!.name, 'Main');
  // The refused changes left the blog as it was.
  assert.deepEqual([sites.find((info) => info.key === 'blog')!.pathPrefix, sites.find((info) => info.key === 'blog')!.domains], [null, []]);

  // Replacing the list drops what's left out; with no primary named, the first by name.
  assert.deepEqual(await setSiteDomains(server, { siteId: added.id, domains: ['b.example.com', 'a.example.com'] }, by(boss)), { ok: true });
  const again = (await listSites(server)).find((info) => info.key === 'shop')!;
  assert.deepEqual([again.domains, again.primaryDomain], [['a.example.com', 'b.example.com'], 'a.example.com']);
  assert.deepEqual(await setSiteDomains(server, { siteId: added.id, domains: [] }, by(boss)), { ok: true });
  assert.deepEqual((await listSites(server)).find((info) => info.key === 'shop')!.domains, []);

  assert.equal(cleanDomain(' HTTPS://Shop.Example.com/path?x=1 '), 'shop.example.com');
});

test('the network’s functions are the service role’s only', async () => {
  const db = await createTestDb();
  const boss = await addNetworkAdmin(db);
  const asBoss = fakeSupabase(db, 'authenticated', { sub: boss });
  for (const [name, parameters] of [
    ['cera_add_site', { p_key: 'shop', p_name: 'Shop', p_acting: boss }],
    ['cera_save_site', { p_site: boss, p_name: 'x', p_path_prefix: null, p_acting: boss }],
    ['cera_set_site_domains', { p_site: boss, p_domains: [], p_primary: null, p_acting: boss }],
    ['cera_delete_site', { p_site: boss, p_key: 'shop', p_acting: boss }],
  ] as const) {
    assert.equal((await asBoss.rpc(name, parameters)).error?.code, '42501', name);
    assert.equal((await fakeSupabase(db, 'anon').rpc(name, parameters)).error?.code, '42501', name);
  }
});

test('network admins make and unmake network admins, but not themselves', async () => {
  const db = await createTestDb();
  const server = fakeServer(db);
  const made = await server.auth.admin.createUser({ email: 'boss@example.com', password: 'x'.repeat(20), email_confirm: true, app_metadata: { cera_network_admin: true } });
  const boss = made.data.user!.id;
  const other = (await server.auth.admin.createUser({ email: 'ada@example.com', password: 'x'.repeat(20), email_confirm: true })).data.user!.id;
  const by = (user: string) => ({ actingUserId: user });

  assert.deepEqual(await listNetworkAdmins(server), [{ id: boss, email: 'boss@example.com' }]);
  assert.equal((await setNetworkAdmin(server, { email: 'ada@example.com', admin: true }, by(other))).ok, false);
  assert.match(JSON.stringify(await setNetworkAdmin(server, { email: 'nobody@example.com', admin: true }, by(boss))), /No account has that email/);
  assert.equal((await setNetworkAdmin(server, { email: 'boss@example.com', admin: true }, by(boss))).ok, false);
  assert.deepEqual(await setNetworkAdmin(server, { email: ' Ada@Example.com ', admin: true }, by(boss)), { ok: true, admin: { id: other, email: 'ada@example.com' } });
  assert.deepEqual((await listNetworkAdmins(server)).map((admin) => admin.email), ['ada@example.com', 'boss@example.com']);
  // The database sees it at once: she is an admin of every site.
  assert.equal(await getOwnRole(fakeSupabase(db, 'authenticated', { sub: other })), 'admin');

  assert.match(JSON.stringify(await setNetworkAdmin(server, { userId: boss, admin: false }, by(boss))), /can’t remove yourself/);
  assert.equal((await setNetworkAdmin(server, { userId: boss, admin: false }, by(other))).ok, true);
  assert.deepEqual((await listNetworkAdmins(server)).map((admin) => admin.email), ['ada@example.com']);
  assert.equal(await getOwnRole(fakeSupabase(db, 'authenticated', { sub: boss })), null);
  // No longer one, so no longer allowed.
  assert.equal((await setNetworkAdmin(server, { userId: other, admin: false }, by(boss))).ok, false);
});

/* ------------------------------------------------------------------ */
/* createCera's admin for several sites                                */
/* ------------------------------------------------------------------ */

/** What Next's redirect() and notFound() throw, read back. */
/** A site with something of everything a site holds. Returns what to count afterwards. */
async function fillSite(db: PGlite, server: SupabaseClient, siteId: string, editor: string, name: string) {
  const pageId = crypto.randomUUID();
  const saved = await savePage(server, landingPage, { id: pageId, contentType: 'landing_page', slug: 'about', title: `About ${name}`, boxes: {}, panels: [] }, { mode: 'draft', expectedVersion: 0, userId: editor, site: siteId });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  for (const file of ['a.png', 'b.png']) await db.query(`insert into public.cera_media (path, kind, site_id) values ($1, 'image', $2)`, [`sites/${name}/2026/12/${file}`, siteId]);
  await db.query(`insert into public.cera_form_submissions (form_id, form_version, data, sender_key) values ($1, 1, '[]', 'k')`, [pageId]);
  await db.query(`insert into public.cera_settings (site_id, key, value) values ($1, 'site', '{}')`, [siteId]);
  await db.query(`insert into public.cera_site_domains (domain, site_id, is_primary) values ($1, $2, true)`, [`${name}.example.com`, siteId]);
}

const TABLES = ['cera_pages', 'cera_page_revisions', 'cera_media', 'cera_form_submissions', 'cera_settings', 'cera_site_domains', 'cera_members'];
async function held(db: PGlite, siteId: string): Promise<number[]> {
  const counts: number[] = [];
  for (const table of TABLES) counts.push(Number((await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where site_id = $1`, [siteId])).rows[0]!.n));
  return counts;
}

test('a network admin deletes a site with everything in it, by its key; the default site stays', async () => {
  const db = await createTestDb();
  const server = fakeServer(db);
  const boss = await addNetworkAdmin(db);
  const shopId = await addSite(db, 'shop');
  const blogId = await addSite(db, 'blog');
  const defaultId = (await listSites(server)).find((info) => info.isDefault)!.id;
  const shopAdmin = await addUser(db, 'admin', shopId);
  const editor = await addUser(db, 'editor', shopId);
  await db.query('insert into public.cera_members (site_id, user_id, role) values ($1, $2, $3)', [blogId, editor, 'editor']);
  await fillSite(db, server, shopId, editor, 'shop');
  await fillSite(db, server, blogId, editor, 'blog');
  assert.deepEqual(await held(db, shopId), [1, 1, 2, 1, 1, 1, 2]);
  const blogBefore = await held(db, blogId);
  const by = (user: string) => ({ actingUserId: user });

  // The site's own admin can't, nor can anyone without its key, and never the default site.
  assert.deepEqual(await deleteSite(server, { siteId: shopId, confirmKey: 'shop' }, by(shopAdmin)), { ok: false, message: 'Only network admins can change sites.' });
  assert.match(JSON.stringify(await deleteSite(server, { siteId: shopId, confirmKey: 'blog' }, by(boss))), /Type the site’s key/);
  assert.match(JSON.stringify(await deleteSite(server, { siteId: shopId, confirmKey: '' }, by(boss))), /Type the site’s key/);
  assert.match(JSON.stringify(await deleteSite(server, { siteId: defaultId, confirmKey: 'default' }, by(boss))), /default site can’t be deleted/);
  assert.deepEqual(await held(db, shopId), [1, 1, 2, 1, 1, 1, 2]);

  // Storage is asked to remove the site's files, and only those.
  const removed: string[] = [];
  const bucket = server.storage.from('cera-media');
  server.storage.from = () => ({ ...bucket, remove: async (paths: string[]) => (removed.push(...paths), { data: [], error: null }) }) as never;
  assert.deepEqual(await deleteSite(server, { siteId: shopId, confirmKey: ' shop ' }, by(boss)), { ok: true, files: 2, filesLeft: 0 });
  assert.deepEqual(removed.sort(), ['sites/shop/2026/12/a.png', 'sites/shop/2026/12/b.png']);
  assert.deepEqual(await held(db, shopId), [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual((await listSites(server)).map((info) => info.key).sort(), ['blog', 'default']);
  // The other site and the accounts are as they were.
  assert.deepEqual(await held(db, blogId), blogBefore);
  assert.equal(Number((await db.query<{ n: number }>('select count(*)::int as n from auth.users where id = any($1)', [[shopAdmin, editor]])).rows[0]!.n), 2);
  // Gone is gone.
  assert.deepEqual(await deleteSite(server, { siteId: shopId, confirmKey: 'shop' }, by(boss)), { ok: false, message: 'That site no longer exists.' });

  // Files Storage won't remove are counted, and the site is deleted all the same.
  server.storage.from = () => ({ ...bucket, remove: async () => ({ data: null, error: { message: 'down' } }) }) as never;
  assert.deepEqual(await deleteSite(server, { siteId: blogId, confirmKey: 'blog' }, by(boss)), { ok: true, files: 2, filesLeft: 2 });
  assert.deepEqual((await listSites(server)).map((info) => info.key), ['default']);
});

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const digest = String((error as { digest?: string }).digest ?? '');
    if (digest.startsWith('NEXT_REDIRECT')) return `redirect ${digest.split(';')[2]}`;
    if (digest.includes('404')) return 'not found';
    throw error;
  }
  return 'rendered';
}

/** A network of two sites over a test database, signed in as `who.id` (changeable between calls). */
async function network(db: PGlite, who: { id: string | null }) {
  const server = fakeServer(db);
  const account = async (): Promise<User | null> => (who.id ? ((await server.auth.admin.getUserById(who.id)).data.user as User | null) : null);
  const clientOf = () => Object.assign(fakeSupabase(db, 'authenticated', { sub: who.id }), { auth: { getUser: async () => ({ data: { user: await account() } }) } }) as unknown as SupabaseClient;
  const cera = createCera({
    sites: [defineSite({ key: 'default', contentTypes }), defineSite({ key: 'shop', contentTypes: [landingPage] })],
    siteList: () => listSites(server),
    sitesChanged: () => undefined,
    // As createStaffAuth does, without cookies: the role on this site, read as the person.
    auth: ({ key, id }) => ({
      userClient: async () => clientOf(),
      async requireStaff(minimum: CeraRole = 'viewer') {
        const user = await account();
        if (!user) throw new Error('not signed in');
        const client = clientOf();
        const role = await getOwnRole(client, await id());
        if (!role || !roleAtLeast(role, minimum)) throw new Error(`refused on ${key}`);
        return { client, user, role, site: await id() };
      },
    }),
    publicClient: () => fakeSupabase(db, 'anon'),
    serviceClient: () => server,
    Client: () => null,
    secrets: { preview: () => undefined, cron: () => 'cron secret', forms: () => 'forms secret' },
  });
  return { cera, server };
}

test('the admin’s home sends each person to the first site they have a role on', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop', { pathPrefix: 'shop' });
  // In the database but not in code: nothing to open.
  const otherId = await addSite(db, 'other');
  const who: { id: string | null } = { id: null };
  const { cera } = await network(db, who);
  const open = (path: string[], query: Record<string, string> = {}) => outcome(() => cera.Page({ params: Promise.resolve({ path }), searchParams: Promise.resolve(query) }) as Promise<unknown>);

  assert.equal(await open([]), 'redirect /admin/login');
  who.id = await addUser(db, 'editor', shopId);
  assert.equal(await open([]), 'redirect /admin/shop');
  // A refusal is kept; "no role" was about another site.
  assert.equal(await open([], { error: 'forbidden' }), 'redirect /admin/shop?error=forbidden');
  assert.equal(await open([], { error: 'no-role' }), 'redirect /admin/shop');
  who.id = await addUser(db, 'viewer');
  assert.equal(await open([]), 'redirect /admin/default');
  who.id = await addNetworkAdmin(db);
  assert.equal(await open([]), 'redirect /admin/default');
  who.id = await addUser(db, null);
  assert.equal(await open([]), 'redirect /admin/login?error=no-role');
  who.id = await addUser(db, 'admin', otherId);
  assert.equal(await open([]), 'redirect /admin/login?error=no-role');

  assert.equal(await open(['nope']), 'not found');
  assert.equal(await open(['other']), 'not found');
  // A site's home is its first content type's list, under its key.
  assert.equal(await open(['shop']), `redirect /admin/shop/${cera.site('shop').screens.homePath.split('/').pop()}`);
  assert.ok(cera.site('shop').screens.homePath.startsWith('/admin/shop/'));
  assert.ok(cera.site('default').screens.homePath.startsWith('/admin/default/'));

  assert.deepEqual(await cera.generateMetadata({ params: Promise.resolve({ path: ['network'] }) }), { title: 'Network' });
  assert.deepEqual(await cera.generateMetadata({ params: Promise.resolve({ path: ['shop', 'users'] }) }), { title: 'People' });
  assert.throws(() => defineSite({ key: 'network', contentTypes }), /can't be a site's key/);
});

test('on a site’s own domain, the admin’s home opens that site, for someone with a role on it', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop', { pathPrefix: 'shop' });
  const blogId = await addSite(db, 'blog');
  await db.query(`insert into public.cera_site_domains (domain, site_id, is_primary) values ('shop.example.com', $1, true), ('www.shop.example.com', $1, false), ('blog.example.com', $2, true)`, [shopId, blogId]);
  const server = fakeServer(db);
  const openAs = async (id: string, host: string | undefined, query: Record<string, string> = {}) => {
    const user = (await server.auth.admin.getUserById(id)).data.user;
    const client = Object.assign(fakeSupabase(db, 'authenticated', { sub: id }), { auth: { getUser: async () => ({ data: { user } }) } }) as unknown as SupabaseClient;
    const { Home } = createNetworkAdmin({
      keys: ['default', 'blog', 'shop'],
      userClient: async () => client,
      siteList: () => listSites(server),
      host: async () => host,
      requireStaff: async () => assert.fail('not used'),
      serviceClient: () => server,
      Shell: () => null,
      Client: () => null,
      adminRoot: '/admin',
      apiPath: '/api/cera',
    });
    return outcome(() => Home({ query }));
  };

  const boss = await addNetworkAdmin(db);
  assert.equal(await openAs(boss, 'shop.example.com'), 'redirect /admin/shop');
  assert.equal(await openAs(boss, 'WWW.shop.example.com:443', { error: 'forbidden' }), 'redirect /admin/shop?error=forbidden');
  // No site's domain, or no request: the first site, as before.
  assert.equal(await openAs(boss, 'localhost:3100'), 'redirect /admin/default');
  assert.equal(await openAs(boss, undefined), 'redirect /admin/default');
  // Two sites, neither the default: the domain decides, not the alphabet.
  const both = await addUser(db, 'editor', shopId);
  await db.query('insert into public.cera_members (site_id, user_id, role) values ($1, $2, $3)', [blogId, both, 'editor']);
  assert.equal(await openAs(both, 'shop.example.com'), 'redirect /admin/shop');
  assert.equal(await openAs(both, 'blog.example.com'), 'redirect /admin/blog');
  // No role on the domain's site: a site they can open.
  assert.equal(await openAs(await addUser(db, 'editor', blogId), 'shop.example.com'), 'redirect /admin/blog');
});

test('a site that is in code but not in the database yet sends its admin to the Network screen', async () => {
  const db = await createTestDb();
  const who = { id: await addNetworkAdmin(db) };
  const { cera } = await network(db, who);
  assert.equal(await outcome(() => cera.Page({ params: Promise.resolve({ path: ['shop'] }) }) as Promise<unknown>), 'redirect /admin/network');
  // The Network screen adds it.
  assert.deepEqual(await cera.runAction('network:addSite', [{ key: 'shop' }]), { ok: true });
  assert.match(JSON.stringify(await cera.runAction('network:addSite', [{ key: 'blog' }])), /No site in code/);
  assert.deepEqual((await cera.siteList()).map((info) => info.key), ['default', 'shop']);
});

test('an action runs for the site it names, with the person’s role on that site', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop', { pathPrefix: 'shop' });
  const who = { id: await addUser(db, 'admin', shopId) };
  const { cera, server } = await network(db, who);

  // The shop's admin adds someone to the shop, and only there.
  const added = (await cera.runAction('shop:createUser', [{ email: 'new@example.com', role: 'editor' }])) as { ok: boolean };
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.equal((await listCeraUsers(server, { site: shopId })).find((user) => user.email === 'new@example.com')?.role, 'editor');
  assert.equal((await listCeraUsers(server)).find((user) => user.email === 'new@example.com')?.role, null);
  // They have no role on the default site, so its actions refuse them.
  await assert.rejects(cera.runAction('default:createUser', [{ email: 'other@example.com', role: 'editor' }]), /refused on default/);
  // An action with no site named is the default site's.
  await assert.rejects(cera.runAction('createUser', [{ email: 'other@example.com', role: 'editor' }]), /refused on default/);
  await assert.rejects(cera.runAction('nope:createUser', [{}]), /no site "nope"/);
  await assert.rejects(cera.runAction('shop:nope', []), /no admin action "nope"/);
  await assert.rejects(cera.runAction('network:nope', []), /no network action "nope"/);

  // Each site's uploads go to its own folder; the default site's stay where one site's are.
  const ticket = (await cera.runAction('shop:prepareMediaUpload', [{ name: 'hat.png', type: 'image/png', size: 1000 }])) as { ok: boolean; path?: string };
  assert.equal(ticket.ok, true, JSON.stringify(ticket));
  assert.match(String(ticket.path), /^sites\/shop\/\d{4}\//);
  who.id = await addUser(db, 'admin');
  const plain = (await cera.runAction('default:prepareMediaUpload', [{ name: 'hat.png', type: 'image/png', size: 1000 }])) as { path?: string };
  assert.match(String(plain.path), /^\d{4}\//);
});

test('the Network screen’s actions are for network admins', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop');
  // An admin of every site by membership still isn't a network admin.
  const admin = await addUser(db, 'admin');
  await db.query('insert into public.cera_members (site_id, user_id, role) values ($1, $2, $3)', [shopId, admin, 'admin']);
  const who = { id: admin };
  const { cera } = await network(db, who);
  const save = () => cera.runAction('network:saveSite', [{ siteId: shopId, name: 'Shop', pathPrefix: 'store', domains: ['shop.example.com', 'www.shop.example.com'] }]);

  assert.equal(await outcome(save), 'redirect /admin?error=forbidden');
  assert.equal(await outcome(() => cera.Page({ params: Promise.resolve({ path: ['network'] }) }) as Promise<unknown>), 'redirect /admin?error=forbidden');
  assert.equal((await cera.siteList()).find((info) => info.key === 'shop')!.pathPrefix, null);

  who.id = await addNetworkAdmin(db);
  assert.deepEqual(await save(), { ok: true });
  const saved = (await cera.siteList()).find((info) => info.key === 'shop')!;
  assert.deepEqual([saved.name, saved.pathPrefix, saved.primaryDomain, saved.domains], ['Shop', 'store', 'shop.example.com', ['shop.example.com', 'www.shop.example.com']]);
  // A refused domain is said so, and the name is kept.
  const refused = (await cera.runAction('network:saveSite', [{ siteId: shopId, name: 'The Shop', pathPrefix: 'store', domains: ['bad domain'] }])) as { ok: boolean; message?: string };
  assert.match(String(refused.message), /saved, but not the domains/);
  assert.equal((await cera.siteList()).find((info) => info.key === 'shop')!.name, 'The Shop');
  // The screen itself renders for them.
  assert.equal(await outcome(() => cera.Page({ params: Promise.resolve({ path: ['network'] }) }) as Promise<unknown>), 'rendered');

  // Deleting a site is theirs alone too, with its key typed.
  const remove = (confirmKey: string) => cera.runAction('network:deleteSite', [{ siteId: shopId, confirmKey }]);
  who.id = admin;
  assert.equal(await outcome(() => remove('shop')), 'redirect /admin?error=forbidden');
  who.id = await addNetworkAdmin(db);
  assert.equal(((await remove('store')) as { ok: boolean }).ok, false);
  assert.deepEqual(await remove('shop'), { ok: true, files: 0, filesLeft: 0 });
  assert.deepEqual((await cera.siteList()).map((info) => info.key), ['default']);
  // Still in code, so its admin sends a network admin to the Network screen, where it can be added again.
  assert.equal(await outcome(() => cera.Page({ params: Promise.resolve({ path: ['shop', 'pages'] }) }) as Promise<unknown>), 'redirect /admin/network');
});

test('the sidebar lists the sites a person can open, and network admins get the Network screen', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop', { pathPrefix: 'shop' });
  await db.query(`update public.cera_sites set name = 'Shop' where id = $1`, [shopId]);
  await addSite(db, 'other');
  const editor = await addUser(db, 'editor', shopId);
  const who = { id: editor };
  const { cera } = await network(db, who);

  /** The switcher a site's frame gives the sidebar, and where its "View site" leads. */
  async function frame(key: string) {
    const own = cera.site(key);
    const staff = await own.requireStaff();
    const shell = (await (own.screens.Shell as unknown as (props: object) => Promise<ReactElement<{ children: ReactElement[] }>>)({ staff, children: null })) as ReactElement<{ children: ReactElement[] }>;
    const sidebar = shell.props.children[0] as ReactElement<{ site?: SidebarSite; userLinks: Array<{ label: string; href: string }>}>;
    return { site: sidebar.props.site, view: sidebar.props.userLinks.find((link) => link.label === 'View site')?.href };
  }

  // Only the shop: they have no role on the default site.
  assert.deepEqual(await frame('shop'), { site: { name: 'Shop', sites: [{ name: 'Shop', href: '/admin/shop', current: true }] }, view: '/shop' });
  await db.query(`insert into public.cera_members (site_id, user_id, role) select id, $1, 'viewer' from public.cera_sites where is_default`, [editor]);
  assert.deepEqual((await frame('shop')).site?.sites, [
    { name: 'Default site', href: '/admin/default' },
    { name: 'Shop', href: '/admin/shop', current: true },
  ]);
  assert.equal((await frame('default')).view, '/');
  // A network admin sees every site code defines (not "other"), and the Network screen.
  who.id = await addNetworkAdmin(db);
  const boss = (await frame('default')).site!;
  assert.deepEqual([boss.sites.map((entry) => entry.href), boss.networkHref], [['/admin/default', '/admin/shop'], '/admin/network']);
});
