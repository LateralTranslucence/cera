// The Supabase module with a site named: pages, lists, settings and media stay with their site.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createPageResolver,
  findPublishedPage,
  finishMediaUpload,
  getApprovalSettings,
  getDraftPage,
  getPageForEditing,
  getPublishedPage,
  listMedia,
  listPages,
  mediaPathFor,
  pendingApprovals,
  prepareMediaUpload,
  saveApprovalSettings,
  savePage,
  siteIdOrDefault,
} from '../src/supabase/index.ts';
import type { StoredPage } from '../src/index.ts';
import { landingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';
import sample from '../examples/sample-page.json' with { type: 'json' };
import { addMember, addSite, addUser, createTestDb, fakeSupabase, type FakeObject } from './support/db.ts';

let db: PGlite;
let main: string;
let shop: string;
let editor: string; // an editor on both sites
let shopAdmin: string;
let mainOnly: string;
let server: SupabaseClient;
let staff: SupabaseClient; // the editor, signed in
let visitor: SupabaseClient;
const objects = new Map<string, FakeObject>();

before(async () => {
  db = await createTestDb();
  shop = await addSite(db, 'shop', { pathPrefix: 'shop' });
  editor = await addUser(db, 'editor');
  await addMember(db, editor, 'editor', shop);
  shopAdmin = await addUser(db, 'admin', shop);
  mainOnly = await addUser(db, 'editor');
  server = fakeSupabase(db, 'service_role', {}, objects);
  staff = fakeSupabase(db, 'authenticated', { sub: editor });
  visitor = fakeSupabase(db, 'anon');
  main = await siteIdOrDefault(server);
});

function newPage(slug: string, title: string): StoredPage {
  const page = structuredClone(sample) as unknown as StoredPage;
  page.id = crypto.randomUUID();
  page.slug = slug;
  page.title = title;
  return page;
}

const siteOf = async (id: string) => (await db.query<{ site_id: string }>('select site_id from public.cera_pages where id = $1', [id])).rows[0]?.site_id;

test('a page is saved to the site named, and read back from it', async () => {
  const onMain = await savePage(server, landingPage, newPage('about', 'About us'), { mode: 'publish', expectedVersion: 0, userId: editor });
  const onShop = await savePage(server, landingPage, newPage('about', 'About the shop'), { mode: 'publish', expectedVersion: 0, userId: editor, site: shop });
  assert.equal(onMain.ok && onShop.ok, true, JSON.stringify([onMain, onShop]));
  if (!onMain.ok || !onShop.ok) return;
  assert.equal(await siteOf(onMain.id), main);
  assert.equal(await siteOf(onShop.id), shop);

  // The same address on each site, live at once.
  assert.equal((await getPublishedPage(visitor, landingPage, 'about', { site: main }))?.page.title, 'About us');
  assert.equal((await getPublishedPage(visitor, landingPage, 'about', { site: shop }))?.page.title, 'About the shop');
  assert.equal((await getDraftPage(staff, landingPage, 'about', { site: shop }))?.page.title, 'About the shop');
  assert.equal((await findPublishedPage(visitor, [landingPage], 'about', { site: shop }))?.page.title, 'About the shop');

  // Opening a page for editing under the wrong site finds nothing.
  assert.equal((await getPageForEditing(staff, landingPage, onShop.id, { site: shop }))?.page.title, 'About the shop');
  assert.equal(await getPageForEditing(staff, landingPage, onShop.id, { site: main }), null);

  // Nor can it be saved as another site's page.
  const moved = await savePage(server, landingPage, { ...newPage('about', 'Moved'), id: onShop.id }, { mode: 'draft', expectedVersion: onShop.version, userId: editor, site: main });
  assert.equal(moved.ok, false);
  assert.equal(await siteOf(onShop.id), shop);
});

test('the role checked is the one on the page’s site', async () => {
  const refused = await savePage(server, landingPage, newPage('pricing', 'Pricing'), { mode: 'draft', expectedVersion: 0, userId: mainOnly, site: shop });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.reason, 'forbidden');
  const allowed = await savePage(server, landingPage, newPage('pricing', 'Pricing'), { mode: 'draft', expectedVersion: 0, userId: mainOnly, site: main });
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
});

test('lists and linked pages are one site’s', async () => {
  const titles = async (site?: string) => (await listPages(staff, { contentType: landingPage.name, site })).map((page) => page.title).sort();
  assert.deepEqual(await titles(shop), ['About the shop']);
  assert.deepEqual(await titles(main), ['About us', 'Pricing']);
  // With no site named, everything the person may read.
  assert.deepEqual(await titles(), ['About the shop', 'About us', 'Pricing']);

  const ids = (await listPages(staff, { contentType: landingPage.name })).map((page) => page.id);
  const found = await createPageResolver(visitor, [landingPage], { draft: false, site: shop }).byIds(ids);
  assert.deepEqual([...found.values()].map((page) => page.title), ['About the shop']);
});

test('approval settings are saved and read per site', async () => {
  const before = await getApprovalSettings(staff, { site: shop });
  const saved = await saveApprovalSettings(server, { tiers: { [landingPage.name]: ['admin'] }, someoneElse: false }, { expectedVersion: before.version, userId: shopAdmin, site: shop });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual((await getApprovalSettings(staff, { site: shop })).settings.tiers, { [landingPage.name]: ['admin'] });
  // The default site's are untouched, and are what's read when no site is named.
  assert.deepEqual((await getApprovalSettings(staff, { site: main })).settings.tiers, {});
  assert.deepEqual((await getApprovalSettings(staff)).settings.tiers, {});

  // An admin of the shop can't change another site's settings.
  const other = await saveApprovalSettings(server, { tiers: {}, someoneElse: true }, { expectedVersion: 0, userId: shopAdmin, site: main });
  assert.equal(other.ok, false);

  // So the shop's pages now wait for an admin, and the request shows under the shop only.
  const submitted = await savePage(server, landingPage, newPage('sale', 'Sale'), { mode: 'submit', expectedVersion: 0, userId: editor, site: shop });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.deepEqual((await pendingApprovals(staff, { site: shop })).map((request) => request.title), ['Sale']);
  assert.deepEqual(await pendingApprovals(staff, { site: main }), []);
});

test('uploads go to the site’s own library, in its own folder', async () => {
  assert.match(mediaPathFor('Sunset.JPG', 'image/jpeg', new Date('2026-12-13T00:00:00Z'), 'sites/shop'), /^sites\/shop\/2026\/12\/[0-9a-f]{8}-sunset\.jpg$/);
  assert.throws(() => mediaPathFor('a.png', 'image/png', new Date(), '../elsewhere'));

  async function upload(name: string, options: { site?: string; folder?: string }) {
    const prepared = await prepareMediaUpload(server, { name, type: 'image/png', size: 1000 }, { folder: options.folder });
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    if (!prepared.ok) throw new Error('not prepared');
    objects.set(prepared.path, { contentType: 'image/png', size: 1000 });
    const finished = await finishMediaUpload(server, { path: prepared.path }, { userId: editor, site: options.site });
    assert.equal(finished.ok, true, JSON.stringify(finished));
    return prepared.path;
  }
  const mainFile = await upload('logo.png', {});
  const shopFile = await upload('logo.png', { site: shop, folder: 'sites/shop' });
  assert.match(shopFile, /^sites\/shop\//);

  const paths = async (site?: string) => (await listMedia(staff, {}, { site })).map((item) => item.path).sort();
  assert.deepEqual(await paths(main), [mainFile]);
  assert.deepEqual(await paths(shop), [shopFile]);
  assert.deepEqual(await paths(), [mainFile, shopFile].sort());
  assert.deepEqual((await listMedia(staff, { unused: true }, { site: shop })).map((item) => item.path), [shopFile]);
  // Visitors don't see a library; someone on one site doesn't see another's.
  assert.deepEqual(await listMedia(visitor, {}, { site: shop }), []);
  assert.deepEqual(await listMedia(fakeSupabase(db, 'authenticated', { sub: mainOnly }), {}, { site: shop }), []);

  // Someone with no role on the site can't upload to it.
  const prepared = await prepareMediaUpload(server, { name: 'x.png', type: 'image/png', size: 10 });
  if (!prepared.ok) throw new Error('not prepared');
  objects.set(prepared.path, { contentType: 'image/png', size: 10 });
  const refused = await finishMediaUpload(server, { path: prepared.path }, { userId: mainOnly, site: shop });
  assert.deepEqual(refused, { ok: false, message: 'Your account can’t upload media.' });
});
