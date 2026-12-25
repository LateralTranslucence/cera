// createSite (cera/next/site): a site's public side without the admin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createCera, defineSite } from '../src/next/index.ts';
import { createSite } from '../src/next/site.ts';
import type { SiteInfo } from '../src/sites.ts';
import { contentTypes } from '../examples/next-site/sites/default/content-types/index.ts';
import { landingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';
import { LandingPageView } from '../src/pages/views.tsx';
import pkg from '../package.json' with { type: 'json' };

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The modules a file loads at run time, followed through the package's own
 * relative imports: imports of types only are left out, as TypeScript
 * leaves them out of the JavaScript.
 */
function runtimeGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const statements = source.matchAll(/^(import|export)\s+([^;]*?)\s*from\s*['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gms);
    for (const [, , clause, fromPath, bare, dynamic] of statements) {
      const target = fromPath ?? bare ?? dynamic!;
      if (!target.startsWith('.')) continue;
      if (clause !== undefined) {
        if (/^type\b/.test(clause)) continue;
        // `{ type A, type B }` with nothing else is erased too.
        const braced = clause.match(/^\{([^}]*)\}$/);
        if (braced && braced[1]!.split(',').map((part) => part.trim()).filter(Boolean).every((part) => part.startsWith('type '))) continue;
      }
      const path = resolve(dirname(file), target);
      assert.ok(existsSync(path), `${relative(repo, file)} imports ${target}, which isn't there`);
      visit(path);
    }
  };
  visit(entry);
  return seen;
}

test('createSite’s entry loads none of the admin', () => {
  const loaded = [...runtimeGraph(join(repo, 'src', 'next', 'site.ts'))].map((file) => relative(join(repo, 'src'), file));
  for (const admin of ['next/admin-screens.tsx', 'next/admin-actions.ts', 'next/network.tsx', 'next/team.tsx', 'next/auth.ts', 'next/cera.tsx']) {
    assert.ok(!loaded.includes(admin), `${admin} is loaded`);
  }
  assert.deepEqual(loaded.filter((file) => file.startsWith('admin/')), []);
  // The client components it brings are the site's: the preview banner's link and the panels'.
  const clients = loaded.filter((file) => /^\s*['"]use client['"]/.test(readFileSync(join(repo, 'src', file), 'utf8')));
  assert.ok(clients.includes('next/ExitPreviewLink.tsx'), clients.join(', '));
  // The walk does follow the package's imports.
  assert.ok(loaded.includes('next/public-site.tsx') && loaded.includes('pages/views.tsx') && loaded.includes('supabase/index.ts'), loaded.join(', '));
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
  assert.deepEqual(Object.keys(site).sort(), ['PreviewBanner', 'SitePage', 'href', 'loadContext', 'loadMenu', 'loadPage', 'siteList', 'siteMetadata', 'staticParams', 'views']);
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
