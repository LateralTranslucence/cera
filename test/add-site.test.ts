// Adding a site to an install (examples/next-site/lib/add-site.ts): its folder, and the changes to cera/server.tsx and cera/public.tsx.
// And the public/ folder built from every site's static files (examples/next-site/lib/site-files.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { camel, devPort, handleName, keyProblem, layoutProblem, nameFromKey, parseAddSite, publicFile, siteFiles, SITES_COMMENT, wirePublic, wireSite } from '../examples/next-site/lib/add-site.ts';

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

test('the example’s second site is what add-site writes: one folder, and the route files Next needs', () => {
  const files = siteFiles('handbook', 'Handbook');
  assert.deepEqual(Object.keys(files), [
    'sites/handbook/site.tsx',
    'sites/handbook/content-types.ts',
    'sites/handbook/admin-client.tsx',
    'sites/handbook/layout.tsx',
    'sites/handbook/page.tsx',
    'sites/handbook/styles/site.css',
    'sites/handbook/public/handbook/.gitkeep',
    'app/sites/handbook/[base]/layout.tsx',
    'app/sites/handbook/[base]/[[...path]]/page.tsx',
  ]);
  for (const [path, text] of Object.entries(files)) assert.equal(read(example, path), text, path);
  // Its own names in code, whatever the key.
  const shop = siteFiles('my-shop');
  assert.match(shop['sites/my-shop/site.tsx']!, /export const myShopSite = defineSite\(\{ key: 'my-shop', contentTypes: myShopTypes \}\);/);
  assert.match(shop['sites/my-shop/site.tsx']!, /export const myShop = publicSite\(myShopSite\);/);
  assert.match(shop['sites/my-shop/admin-client.tsx']!, /export function MyShopAdminClient/);
  assert.match(shop['sites/my-shop/layout.tsx']!, /import \{ myShop \} from '\.\/site\.tsx';/);
  assert.match(shop['sites/my-shop/page.tsx']!, /import \{ myShop \} from '\.\/site\.tsx';/);
  // Its public side never brings the admin: nothing but cera/server.tsx imports the admin's browser side.
  for (const [path, text] of Object.entries(shop)) {
    assert.doesNotMatch(text, /from '[^']*(\/cera\/server|admin-client)\.tsx'/, path);
  }
  // A handle doesn't take a name the site's files already use.
  assert.deepEqual([handleName('shop'), handleName('cera'), handleName('public-site'), handleName('menu'), handleName('metadata')], ['shop', 'cera', 'thisSite', 'thisSite', 'thisSite']);
  assert.match(siteFiles('menu')['sites/menu/layout.tsx']!, /thisSite\.loadMenu\('main', params\)/);
  assert.match(shop['sites/my-shop/layout.tsx']!, /title: \{ default: "My shop"/);
  // What's in app/ only hands the route over, under [base] so the layout knows what links start with.
  assert.equal(shop['app/sites/my-shop/[base]/layout.tsx']!.split('\n')[2], "export { default, metadata } from '@/sites/my-shop/layout.tsx';");
  assert.equal(shop['app/sites/my-shop/[base]/[[...path]]/page.tsx']!.split('\n')[1], "export { default, generateMetadata, generateStaticParams } from '@/sites/my-shop/page.tsx';");
  assert.match(shop['sites/my-shop/layout.tsx']!, /myShop\.loadMenu\('main', params\), myShop\.href\('\/', params\)/);
  // Published pages are kept: nothing makes them render per request.
  for (const [path, text] of Object.entries(shop)) assert.doesNotMatch(text, /force-dynamic|headers\(\)/, path);
});

test('an install with one site becomes one with several, its own site first', () => {
  // What create-cera gives a new site.
  const single = read(repo, 'packages', 'create-cera', 'overrides', 'cera', 'server.tsx');
  const wired = wireSite(single, 'shop');
  assert.equal(wired.ok, true, JSON.stringify(wired));
  if (!wired.ok) return;
  assert.match(wired.source, /import \{ defaultSite \} from '@\/sites\/default\/site\.tsx';\nimport \{ shopSite \} from '@\/sites\/shop\/site\.tsx';\nimport \{ ShopAdminClient \} from '@\/sites\/shop\/admin-client\.tsx';\n/);
  assert.ok(wired.source.includes(['export const cera = createCera({', `  ${SITES_COMMENT}`, '  sites: [', '    defaultSite,', '    { ...shopSite, Client: ShopAdminClient },', '  ],', '  // The admin’s browser side'.replace('’', "'")].join('\n')), wired.source);
  assert.doesNotMatch(wired.source, /defaultSite\.(contentTypes|views)/);
  assert.doesNotMatch(wired.source, /One site so far/);

  // One more, after the others.
  const again = wireSite(wired.source, 'blog');
  assert.equal(again.ok, true);
  if (!again.ok) return;
  assert.ok(again.source.includes('    defaultSite,\n    { ...shopSite, Client: ShopAdminClient },\n    { ...blogSite, Client: BlogAdminClient },\n  ],'), again.source);
  assert.match(again.source, /import \{ ShopAdminClient \} from '@\/sites\/shop\/admin-client\.tsx';\nimport \{ blogSite \} from '@\/sites\/blog\/site\.tsx';\nimport \{ BlogAdminClient \} from '@\/sites\/blog\/admin-client\.tsx';\n/);
  // Asked twice: nothing changes.
  assert.deepEqual(wireSite(again.source, 'blog'), { ok: true, source: again.source, already: true });
});

test('the example lists its two sites the way add-site would', () => {
  const server = read(example, 'cera', 'server.tsx');
  assert.deepEqual(wireSite(server, 'handbook'), { ok: true, source: server, already: true });
  assert.ok(server.includes(`  ${SITES_COMMENT}\n  sites: [\n    defaultSite,\n    { ...handbookSite, Client: HandbookAdminClient },\n  ],`));
  const more = wireSite(server, 'shop');
  assert.ok(more.ok && more.source.includes('    { ...handbookSite, Client: HandbookAdminClient },\n    { ...shopSite, Client: ShopAdminClient },\n  ],'));
});

test('each site’s public side is made the way cera/server.tsx’s Cera is: from a list of sites once there are several', () => {
  // What create-cera gives a new site: one site, made without `sites`, as its cera/server.tsx is.
  const single = read(repo, 'packages', 'create-cera', 'overrides', 'cera', 'public.tsx');
  assert.match(single, /return createSite\(\{ contentTypes: site\.contentTypes, views: site\.views \}\);/);
  // add-site makes it the example's, which lists its sites.
  const several = read(example, 'cera', 'public.tsx');
  assert.deepEqual(wirePublic(single), { ok: true, source: several });
  assert.equal(publicFile(), several);
  assert.deepEqual(wirePublic(several), { ok: true, source: several, already: true });
  // One moved by hand, with the line but not the template's comment, is switched too.
  const byHand = single.replace(/^ *\/\/ One site:.*\n/m, '');
  assert.notEqual(byHand, single);
  assert.deepEqual(wirePublic(byHand), { ok: true, source: several });
  // An install from before it gets one; one Cera didn't write is left alone, with the change to make.
  assert.deepEqual(wirePublic(null), { ok: true, source: several });
  const own = wirePublic("export const publicSite = (site) => makeIt(site);\n");
  assert.equal(own.ok, false);
  assert.match(!own.ok ? own.instructions : '', /return createSite\(site\);/);
});

test('add-site moves a cera/public.tsx from before createSite to it: no `Client`, and none of the admin', () => {
  const several = read(example, 'cera', 'public.tsx');
  // What Cera 0.8 wrote: a createCera given a Client it never drew, for one site and for several.
  for (const name of ['one', 'several']) {
    const before = read(repo, 'test', 'support', 'public-before-site', `${name}.tsx.txt`);
    assert.match(before, /Client: NoAdmin/);
    assert.deepEqual(wirePublic(before), { ok: true, source: several }, name);
    // Moved by hand, with the line but not the template's comment.
    const byHand = before.replace(/^ *\/\/ (One|Several) site.*\n/m, '');
    assert.notEqual(byHand, before);
    assert.deepEqual(wirePublic(byHand), { ok: true, source: several }, `${name}, by hand`);
  }
  // Changed beyond Cera's (its own options to createCera, say): left alone, with what to write.
  const own = read(repo, 'test', 'support', 'public-before-site', 'one.tsx.txt').replace('Client: NoAdmin })', "Client: NoAdmin, apiPath: '/api/x' })");
  const left = wirePublic(own);
  assert.equal(left.ok, false);
  assert.match(!left.ok ? left.instructions : '', /cera\/next\/site/);
  // What it writes brings none of the admin, and needs no Client.
  assert.doesNotMatch(several, /createCera\(|NoAdmin|Client:|from '@lateraltranslucence\/cera\/next'/);
});

test('no site’s layout, page or views import cera/server.tsx: it would send every site’s admin to their visitors', () => {
  const tracked = spawnSync('git', ['ls-files', 'sites', 'app/(site)', 'app/sites'], { cwd: example, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.ok(tracked.length > 0);
  for (const path of tracked.filter((file) => /\.tsx?$/.test(file) && !file.endsWith('admin-client.tsx'))) {
    const text = read(example, path);
    assert.doesNotMatch(text, /@\/cera\/server\.tsx|\/admin-client\.tsx'/, path);
  }
  for (const path of ['cera/public.tsx', 'sites/default/site.tsx']) {
    assert.doesNotMatch(read(repo, 'packages', 'create-cera', 'overrides', path), /@\/cera\/server\.tsx|admin-client\.tsx'/, path);
  }
});

test('a site’s files take Cera’s parts from cera/next/site, not cera/next: it has createCera, and with it the admin’s screens', () => {
  // Next counts what a module re-exports, used or not, so NavMenu from cera/next brings the admin's sidebar and lists to every page.
  const barrel = /from '@lateraltranslucence\/cera\/next'/;
  const tracked = spawnSync('git', ['ls-files', 'sites', 'app/(site)', 'app/sites', 'cera/public.tsx'], { cwd: example, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  for (const path of tracked.filter((file) => /\.tsx?$/.test(file) && !file.endsWith('admin-client.tsx'))) {
    assert.doesNotMatch(read(example, path), barrel, path);
  }
  for (const path of ['cera/public.tsx', 'sites/default/site.tsx']) {
    assert.doesNotMatch(read(repo, 'packages', 'create-cera', 'overrides', path), barrel, path);
  }
  for (const [path, text] of Object.entries(siteFiles('shop'))) {
    if (!path.endsWith('admin-client.tsx')) assert.doesNotMatch(text, barrel, path);
  }
});

test('a server.tsx Cera didn’t write is left alone, with the change to make', () => {
  const own = "import { createCera } from '@lateraltranslucence/cera/next';\nexport const cera = createCera(options());\n";
  const wired = wireSite(own, 'shop');
  assert.equal(wired.ok, false);
  if (wired.ok) return;
  assert.match(wired.instructions, /import \{ shopSite \} from '@\/sites\/shop\/site\.tsx';/);
  assert.match(wired.instructions, /import \{ ShopAdminClient \} from '@\/sites\/shop\/admin-client\.tsx';/);
  assert.match(wired.instructions, / {4}defaultSite,\n {4}\{ \.\.\.shopSite, Client: ShopAdminClient \},/);
  // So is one from before sites had folders (contentTypes and views named in the file itself).
  const earlier = "import { createCera } from '@lateraltranslucence/cera/next';\nimport { contentTypes } from './index.ts';\n\nexport const cera = createCera({\n  contentTypes,\n  views: {},\n});\n";
  assert.equal(wireSite(earlier, 'shop').ok, false);
  // But a site that install already defines the earlier way is not added twice.
  const defined = "sites: [\n  defineSite({ key: 'shop', contentTypes: shopTypes }),\n],";
  assert.deepEqual(wireSite(defined, 'shop'), { ok: true, source: defined, already: true });
});

test('an install from before sites had folders is told so, and nothing is written', () => {
  const template = (path: string) => existsSync(join(example, path));
  assert.equal(layoutProblem(template), null);
  const earlier = new Set(['cera/index.ts', 'cera/server.tsx', 'cera/sites/handbook/index.ts', 'lib/add-site.ts']);
  const problem = layoutProblem((path) => earlier.has(path));
  assert.match(problem!, /Nothing was changed/);
  assert.match(problem!, /#moving-an-install-to-one-folder-per-site/);
});

test('static files: each site’s public folder, laid over one another into public/', () => {
  const root = mkdtempSync(join(tmpdir(), 'cera-site-files-'));
  const write = (path: string, text = path) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const run = () => spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '-e', `import(${JSON.stringify(join(example, 'lib', 'site-files.ts'))}).then((files) => files.buildPublic())`], { cwd: root, encoding: 'utf8' });
  try {
    // No site has static files of its own: a public/ someone keeps by hand is left alone.
    write('public/kept.txt');
    write('sites/default/site.tsx');
    assert.equal(run().status, 0);
    assert.equal(readFileSync(join(root, 'public', 'kept.txt'), 'utf8'), 'public/kept.txt');

    write('sites/default/public/favicon.svg', 'main');
    write('sites/shop/public/shop/logo.svg', 'shop');
    write('sites/shop/public/shop/.gitkeep', '');
    const built = run();
    assert.equal(built.status, 0, built.stderr);
    assert.equal(readFileSync(join(root, 'public', 'favicon.svg'), 'utf8'), 'main');
    assert.equal(readFileSync(join(root, 'public', 'shop', 'logo.svg'), 'utf8'), 'shop');
    // Rebuilt from the sites' folders: what was only in public/ is gone, and dotfiles aren't served.
    assert.equal(existsSync(join(root, 'public', 'kept.txt')), false);
    assert.equal(existsSync(join(root, 'public', 'shop', '.gitkeep')), false);

    // Two sites with a file at one address stop the build.
    write('sites/blog/public/favicon.svg', 'blog');
    const clash = run();
    assert.notEqual(clash.status, 0);
    assert.match(clash.stderr, /Two sites have a static file at \/favicon\.svg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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
