// Adding a site to an install (examples/next-site/lib/add-site.ts): its files, and the change to cera/server.tsx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { camel, devPort, keyProblem, nameFromKey, parseAddSite, siteFiles, wireSite } from '../examples/next-site/lib/add-site.ts';

const repo = join(import.meta.dirname, '..');
const example = join(repo, 'examples', 'next-site');
const read = (...path: string[]) => readFileSync(join(...path), 'utf8');

test('a key is lowercase words, and not one of the admin’s own addresses', () => {
  assert.equal(keyProblem('shop'), null);
  assert.equal(keyProblem('my-shop-2'), null);
  for (const key of ['My Shop', 'shop_', '-shop', '', 'login', 'network', 'default']) assert.ok(keyProblem(key), key);
  assert.deepEqual([camel('my-shop'), camel('shop'), camel('2go'), nameFromKey('my-shop')], ['myShop', 'shop', 'site2go', 'My shop']);
});

test('what was asked: the key, a name, a prefix (the key unless said otherwise) and domains', () => {
  assert.deepEqual(parseAddSite(['shop']), { key: 'shop', name: 'Shop', pathPrefix: 'shop', domains: [] });
  assert.deepEqual(parseAddSite(['my-shop', '--name', 'The Shop', '--prefix', '/Store/', '--domain', 'https://Shop.Example.com/', '--domain', 'shop.example.com']), {
    key: 'my-shop',
    name: 'The Shop',
    pathPrefix: 'store',
    domains: ['shop.example.com'],
  });
  assert.deepEqual(parseAddSite(['shop', '--no-prefix', '--domain', 'shop.example.com']), { key: 'shop', name: 'Shop', pathPrefix: null, domains: ['shop.example.com'] });
  for (const args of [[], ['shop', 'blog'], ['Shop'], ['shop', '--prefix', 'admin'], ['shop', '--domain', 'shop.example.com:8080'], ['shop', '--no-prefix'], ['shop', '--nope']]) {
    assert.ok('error' in parseAddSite(args), args.join(' '));
  }
});

test('the example’s second site is what add-site writes', () => {
  const files = siteFiles('handbook', 'Handbook');
  assert.deepEqual(Object.keys(files), [
    'cera/sites/handbook/index.ts',
    'cera/sites/handbook/admin-client.tsx',
    'app/sites/handbook/layout.tsx',
    'app/sites/handbook/[[...path]]/page.tsx',
    'app/sites/handbook/site.css',
  ]);
  for (const [path, text] of Object.entries(files)) assert.equal(read(example, path), text, path);
  // Its own names in code, whatever the key.
  const shop = siteFiles('my-shop');
  assert.match(shop['cera/sites/my-shop/admin-client.tsx']!, /export function MyShopAdminClient/);
  assert.match(shop['app/sites/my-shop/layout.tsx']!, /const myShop = cera\.site\('my-shop'\);/);
  assert.match(shop['app/sites/my-shop/layout.tsx']!, /title: \{ default: "My shop"/);
});

test('an install with one site becomes one with several, its own site as default', () => {
  // What create-cera gives a new site.
  const single = read(repo, 'packages', 'create-cera', 'overrides', 'cera', 'server.tsx');
  const wired = wireSite(single, 'shop');
  assert.equal(wired.ok, true, JSON.stringify(wired));
  if (!wired.ok) return;
  assert.match(wired.source, /import \{ createCera, defineSite \} from '@lateraltranslucence\/cera\/next';/);
  assert.match(wired.source, /import \{ contentTypes \} from '\.\/index\.ts';\nimport \{ ShopAdminClient \} from '\.\/sites\/shop\/admin-client\.tsx';\nimport \{ shopTypes \} from '\.\/sites\/shop\/index\.ts';\n/);
  assert.ok(
    wired.source.includes(
      [
        '  sites: [',
        "    // Your own types' views, by type name, e.g. { case_study: CaseStudyView }.",
        "    defineSite({ key: 'default', contentTypes, views: {} }),",
        "    defineSite({ key: 'shop', contentTypes: shopTypes, Client: ShopAdminClient }),",
        '  ],',
        '  Client: CeraAdminClient,',
      ].join('\n'),
    ),
    wired.source,
  );
  assert.ok(!/\n  contentTypes,\n/.test(wired.source));

  // One more, after the others.
  const again = wireSite(wired.source, 'blog');
  assert.equal(again.ok, true);
  if (!again.ok) return;
  assert.ok(again.source.includes("    defineSite({ key: 'shop', contentTypes: shopTypes, Client: ShopAdminClient }),\n    defineSite({ key: 'blog', contentTypes: blogTypes, Client: BlogAdminClient }),\n  ],"), again.source);
  assert.equal(again.source.match(/defineSite \}/g)?.length, 1);
  // Asked twice: nothing changes.
  assert.deepEqual(wireSite(again.source, 'blog'), { ok: true, source: again.source, already: true });
});

test('the example defines its two sites the way add-site would', () => {
  const server = read(example, 'cera', 'server.tsx');
  assert.deepEqual(wireSite(server, 'handbook'), { ok: true, source: server, already: true });
  assert.equal(wireSite(server, 'shop').ok, true);
});

test('a server.tsx Cera didn’t write is left alone, with the change to make', () => {
  const own = "import { createCera } from '@lateraltranslucence/cera/next';\nexport const cera = createCera(options());\n";
  const wired = wireSite(own, 'shop');
  assert.equal(wired.ok, false);
  if (wired.ok) return;
  assert.match(wired.instructions, /defineSite\(\{ key: 'shop', contentTypes: shopTypes, Client: ShopAdminClient \}\),/);
  assert.match(wired.instructions, /import \{ shopTypes \} from '\.\/sites\/shop\/index\.ts';/);
});

test('the addresses add-site prints use the site’s own dev port', () => {
  const withDev = (dev: string) => JSON.stringify({ scripts: { dev } });
  assert.equal(devPort(withDev('next dev --port 3101')), 3101);
  assert.equal(devPort(withDev('next dev -p 4000 --turbopack')), 4000);
  assert.equal(devPort(withDev('next dev --port=3105')), 3105);
  assert.equal(devPort(withDev('PORT=8080 next dev')), 8080);
  // Next's own default when the script names none, or there's no script to read.
  assert.equal(devPort(withDev('next dev')), 3000);
  assert.equal(devPort('{}'), 3000);
  assert.equal(devPort(''), 3000);
  // The example's, and so a new site's once create-cera has moved its port.
  assert.equal(devPort(read(example, 'package.json')), 3100);
  assert.ok(!read(example, 'scripts', 'add-site.ts').includes('3100'));
});
