// Which site a request is for: matching by domain and prefix, the proxy's rewrites, and each site's own endpoints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createCera, createSearchHandler, defineSite, type CeraNetworkOptions } from '../src/next/index.ts';
import { createCeraProxy } from '../src/next/proxy.ts';
import { baseOfSegment, baseSegment, matchSite, siteBase, withBase, type SiteInfo } from '../src/sites.ts';
import { createPageResolver, getMenu, listSites, savePage } from '../src/supabase/index.ts';
import type { StoredPage } from '../src/index.ts';
import { menuType } from '../src/menus/menu-type.ts';
import { contentTypes } from '../examples/next-site/sites/default/content-types/index.ts';
import { landingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';
import sample from '../examples/sample-page.json' with { type: 'json' };
import { addSite, addUser, createTestDb, fakeSupabase } from './support/db.ts';

const site = (key: string, extra: Partial<SiteInfo> = {}): SiteInfo => ({ id: `id-${key}`, key, name: key, pathPrefix: null, isDefault: false, domains: [], ...extra });
const main = site('default', { isDefault: true, domains: ['example.com', 'www.example.com'], primaryDomain: 'example.com' });
const shop = site('shop', { pathPrefix: 'shop' });
const blog = site('blog', { domains: ['blog.example.com'], primaryDomain: 'blog.example.com' });
const docs = site('docs', { pathPrefix: 'help', domains: ['docs.example.com'], primaryDomain: 'docs.example.com' });
const all = [main, shop, blog, docs];

const found = (host: string, path: string) => {
  const match = matchSite(all, host, path);
  return match && [match.site.key, match.base, match.path, ...(match.redirect ? [match.redirect] : [])];
};

test('a site is matched by its domain, then by a path prefix on the default site’s address', () => {
  assert.deepEqual(found('example.com', '/about'), ['default', '', '/about']);
  assert.deepEqual(found('WWW.Example.com:443', '/'), ['default', '', '/']);
  assert.deepEqual(found('blog.example.com', '/'), ['blog', '', '/']);
  assert.deepEqual(found('blog.example.com', '/2026/hello'), ['blog', '', '/2026/hello']);
  assert.deepEqual(found('example.com', '/shop'), ['shop', '/shop', '/']);
  assert.deepEqual(found('example.com', '/shop/hats/red'), ['shop', '/shop', '/hats/red']);
  // Only whole segments count.
  assert.deepEqual(found('example.com', '/shopping'), ['default', '', '/shopping']);
  // A site's own domain serves only that site: /shop there is one of its pages.
  assert.deepEqual(found('blog.example.com', '/shop/hats'), ['blog', '', '/shop/hats']);
  // A site with a domain isn't under its key on a real address, and one with both lives at its domain.
  assert.deepEqual(found('example.com', '/blog'), ['default', '', '/blog']);
  assert.deepEqual(found('example.com', '/help/start'), ['docs', '', '/start', 'https://docs.example.com/start']);
});

test('on a host that is no site’s domain, every site answers to a prefix', () => {
  assert.deepEqual(found('localhost:3000', '/'), ['default', '', '/']);
  assert.deepEqual(found('localhost:3000', '/shop/hats'), ['shop', '/shop', '/hats']);
  // By its key when it has no prefix; no redirect to its domain, so previews can show it.
  assert.deepEqual(found('localhost:3000', '/blog/2026'), ['blog', '/blog', '/2026']);
  assert.deepEqual(found('my-preview.vercel.app', '/help'), ['docs', '/help', '/']);
  assert.deepEqual(found('localhost:3000', '/docs'), ['default', '', '/docs']);
  // Nothing to serve without a default site.
  assert.equal(matchSite([shop], 'localhost', '/about'), null);
  assert.equal(matchSite([], 'localhost', '/'), null);
});

test('links get the prefix the site is served under on this host', () => {
  assert.equal(siteBase(all, shop, 'example.com'), '/shop');
  assert.equal(siteBase(all, blog, 'blog.example.com'), '');
  assert.equal(siteBase(all, blog, 'localhost:3000'), '/blog');
  assert.equal(siteBase(all, docs, 'localhost'), '/help');
  assert.equal(siteBase(all, main, 'localhost'), '');
  assert.equal(siteBase(all, shop, undefined), '/shop');

  assert.equal(withBase('/shop', '/about'), '/shop/about');
  assert.equal(withBase('/shop', '/'), '/shop');
  assert.equal(withBase('', '/about'), '/about');
  // Only addresses on the site.
  assert.equal(withBase('/shop', 'https://elsewhere.test/a'), 'https://elsewhere.test/a');
  assert.equal(withBase('/shop', '//elsewhere.test/a'), '//elsewhere.test/a');
  assert.equal(withBase('/shop', '#top'), '#top');
  assert.equal(withBase('/shop', ''), '');
});

test('the base travels as one segment of the rewritten address', () => {
  assert.equal(baseSegment(''), '_');
  assert.equal(baseSegment('/shop'), 'shop');
  assert.equal(baseOfSegment('_'), '');
  assert.equal(baseOfSegment('shop'), '/shop');
  assert.equal(baseOfSegment('my-shop2'), '/my-shop2');
  // Only what a prefix can be.
  for (const segment of [undefined, '', 'Shop', 'a/b', '..', '-shop', 'shop_']) assert.equal(baseOfSegment(segment), null, String(segment));
});

test('the proxy sends a request to its site’s folder', async () => {
  let reads = 0;
  const proxy = createCeraProxy({
    sites: async () => {
      reads++;
      return all;
    },
  });
  const ask = async (url: string, headers: Record<string, string> = {}) => {
    const response = await proxy(new NextRequest(url, { headers }));
    return { rewrite: response.headers.get('x-middleware-rewrite'), next: response.headers.get('x-middleware-next'), location: response.headers.get('location'), status: response.status };
  };

  // After the site's key, what its links start with there: its prefix, or _ on its own domain.
  assert.equal((await ask('https://example.com/shop/hats?color=red')).rewrite, 'https://example.com/sites/shop/shop/hats?color=red');
  assert.equal((await ask('https://example.com/shop')).rewrite, 'https://example.com/sites/shop/shop');
  assert.equal((await ask('https://blog.example.com/2026/hello')).rewrite, 'https://blog.example.com/sites/blog/_/2026/hello');
  // On a host that is no site's, a site with a domain is under its prefix (or key).
  assert.equal((await ask('http://localhost:3000/help/start')).rewrite, 'http://localhost:3000/sites/docs/help/start');
  assert.equal((await ask('http://localhost:3000/blog')).rewrite, 'http://localhost:3000/sites/blog/blog');
  // In draft-mode preview, on another site's domain too.
  assert.equal((await ask('https://example.com/blog/2026', { cookie: '__prerender_bypass=x' })).rewrite, 'https://example.com/sites/blog/blog/2026');
  // Behind a host that forwards the visitor's.
  assert.equal((await ask('http://internal:3000/', { 'x-forwarded-host': 'blog.example.com' })).rewrite, 'http://internal:3000/sites/blog/_');
  // The default site's pages are where they always were.
  assert.deepEqual(await ask('https://example.com/about'), { rewrite: null, next: '1', location: null, status: 200 });
  // A site with a domain, asked for under its prefix.
  assert.deepEqual(await ask('https://example.com/help/start?a=1'), { rewrite: null, next: null, location: 'https://docs.example.com/start?a=1', status: 308 });
  // The folders aren't addresses.
  assert.equal((await ask('https://example.com/sites/shop/hats')).rewrite, 'https://example.com/_cera/not-found');
  assert.equal((await ask('https://blog.example.com/sites/default')).rewrite, 'https://blog.example.com/_cera/not-found');
  // Cera's endpoints and Next's files are the same on every host.
  assert.equal((await ask('https://blog.example.com/api/cera/sites/blog/search')).next, '1');
  assert.equal((await ask('https://blog.example.com/_next/static/x.js')).next, '1');
  // The sites were read once for all of that.
  assert.equal(reads, 1);
});

test('the proxy leaves a one-site install alone, and serves on when the sites can’t be read', async () => {
  const single = createCeraProxy({ sites: async () => [site('default', { isDefault: true })] });
  const plain = await single(new NextRequest('https://example.com/sites/anything'));
  assert.equal(plain.headers.get('x-middleware-next'), '1');

  let fail = false;
  let reads = 0;
  const flaky = createCeraProxy({
    keepSeconds: 0,
    sites: async () => {
      reads++;
      if (fail) throw new Error('database away');
      return all;
    },
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await flaky(new NextRequest('https://blog.example.com/'))).headers.get('x-middleware-rewrite'), 'https://blog.example.com/sites/blog/_');
    fail = true;
    // The last sites known still route.
    assert.equal((await flaky(new NextRequest('https://blog.example.com/'))).headers.get('x-middleware-rewrite'), 'https://blog.example.com/sites/blog/_');
    assert.equal(reads, 2);
    const never = createCeraProxy({ sites: async () => Promise.reject(new Error('database away')) });
    assert.equal((await never(new NextRequest('https://blog.example.com/'))).headers.get('x-middleware-next'), '1');
  } finally {
    console.warn = warn;
  }
});

function newPage(slug: string, title: string): StoredPage {
  const page = structuredClone(sample) as unknown as StoredPage;
  page.id = crypto.randomUUID();
  page.slug = slug;
  page.title = title;
  return page;
}

test('the sites are read from the database, and links to a prefixed site’s pages carry its prefix', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop', { pathPrefix: 'shop' });
  const blogId = await addSite(db, 'blog');
  await db.query(`insert into public.cera_site_domains (domain, site_id, is_primary) values ('blog.example.com', $1, true), ('www.blog.example.com', $1, false)`, [blogId]);
  const server = fakeSupabase(db, 'service_role');
  const visitor = fakeSupabase(db, 'anon');

  const sites = await listSites(server);
  assert.deepEqual(
    sites.map((info) => [info.key, info.isDefault, info.pathPrefix, info.domains, info.primaryDomain]),
    [
      ['default', true, null, [], undefined],
      ['blog', false, null, ['blog.example.com', 'www.blog.example.com'], 'blog.example.com'],
      ['shop', false, 'shop', [], undefined],
    ],
  );
  // Visitors can't list the sites.
  await assert.rejects(listSites(visitor), { code: '42501' });

  const editor = await addUser(db, 'editor', shopId);
  const hats = await savePage(server, landingPage, newPage('hats', 'Hats'), { mode: 'publish', expectedVersion: 0, userId: editor, site: shopId });
  const home = await savePage(server, landingPage, newPage('home', 'Shop'), { mode: 'publish', expectedVersion: 0, userId: editor, site: shopId });
  assert.equal(hats.ok && home.ok, true, JSON.stringify([hats, home]));
  if (!hats.ok || !home.ok) return;
  const base = siteBase(sites, sites.find((info) => info.key === 'shop')!, 'example.com');
  const linked = await createPageResolver(visitor, [landingPage], { draft: false, site: shopId, base }).byIds([hats.id, home.id]);
  assert.deepEqual(linked.map((page) => page.url), ['/shop/hats', '/shop']);

  // A menu's links to pages carry it too; an address typed by hand is left as written.
  const menu: StoredPage = {
    id: crypto.randomUUID(),
    contentType: menuType.name,
    slug: 'main',
    title: 'Main',
    boxes: { menu: { items: [{ _id: 'a', label: 'Hats', page: hats.id, newTab: false, children: [] }, { _id: 'b', label: 'Contact', url: '/contact', newTab: false, children: [] }] } },
    panels: [],
  };
  const saved = await savePage(server, menuType, menu, { mode: 'publish', expectedVersion: 0, userId: editor, site: shopId });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const links = await getMenu(visitor, menuType, 'main', { contentTypes: [landingPage], site: shopId, base });
  assert.deepEqual(links.map((link) => [link.label, link.href]), [['Hats', '/shop/hats'], ['Contact', '/contact']]);
  // The default site has no menu called main.
  assert.deepEqual(await getMenu(visitor, menuType, 'main', { contentTypes: [landingPage], site: sites[0]!.id }), []);
});

test('a site’s search endpoint only finds that site’s pages', async () => {
  const db = await createTestDb();
  const shopId = await addSite(db, 'shop', { pathPrefix: 'shop' });
  const editor = await addUser(db, 'editor', shopId);
  const server = fakeSupabase(db, 'service_role');
  const page = newPage('find', 'Find things');
  page.panels = [{ id: 'p_search', type: 'cera/search', v: 1, data: {} }];
  const saved = await savePage(server, landingPage, page, { mode: 'publish', expectedVersion: 0, userId: editor, site: shopId });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  if (!saved.ok) return;

  const defaultId = (await listSites(server)).find((info) => info.isDefault)!.id;
  const handler = (id: string, base: string) => createSearchHandler({ client: () => fakeSupabase(db, 'anon'), contentTypes, site: async () => ({ id, base }) });
  const url = `https://example.com/api/cera/sites/shop/search?pageId=${saved.id}&panelId=p_search`;
  const own = await handler(shopId, '/shop').GET(new Request(url));
  assert.equal(own.status, 200, await own.clone().text());
  const { results } = (await own.json()) as { results: { cards: Array<{ title: string; url: string }> } };
  assert.deepEqual(results.cards.map((card) => [card.title, card.url]), [['Find things', '/shop/find']]);
  // The same page asked for through another site's endpoint isn't there.
  assert.equal((await handler(defaultId, '').GET(new Request(url))).status, 404);
});

function network(overrides: Partial<CeraNetworkOptions> = {}) {
  const unused = () => {
    throw new Error('no client in this test');
  };
  return createCera({
    sites: [defineSite({ key: 'default', contentTypes }), defineSite({ key: 'shop', contentTypes: [landingPage] })],
    siteList: async () => all,
    auth: () => ({
      requireStaff: async () => {
        throw new Error('not signed in');
      },
      userClient: async () => ({ auth: { signOut: async () => undefined } }) as unknown as SupabaseClient,
    }),
    publicClient: unused,
    serviceClient: unused,
    Client: () => null,
    secrets: { preview: () => undefined, cron: () => 'cron secret', forms: () => 'forms secret' },
    ...overrides,
  });
}

test('createCera with several sites: each by its key, with its own content types and endpoints', async () => {
  const cera = network();
  assert.deepEqual(cera.siteKeys, ['default', 'shop']);
  assert.deepEqual(cera.site('shop').views.routedTypes.map((type) => type.name), ['landing_page']);
  assert.ok(cera.site('default').views.routedTypes.length > 1);
  assert.throws(() => cera.site('nope'), /no site "nope". Defined: default, shop/);
  // What isn't asked of a site is the default site's.
  assert.equal(cera.SitePage, cera.site('default').SitePage);
  assert.notEqual(cera.SitePage, cera.site('shop').SitePage);

  // Outside a request there's no host to go by: the prefix it has on the default site's address.
  assert.equal(await cera.site('shop').href('/hats'), '/shop/hats');
  assert.equal(await cera.site('shop').href(), '/shop');
  assert.equal(await cera.href('/about'), '/about');
  // A layout's params say where it is, with no host to read: on the site's own domain, or under a prefix.
  assert.equal(await cera.site('shop').href('/hats', Promise.resolve({ base: '_' })), '/hats');
  assert.equal(await cera.site('shop').href('/', { base: 'shop' }), '/shop');
  assert.equal(await cera.site('shop').href('/hats', Promise.resolve({ base: 'shop' })), '/shop/hats');
  const notFound = (error: unknown) => /^NEXT_HTTP_ERROR_FALLBACK;404$/.test((error as { digest?: string }).digest ?? '');
  await assert.rejects(cera.site('shop').href('/', { base: '../x' }), notFound);

  const at = (path: string[]) => ({ params: Promise.resolve({ path }) });
  const get = (path: string[]) => cera.routes.GET(new Request(`https://example.com/api/cera/${path.join('/')}`), at(path));
  // Each site has its own endpoints; they answer (here: a search with nothing asked).
  assert.equal((await get(['sites', 'shop', 'search'])).status, 400);
  assert.equal((await get(['search'])).status, 400);
  assert.equal((await get(['sites', 'nope', 'search'])).status, 404);
  assert.equal((await get(['sites', 'shop'])).status, 404);
  assert.equal((await get(['sites'])).status, 404);
  assert.equal((await cera.routes.POST(new Request('https://example.com/api/cera/sites/shop/search', { method: 'POST' }), at(['sites', 'shop', 'search']))).status, 405);
});

test('a site’s pages know where they are from the route’s params', async () => {
  const cera = network();
  const shop = cera.site('shop');
  const notFound = (error: unknown) => /^NEXT_HTTP_ERROR_FALLBACK;404$/.test((error as { digest?: string }).digest ?? '');
  // Nothing is routed at three segments, so nothing is read: the base was taken off first.
  assert.deepEqual(await shop.siteMetadata({ params: Promise.resolve({ base: '_', path: ['a', 'b', 'c'] }) }), {});
  assert.deepEqual(await shop.siteMetadata({ params: Promise.resolve({ base: 'shop', path: ['a', 'b', 'c'] }) }), {});
  // A route file from before [base]: the proxy's segment comes first in the path.
  assert.deepEqual(await shop.siteMetadata({ params: Promise.resolve({ path: ['_', 'a', 'b', 'c'] }) }), {});
  // Only an address the proxy could have made.
  await assert.rejects(shop.siteMetadata({ params: Promise.resolve({ base: 'Shop', path: [] }) }), notFound);
  await assert.rejects(shop.SitePage({ params: Promise.resolve({ path: [] }) }), notFound);
  // The default site's pages are at the root on every host, and the whole path is the address.
  assert.deepEqual(await cera.siteMetadata({ params: Promise.resolve({ path: ['_', 'b', 'c'] }) }), {});
  assert.deepEqual(await cera.staticParams(), []);
});

test('a site whose row isn’t in the site list yet is not found, not an error', async () => {
  // In code, and the proxy may already know it, but this server's list is up to a minute behind.
  const cera = network({ sites: [defineSite({ key: 'default', contentTypes }), defineSite({ key: 'shop', contentTypes: [landingPage, menuType] })], siteList: async () => [main] });
  const notFound = (error: unknown) => /^NEXT_HTTP_ERROR_FALLBACK;404$/.test((error as { digest?: string }).digest ?? '');
  const shop = cera.site('shop');
  await assert.rejects(shop.SitePage({ params: Promise.resolve({ path: [] }) }), notFound);
  await assert.rejects(shop.siteMetadata({ params: Promise.resolve({ path: ['hats'] }) }), notFound);
  await assert.rejects(shop.loadMenu('main'), notFound);
  await assert.rejects(shop.href('/'), notFound);
  // The sites that are listed carry on.
  assert.equal(await cera.href('/about'), '/about');
});

test('createCera with several sites: keys are checked', () => {
  assert.throws(() => defineSite({ key: 'My Shop', contentTypes }), /can't be a site's key/);
  assert.throws(() => network({ sites: [] }), /`sites` is empty/);
  assert.throws(() => network({ sites: [defineSite({ key: 'shop', contentTypes }), defineSite({ key: 'shop', contentTypes })] }), /two sites have the key "shop"/);
});
