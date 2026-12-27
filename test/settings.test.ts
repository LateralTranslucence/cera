// A site's own settings (defineSettings): checks, storage, who may save, what counts as used, and the admin's screen.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkSettings, defineSettings, field, prepareSettings, readSettings, settingsForEditing, type SettingsOf } from '../src/index.ts';
import { deleteMedia, getApprovalSettings, getSettings, getStoredSettings, mediaUsage, pageLinks, saveApprovalSettings, savePage, saveSettings } from '../src/supabase/index.ts';
import { createAdminActions, createCera } from '../src/next/index.ts';
import type { Staff } from '../src/next/auth.ts';
import { roleAtLeast, type CeraRole } from '../src/roles.ts';
import { landingPage } from '../src/pages/landing-page.ts';
import { addSite, addUser, createTestDb, fakeServer, fakeSupabase, queryAs } from './support/db.ts';

const shopSettings = defineSettings({
  groups: {
    footer: { copyright: field.text({ default: 'The shop' }), about: field.html(), photo: field.media(), page: field.relation({ to: ['landing_page'] }) },
    contactForm: { from: field.email({ label: 'Sends from' }) },
  },
});

let db: PGlite;
let server: SupabaseClient;
let editor: string;
let author: string;
let admin: string;
let shop: string;

before(async () => {
  db = await createTestDb();
  server = fakeSupabase(db, 'service_role');
  editor = await addUser(db, 'editor');
  author = await addUser(db, 'author');
  admin = await addUser(db, 'admin');
  shop = await addSite(db, 'shop', { pathPrefix: 'shop' });
});

test('values are typed, get defaults, and one that no longer fits is left out', () => {
  const values: SettingsOf<typeof shopSettings> = readSettings(shopSettings, { contactForm: { from: 'not an address' } });
  const copyright: string = values.footer.copyright;
  assert.equal(copyright, 'The shop');
  assert.equal(values.contactForm.from, undefined);
  assert.equal(readSettings(shopSettings, null).footer.copyright, 'The shop');
  // The form shows the defaults the site uses, and keeps a bad value to fix.
  const shown = settingsForEditing(shopSettings, { contactForm: { from: 'not an address' } });
  assert.deepEqual([shown.footer!.copyright, shown.contactForm!.from], ['The shop', 'not an address']);
});

test('saving checks each field, names it by group, cleans rich text, and keeps what it doesn’t know', async () => {
  const bad = checkSettings(shopSettings, { contactForm: { from: 'nope' } });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.issues[0]!.path, ['contactForm', 'from']);
  const good = await prepareSettings(shopSettings, { footer: { about: '<p>Hi<script>alert(1)</script></p>', later: 1 }, old: { kept: true } });
  assert.ok(good.ok);
  assert.equal(good.values.footer!.about, '<p>Hi</p>');
  assert.equal(good.values.footer!.later, 1);
  assert.deepEqual(good.values.old, { kept: true });
});

test('each site has its own; editors save them, authors don’t, and an old version is refused', async () => {
  assert.equal((await getStoredSettings(server)).version, 0);
  const first = await saveSettings(server, shopSettings, { footer: { copyright: 'Main' } }, { expectedVersion: 0, userId: editor });
  assert.ok(first.ok);
  assert.equal(first.version, 1);
  assert.equal((await getSettings(server, shopSettings)).footer.copyright, 'Main');
  assert.equal((await getSettings(server, shopSettings, { site: shop })).footer.copyright, 'The shop');

  const stale = await saveSettings(server, shopSettings, {}, { expectedVersion: 0, userId: editor });
  assert.equal(!stale.ok && stale.reason, 'conflict');
  for (const [userId, site] of [[author, undefined], [editor, shop], [crypto.randomUUID(), undefined]] as const) {
    const refused = await saveSettings(server, shopSettings, {}, { expectedVersion: site ? 0 : 1, userId, site });
    assert.equal(!refused.ok && refused.reason, 'forbidden');
  }
});

test('approval settings are still for admins, and visitors read no settings', async () => {
  const settings = { tiers: {}, someoneElse: true };
  assert.equal((await saveApprovalSettings(server, settings, { expectedVersion: 0, userId: editor })).ok, false);
  assert.equal((await saveApprovalSettings(server, settings, { expectedVersion: 0, userId: admin })).ok, true);
  assert.equal((await getApprovalSettings(server)).settings.someoneElse, true);
  await assert.rejects(queryAs(db, 'anon', 'select * from public.cera_settings'), /permission denied/);
});

test('a file and a page the settings use count as used, and replacing the file updates them', async () => {
  const mediaId = crypto.randomUUID();
  await db.query(`insert into public.cera_media (id, site_id, path, kind, mime_type) values ($1, (select id from public.cera_sites where is_default), '2026/12/old.png', 'image', 'image/png')`, [mediaId]);
  const page = { id: crypto.randomUUID(), contentType: 'landing_page', slug: 'terms', title: 'Terms', boxes: {}, panels: [] };
  assert.ok((await savePage(server, landingPage, page, { mode: 'draft', expectedVersion: 0, userId: editor })).ok);
  const { version } = await getStoredSettings(server);
  const saved = await saveSettings(server, shopSettings, { footer: { photo: { id: mediaId, path: '2026/12/old.png', kind: 'image' }, page: [page.id] } }, { expectedVersion: version, userId: editor });
  assert.ok(saved.ok, JSON.stringify(saved));

  assert.deepEqual((await mediaUsage(server, '2026/12/old.png')).map((use) => [use.title, use.contentType, use.live]), [['Settings', 'cera_settings', true]]);
  assert.deepEqual((await pageLinks(server, page.id)).map((link) => link.contentType), ['cera_settings']);
  assert.equal((await deleteMedia(server, mediaId, { userId: editor })).ok, false);

  const replaced = await db.query<{ result: { pages: number } }>('select public.cera_replace_media($1, $2, $3) as result', [mediaId, { path: '2026/12/new.png', mimeType: 'image/png', kind: 'image' }, editor]);
  assert.equal(replaced.rows[0]!.result.pages, 1);
  assert.equal((await getSettings(server, shopSettings)).footer.photo?.path, '2026/12/new.png');
});

/** requireStaff for someone with this role on the default site. */
const signedIn = (role: CeraRole, id: string) => async (minimum: CeraRole = 'viewer') => {
  if (!roleAtLeast(role, minimum)) throw new Error('forbidden');
  return { role, user: { id, email: `${role}@cera.test` }, client: server } as unknown as Staff;
};

test('the action saves for the role the definition asks for, and refreshes the site', async () => {
  let changed = 0;
  const actionsFor = (role: CeraRole, id: string, settings: Parameters<typeof createAdminActions>[0]['settings']) =>
    createAdminActions({ contentTypes: [landingPage], settings, staff: signedIn(role, id), userClient: async () => server, serviceClient: () => server, liveChanged: () => void changed++ });
  const { version } = await getStoredSettings(server);
  const input = { values: { footer: { copyright: 'New' } }, expectedVersion: version };
  const adminsOnly = defineSettings({ ...shopSettings, role: 'admin' });
  await assert.rejects(actionsFor('editor', editor, adminsOnly).saveSiteSettings(input), /forbidden/);
  await assert.rejects(actionsFor('editor', editor, undefined).saveSiteSettings(input), /no settings/);
  assert.equal(changed, 0);
  assert.ok((await actionsFor('editor', editor, shopSettings).saveSiteSettings(input)).ok);
  assert.equal(changed, 1);
});

/** Which screens the browser side would draw at an address, for someone signed in. */
async function screensAt(path: string[], role: CeraRole, id: string, settings?: typeof shopSettings): Promise<{ screens: string[]; links: string[] }> {
  const cera = createCera({ contentTypes: [landingPage], ...(settings && { settings }), auth: { requireStaff: signedIn(role, id), userClient: async () => server }, publicClient: () => server, serviceClient: () => fakeServer(db), Client: () => null });
  const screens: string[] = [];
  const links: string[] = [];
  const walk = async (node: unknown): Promise<void> => {
    const current = await node;
    if (Array.isArray(current)) return void (await Promise.all(current.map(walk)));
    if (!current || typeof current !== 'object' || !('props' in current)) return;
    const { type, props } = current as unknown as { type: unknown; props: Record<string, unknown> };
    if (typeof props.screen === 'string') return void screens.push(props.screen);
    if (typeof props.href === 'string') links.push(props.href);
    // Shell reads the sidebar; only what's inside it matters here.
    if (typeof type === 'function' && !('active' in props)) return walk((type as (props: unknown) => unknown)(props));
    return walk(props.children);
  };
  await walk(cera.Page({ params: Promise.resolve({ path }) }));
  return { screens, links };
}

test('Settings: the site’s own for editors, approvals in a tab for admins, and only approvals where a site has none', async () => {
  assert.deepEqual(await screensAt(['settings'], 'editor', editor, shopSettings), { screens: ['site-settings'], links: [] });
  assert.deepEqual(await screensAt(['settings'], 'admin', admin, shopSettings), { screens: ['site-settings'], links: ['/admin/settings', '/admin/settings/approvals'] });
  await assert.rejects(screensAt(['settings', 'approvals'], 'editor', editor, shopSettings), /forbidden/);
  assert.deepEqual((await screensAt(['settings'], 'admin', admin)).screens, ['settings']);
  await assert.rejects(screensAt(['settings'], 'author', author, shopSettings), /forbidden/);
});
