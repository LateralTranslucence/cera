// createSite (cera/next/site): a site's public side without the admin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createCera, defineSite } from '../src/next/index.ts';
import { createSite } from '../src/next/site.ts';
import type { SiteInfo } from '../src/sites.ts';
import { contentTypes } from '../examples/next-site/sites/default/content-types/index.ts';
import { landingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';
import { LandingPageView } from '../src/pages/views.tsx';
import pkg from '../package.json' with { type: 'json' };
import { clientModules, loadedBy } from './support/graph.ts';

test('createSite’s entry loads none of the admin', () => {
  const loaded = loadedBy('next/site.ts');
  for (const admin of ['next/admin-screens.tsx', 'next/admin-actions.ts', 'next/network.tsx', 'next/team.tsx', 'next/auth.ts', 'next/cera.tsx']) {
    assert.ok(!loaded.includes(admin), `${admin} is loaded`);
  }
  assert.deepEqual(loaded.filter((file) => file.startsWith('admin/')), []);
  // The client components it brings are the site's: the preview banner's link and the panels'.
  const clients = clientModules(loaded);
  assert.ok(clients.includes('next/ExitPreviewLink.tsx'), clients.join(', '));
  // The walk does follow the package's imports.
  assert.ok(loaded.includes('next/public-site.tsx') && loaded.includes('pages/views.tsx') && loaded.includes('supabase/index.ts'), loaded.join(', '));
});

test('createSite’s entry brings no core panel: a site’s content types list the ones its pages get', () => {
  const loaded = loadedBy('next/site.ts');
  // Not a definition (they import their components) and not a component.
  assert.deepEqual(loaded.filter((file) => /^panels\/(?:.*\.panel\.ts|index\.ts)$/.test(file)), []);
  assert.deepEqual(clientModules(loaded).filter((file) => file.startsWith('panels/')), []);
  // The parts Cera's views draw with are kept.
  assert.ok(loaded.includes('panels/Html.tsx') && loaded.includes('panels/CtaLinks.tsx'), loaded.join(', '));
});

test('createSite has an entry of its own in the package', () => {
  const entry = (pkg.exports as Record<string, unknown>)['./next/site'];
  assert.deepEqual(entry, { source: './src/next/site.ts', types: './dist/next/site.d.ts', default: './dist/next/site.js' });
});

const unused = () => {
  throw new Error('no client in this test');
};
const info = (key: string, extra: Partial<SiteInfo> = {}): SiteInfo => ({ id: `id-${key}`, key, name: key, pathPrefix: null, isDefault: false, domains: [], ...extra });
const all = [info('default', { isDefault: true, domains: ['example.com'], primaryDomain: 'example.com' }), info('shop', { pathPrefix: 'shop' })];
const notFound = (error: unknown) => /^NEXT_HTTP_ERROR_FALLBACK;404$/.test((error as { digest?: string }).digest ?? '');

test('createSite: one site’s pages, with no admin and no Client', async () => {
  const site = createSite({ contentTypes }, { publicClient: unused, serviceClient: unused });
  assert.deepEqual(Object.keys(site).sort(), ['PreviewBanner', 'SitePage', 'href', 'loadContext', 'loadMenu', 'loadPage', 'loadSettings', 'siteList', 'siteMetadata', 'staticParams', 'views']);
  assert.equal(site.views.viewFor('landing_page'), LandingPageView);
  assert.equal(await site.href('/about'), '/about');
  assert.deepEqual(await site.staticParams(), []);
  // Nothing is routed at three segments, so nothing is read.
  assert.deepEqual(await site.siteMetadata({ params: Promise.resolve({ path: ['a', 'b', 'c'] }) }), {});
});

test('createSite: a site of several, by its key, where createCera’s would be', async () => {
  const shopSite = defineSite({ key: 'shop', contentTypes: [landingPage] });
  const shop = createSite(shopSite, { siteList: async () => all, publicClient: unused, serviceClient: unused });
  const cera = createCera({
    sites: [defineSite({ key: 'default', contentTypes }), shopSite],
    siteList: async () => all,
    auth: () => ({ requireStaff: unused, userClient: unused as () => Promise<SupabaseClient> }),
    publicClient: unused,
    serviceClient: unused,
    Client: () => null,
  });
  const theirs = cera.site('shop');
  assert.deepEqual(shop.views.routedTypes, theirs.views.routedTypes);
  for (const params of [undefined, { base: '_' }, Promise.resolve({ base: 'shop' })]) {
    assert.equal(await shop.href('/hats', params), await theirs.href('/hats', params));
  }
  assert.equal(await shop.href('/hats'), '/shop/hats');
  assert.equal(await shop.href('/', { base: '_' }), '/');
  await assert.rejects(shop.href('/', { base: '../x' }), notFound);
  // A route file from before [base] still works.
  assert.deepEqual(await shop.siteMetadata({ params: Promise.resolve({ path: ['_', 'a', 'b', 'c'] }) }), {});
  assert.equal(await shop.siteList(), all);

  // Not in the site list yet: not found, as createCera's.
  const unlisted = createSite(defineSite({ key: 'blog', contentTypes: [landingPage] }), { siteList: async () => all, publicClient: unused, serviceClient: unused });
  await assert.rejects(unlisted.href('/'), notFound);
  await assert.rejects(unlisted.SitePage({ params: Promise.resolve({ path: [] }) }), notFound);
});

test('createSite: a key is checked, and the site’s views are its own', () => {
  assert.throws(() => createSite({ key: 'My Shop', contentTypes }), /can't be a site's key/);
  assert.throws(() => createSite({ key: 'login', contentTypes }), /can't be a site's key/);
  const View = () => null;
  assert.equal(createSite({ contentTypes, views: { landing_page: View } }).views.viewFor('landing_page'), View);
  // Making it reads nothing: a build has no secrets.
  assert.doesNotThrow(() => createSite(defineSite({ key: 'shop', contentTypes })));
});
