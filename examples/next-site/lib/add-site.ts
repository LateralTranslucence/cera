/**
 * Adding another site to this install (`npm run add-site -- shop`): the
 * files a site needs, and the change to cera/server.tsx that lists it.
 *
 * A site is one folder, sites/<key>/, like a theme: its content types, the
 * admin's browser side, its layout, page, styles and static files, and a
 * site.tsx that defines it for Cera and makes its public side (from
 * cera/public.tsx), which its layout and page import. They never import
 * cera/server.tsx: it lists every site's admin, and Next would send all of
 * it to the site's visitors. Next only serves routes from app/, so
 * app/sites/<key>/[base]/ gets one-line files that hand the routes to that
 * folder. `[base]` is what the site's links start with where it was asked
 * for, which the proxy puts in the address; with it the pages needn't read
 * the request, so published ones are kept and served from the cache.
 * Everything here is text in, text out, so the script (scripts/add-site.ts)
 * only reads, writes and adds the database row.
 */

const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Keys that are addresses of the admin's own (createCera refuses them too). */
const TAKEN = new Set(['login', 'network']);

/** Why this can't be a site's key, or null when it can. */
export function keyProblem(key: string): string | null {
  if (!KEY.test(key)) return `"${key}" can't be a site's key. Use lowercase letters, digits and hyphens, like shop or my-shop.`;
  if (TAKEN.has(key)) return `"${key}" is one of the admin's own addresses. Pick another key.`;
  if (key === 'default') return 'The default site is the one this install started with. Pick another key.';
  return null;
}

/** my-shop → myShop, for names in code. A key that starts with a digit gets `site` in front. */
export function camel(key: string): string {
  const name = key.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
  return /^[0-9]/.test(name) ? `site${name}` : name;
}

const pascal = (key: string) => camel(key).replace(/^./, (letter) => letter.toUpperCase());

/** my-shop → My shop, the name a site starts with. */
export function nameFromKey(key: string): string {
  return key.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
}

/** The new site's files, by path from the project's root. */
export function siteFiles(key: string, name = nameFromKey(key)): Record<string, string> {
  const types = `${camel(key)}Types`;
  const Client = `${pascal(key)}AdminClient`;
  const site = handleName(key);
  return {
    [`sites/${key}/site.tsx`]: `import 'server-only';
/**
 * The ${name} site. This is what Cera is told about it (cera/server.tsx
 * lists the sites, and adds its admin's browser side, admin-client.tsx):
 * its content types and the view each routed type is drawn with (\`views\`;
 * Cera's own page types have theirs). Everything the site is made of is in
 * this folder.
 */
import { defineSite } from '@lateraltranslucence/cera/next/site';
import { publicSite } from '@/cera/public.tsx';
import { ${types} } from './content-types.ts';

export const ${siteName(key)} = defineSite({ key: '${key}', contentTypes: ${types} });

/**
 * The site's pages, menus, links and preview banner, for its layout, page
 * and views (cera/public.tsx): not cera/server.tsx, which would send every
 * site's admin to its visitors. A view that uses it should do so when a
 * page is drawn, not when it loads: this file imports the views.
 */
export const ${site} = publicSite(${siteName(key)});
`,
    [`sites/${key}/content-types.ts`]: `/**
 * The ${name} site's content types, in its admin sidebar's order. They are
 * this site's own: change them without touching the other sites'. One with
 * a \`route\` also needs a view (\`views\` in site.tsx).
 */
import { extendContentType } from '@lateraltranslucence/cera';
import { menuType } from '@lateraltranslucence/cera/menus';
import { landingPage as ceraLandingPage, simplePage } from '@lateraltranslucence/cera/pages';
import { cta } from '@lateraltranslucence/cera/panels/cta';
import { text } from '@lateraltranslucence/cera/panels/text';
import { textMedia } from '@lateraltranslucence/cera/panels/text-media';

/**
 * Landing pages with the panels this site offers. Each one's client code
 * goes to every page of the site, so list only those it uses. Cera's others
 * are each at @lateraltranslucence/cera/panels/<name>: accordion, blocks,
 * decision-tree, featured-media, featured-post, form, gallery, posts,
 * quotes, search, stats, tabs. The site's own go here too.
 */
export const landingPage = extendContentType(ceraLandingPage, { panels: [text, textMedia, cta] });

export const ${types} = [landingPage, simplePage, menuType] as const;
`,
    [`sites/${key}/admin-client.tsx`]: `'use client';
/**
 * The ${name} site's admin in the browser: the package's AdminClient with
 * this site's content types (they hold functions, so the browser imports
 * them itself). The server action is the install's one.
 */
import { AdminClient, type AdminScreenProps } from '@lateraltranslucence/cera/admin';
import { ceraAction } from '@/cera/actions.ts';
import { backgroundColors } from '@/cera/colors.ts';
import { ${types} } from './content-types.ts';

export function ${Client}(props: AdminScreenProps) {
  return <AdminClient {...props} contentTypes={${types}} colors={backgroundColors} action={ceraAction} />;
}
`,
    [`sites/${key}/layout.tsx`]: `import type { ReactNode } from 'react';
import { NavMenu, type SiteParams } from '@lateraltranslucence/cera/next/site';
import { ${site} } from './site.tsx';
// Cera's structural styles, then this site's own look. Import the site's
// stylesheets here and nowhere else: one imported by a component would also
// load in the admin, which imports every site's views (cera/server.tsx).
import '@lateraltranslucence/cera/site.css';
import './styles/site.css';

export const metadata = { title: { default: ${JSON.stringify(name)}, template: ${JSON.stringify(`%s · ${name}`)} } };

/**
 * The ${name} site's frame: its own header, menu (the menu with the ID
 * \`main\` in this site's admin) and styles. Requests reach it (by way of
 * app/sites/${key}/[base]/) through the proxy, by the site's domain or path
 * prefix; \`params\` says which, so \`loadMenu\` and \`href\` give links the
 * right start for either.
 */
export default async function ${pascal(key)}Layout({ children, params }: { children: ReactNode; params: SiteParams }) {
  const [menu, home] = await Promise.all([${site}.loadMenu('main', params), ${site}.href('/', params)]);
  return (
    <div className="site-${key}">
      <${site}.PreviewBanner />
      <header className="site-${key}__nav">
        <a href={home} className="site-${key}__brand">
          ${name.replace(/[{}<>]/g, '')}
        </a>
        <NavMenu links={menu} label="Main" className="site-${key}__menu" />
      </header>
      {children}
    </div>
  );
}
`,
    [`sites/${key}/page.tsx`]: `// Every page of the ${name} site, at the addresses its content types' routes
// give them, each by its type's view (site.tsx).
import { ${site} } from './site.tsx';

export default ${site}.SitePage;
export const generateMetadata = ${site}.siteMetadata;
// None ahead of time: each page is rendered on its first visit, then kept until something is published.
export const generateStaticParams = ${site}.staticParams;
`,
    [`sites/${key}/styles/site.css`]: `/*
 * The ${name} site's own look, over Cera's structural styles. Everything is
 * under .site-${key}, so it can't leak into another site.
 */
body { margin: 0; }
.site-${key} { min-height: 100vh; background: #f6f7f9; color: #14181f; font: 17px/1.6 system-ui, sans-serif; }
.site-${key} a { color: #1f5fbf; }
.site-${key} h1, .site-${key} h2, .site-${key} h3 { line-height: 1.2; }
.site-${key} .rich-text > * + *, .site-${key} .panel__copy > * + * { margin-top: 1em; }
.site-${key} .draft-banner { background: #1f5fbf; color: #fff; padding: 8px 16px; font-size: 14px; text-align: center; }
.site-${key} .draft-banner a { color: inherit; font-weight: 600; }
.site-${key}__nav { display: flex; gap: 20px; align-items: center; max-width: 1080px; margin: 0 auto; padding: 16px; }
.site-${key}__brand { margin-right: auto; font-weight: 700; color: inherit; text-decoration: none; }
.site-${key}__menu .cera-menu__list { display: flex; flex-wrap: wrap; gap: 4px 20px; align-items: center; }
.site-${key}__menu .cera-menu__link { padding: 6px 4px; color: inherit; text-decoration: none; }
.site-${key} .hero, .site-${key} .panel { max-width: 1080px; margin: 0 auto; padding: 48px 16px; }
`,
    [`sites/${key}/public/${key}/.gitkeep`]: '',
    [`app/sites/${key}/[base]/layout.tsx`]: `// The ${name} site's frame is in its own folder (sites/${key}/). Next only serves routes from app/, so this hands it over.
// [base] is what the site's links start with where it was asked for (the proxy fills it in).
export { default, metadata } from '@/sites/${key}/layout.tsx';
`,
    [`app/sites/${key}/[base]/[[...path]]/page.tsx`]: `// Every page of the ${name} site: the code is in sites/${key}/page.tsx.
export { default, generateMetadata, generateStaticParams } from '@/sites/${key}/page.tsx';
`,
  };
}

/** shop → shopSite, the name its site.tsx gives its definition. */
const siteName = (key: string) => `${camel(key)}Site`;

/** Names a site's handle can't take: what its site.tsx imports, and what its layout already calls something. */
const NOT_A_HANDLE = new Set(['defineSite', 'publicSite', 'metadata', 'children', 'params', 'menu', 'home']);

/** shop → shop, the name its site.tsx gives its public side (what its layout and page import). */
export function handleName(key: string): string {
  const name = camel(key);
  return NOT_A_HANDLE.has(name) ? 'thisSite' : name;
}

/** The lines that list the site in cera/server.tsx: its imports, and its entry in \`sites\`, with its admin's browser side. */
export function siteDefinition(key: string): { imports: string[]; define: string } {
  const Client = `${pascal(key)}AdminClient`;
  return {
    imports: [`import { ${siteName(key)} } from '@/sites/${key}/site.tsx';`, `import { ${Client} } from '@/sites/${key}/admin-client.tsx';`],
    define: `{ ...${siteName(key)}, Client: ${Client} },`,
  };
}

export type Wired = { ok: true; source: string; already?: boolean } | { ok: false; instructions: string };

/**
 * cera/server.tsx with the site listed: its import, and its entry last in
 * `sites`. An install with one site (`createCera({ contentTypes:
 * defaultSite.contentTypes, views: defaultSite.views, … })`) becomes one
 * with several, its own site first. A file too different from the one Cera
 * wrote is left alone, with the change to make by hand.
 */
export function wireSite(source: string, key: string): Wired {
  const { imports, define } = siteDefinition(key);
  if (new RegExp(`\\b${siteName(key)}\\b`).test(source) || new RegExp(`key:\\s*['"]${key}['"]`).test(source)) return { ok: true, source, already: true };
  const byHand: Wired = {
    ok: false,
    instructions: [
      'cera/server.tsx doesn’t look the way Cera wrote it, so it wasn’t changed. Add these imports:',
      ...imports.map((line) => `  ${line}`),
      'and list the site in createCera’s `sites`. With one site so far, `contentTypes` and `views` give way to the list, the first site first (its site.tsx defines it, with defineSite and the key `default`):',
      '  sites: [',
      '    defaultSite,',
      `    ${define}`,
      '  ],',
    ].join('\n'),
  };

  let next = source;
  const list = /(\bsites:\s*\[[\s\S]*?\n)([ \t]*)\],/.exec(next);
  if (list) {
    // Several sites already: one more, last in the list.
    next = next.replace(list[0], `${list[1]}${list[2]}  ${define}\n${list[2]}],`);
  } else {
    // One site: what was handed over piece by piece becomes the first entry in the list.
    const single = /createCera\(\{\n((?:[ \t]*\/\/[^\n]*\n)*)([ \t]*)contentTypes:\s*(\w+)\.contentTypes,\n[ \t]*views:\s*\3\.views,\n(?:[ \t]*settings:\s*\3\.settings,\n)?/.exec(next);
    if (!single) return byHand;
    const [whole, , indent = '', first = 'defaultSite'] = single;
    next = next.replace(whole, `createCera({\n${indent}${SITES_COMMENT}\n${indent}sites: [\n${indent}  ${first},\n${indent}  ${define}\n${indent}],\n`);
  }
  // The site's import, after the file's last import.
  const lastImport = [...next.matchAll(/^import [^\n]*;\n/gm)].pop();
  if (!lastImport) return byHand;
  const at = lastImport.index + lastImport[0].length;
  next = `${next.slice(0, at)}${imports.join('\n')}\n${next.slice(at)}`;
  return { ok: true, source: next };
}

/** How cera/public.tsx makes a site's public side in an install with several sites, and with one. */
const SEVERAL_LINE = 'return createSite(site);';
const PUBLIC_SEVERAL = `  // Several sites: by the site's key, as cera/server.tsx's Cera lists them, so its pages are cached (and dropped on publishing) under it.\n  ${SEVERAL_LINE}`;
// The comment above it is the template's; an install moved by hand (the README's upgrade notes) may have only the line.
const PUBLIC_ONE = /^(?:[ \t]*\/\/ One site:[^\n]*\n)?[ \t]*return createSite\(\{ contentTypes: site\.contentTypes, views: site\.views \}\);$/m;

/**
 * cera/public.tsx as Cera wrote it before createSite (Cera 0.8 and earlier):
 * each site's public side was a createCera given a `Client` it never drew,
 * which brought the admin's screens to every page. Its parts, so add-site
 * can move it to createSite.
 */
const BEFORE = {
  import: "import { createCera, type Cera, type CeraSite } from '@lateraltranslucence/cera/next';",
  noAdmin: /^(?:\/\/ The admin's screens are cera\/server\.tsx's; this Cera draws none\.\n)?const NoAdmin = \(\) => null;\n\n/m,
  signature: /^(?:\/\*\*[^\n]*\*\/\n)?export function publicSite\(site: CeraSite\): Cera \{$/m,
  one: /^(?:[ \t]*\/\/ One site:[^\n]*\n)?[ \t]*return createCera\(\{ contentTypes: site\.contentTypes, views: site\.views, Client: NoAdmin \}\);$/m,
  several: /^(?:[ \t]*\/\/ Several sites:[^\n]*\n)?[ \t]*return createCera\(\{ sites: \[site\], Client: NoAdmin \}\)\.site\(site\.key\);$/m,
  // Its header, which says the `Client` it's given is never drawn.
  header: /^\/\*\*\n \* A site's public side:[\s\S]*?the `Client` this one is given is never drawn\.[\s\S]*?\*\/\n/m,
};

const PUBLIC_HEADER = `/**
 * A site's public side: its pages, menus, links and preview banner, with no
 * admin. Each site's site.tsx makes its own with publicSite, and its layout,
 * page and views import that, never cera/server.tsx.
 *
 * Why: Next sends the browser every client component a route's server
 * modules import, drawn or not. cera/server.tsx hands createCera each site's
 * admin (admin-client.tsx, which brings the page editor: over half a
 * megabyte), and createCera brings the admin's screens, so a page that
 * imported it would send its visitors the admin, and with several sites
 * every site's admin and views. A dynamic import() doesn't help: Next
 * counts those too. createSite (cera/next/site) imports none of the admin,
 * and a site's files take the rest of what they use from Cera there too
 * (defineSite, NavMenu, Panels), not from cera/next, which has createCera.
 *
 * It reads the same rows, under the same cache keys and tags, as
 * cera/server.tsx's Cera, so publishing in the admin drops the pages kept
 * here. Signing in, the admin's screens and actions, and Cera's route
 * handlers stay with cera/server.tsx. If cera/server.tsx gives createCera
 * options that change what a page shows or where it posts (\`publicClient\`,
 * \`apiPath\`), give them here too, in createSite's second argument.
 */
`;
const PUBLIC_IMPORT = "import { createSite, type PublicSite, type SiteDefinition } from '@lateraltranslucence/cera/next/site';";
const PUBLIC_SIGNATURE = `/** The site's SitePage, siteMetadata, staticParams, loadMenu, href, PreviewBanner and the rest: what \`cera.site(key)\` gives in cera/server.tsx, without the admin. */
export function publicSite(site: SiteDefinition): PublicSite {`;

/**
 * cera/public.tsx, for an install with several sites: what each site's
 * site.tsx makes its public side with. add-site writes it into an install
 * from before it existed.
 */
export function publicFile(): string {
  return `import 'server-only';
${PUBLIC_HEADER}${PUBLIC_IMPORT}

${PUBLIC_SIGNATURE}
${PUBLIC_SEVERAL}
}
`;
}

/**
 * cera/public.tsx for several sites. With one, a site's public side is made
 * as cera/server.tsx's Cera is then, without the site's key; once wireSite
 * lists the sites there, it has to be made with it. The two keep their
 * pages under different cache keys, so one made the other way would never
 * see what the admin publishes. One from before createSite (a createCera
 * given a `Client` it never draws) moves to createSite on the way. Null
 * source: the file isn't there.
 */
export function wirePublic(source: string | null): Wired {
  if (source === null) return { ok: true, source: publicFile() };
  if (source.includes(SEVERAL_LINE)) return { ok: true, source, already: true };
  if (PUBLIC_ONE.test(source)) return { ok: true, source: source.replace(PUBLIC_ONE, PUBLIC_SEVERAL) };
  const byHand: Wired = {
    ok: false,
    instructions: [
      'cera/public.tsx doesn’t look the way Cera wrote it, so it wasn’t changed. With several sites, each site’s public side has to be made',
      'with its key, as cera/server.tsx’s Cera now lists the sites, or it won’t see what the admin publishes:',
      `  ${PUBLIC_IMPORT}`,
      `  ${SEVERAL_LINE}`,
    ].join('\n'),
  };
  // From before createSite: each part as Cera wrote it, or it's left alone.
  const line = BEFORE.one.test(source) ? BEFORE.one : BEFORE.several.test(source) ? BEFORE.several : null;
  if (!line || !source.includes(BEFORE.import) || !BEFORE.noAdmin.test(source) || !BEFORE.signature.test(source)) return byHand;
  const next = source
    .replace(BEFORE.header, PUBLIC_HEADER)
    .replace(BEFORE.import, PUBLIC_IMPORT)
    .replace(BEFORE.noAdmin, '')
    .replace(BEFORE.signature, PUBLIC_SIGNATURE)
    .replace(line, PUBLIC_SEVERAL);
  return { ok: true, source: next };
}

/** The line above `sites` in cera/server.tsx. */
export const SITES_COMMENT = '// Each site is a folder in sites/, like a theme: its content types, views, components, styles and static files. Its site.tsx says what it is.';

/**
 * Why this script can't add a site here, or null when it can. An install
 * made before sites had folders keeps them in cera/sites/<key>/ and
 * app/sites/<key>/, with the palette in cera/index.ts; the files written
 * here wouldn't fit it. `has` says whether a path (from the project's
 * root) exists.
 */
export function layoutProblem(has: (path: string) => boolean): string | null {
  if (has('cera/colors.ts') && has('lib/site-files.ts')) return null;
  return [
    'This install keeps its sites the earlier way (cera/index.ts, cera/sites/<key>/ and app/sites/<key>/), and this',
    'add-site writes one folder per site (sites/<key>/). Nothing was changed.',
    '',
    'Either add the site with the add-site this install came with (its sites keep working as they are), or move the',
    'install first: "Moving an install to one folder per site" in Cera’s README,',
    'https://github.com/LateralTranslucence/cera#moving-an-install-to-one-folder-per-site',
  ].join('\n');
}

/** What the script was asked: the key, and the site's name and addresses. */
export interface AddSiteRequest {
  key: string;
  name: string;
  /** Null: reached by its domains only. */
  pathPrefix: string | null;
  domains: string[];
}

/** `shop --name "The Shop" --prefix store --domain shop.example.com --no-prefix` as a request, or what's wrong with it. */
export function parseAddSite(args: readonly string[]): AddSiteRequest | { error: string } {
  let key: string | undefined;
  let name: string | undefined;
  let pathPrefix: string | null | undefined;
  const domains: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    const value = () => args[++index];
    if (arg === '--name') name = value();
    else if (arg === '--prefix') pathPrefix = (value() ?? '').replace(/^\/+|\/+$/g, '').toLowerCase();
    else if (arg === '--no-prefix') pathPrefix = null;
    else if (arg === '--domain') domains.push((value() ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, ''));
    else if (arg.startsWith('--')) return { error: `Unknown option ${arg}.` };
    else if (key === undefined) key = arg;
    else return { error: `One site at a time: "${key}" and "${arg}" were both given.` };
  }
  if (!key) return { error: 'Name the site: npm run add-site -- shop' };
  const problem = keyProblem(key);
  if (problem) return { error: problem };
  if (pathPrefix === undefined) pathPrefix = key;
  if (pathPrefix !== null && (!KEY.test(pathPrefix) || ['admin', 'api', 'sites'].includes(pathPrefix))) return { error: `"${pathPrefix}" can't be a path prefix. Use lowercase letters, digits and hyphens; not admin, api or sites.` };
  if (domains.some((domain) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(domain))) return { error: 'A domain is a host like shop.example.com, without a port or a path.' };
  if (pathPrefix === null && domains.length === 0) return { error: 'With --no-prefix the site needs a --domain: otherwise nothing leads to it.' };
  return { key, name: name?.trim() || nameFromKey(key), pathPrefix, domains: [...new Set(domains)] };
}

export const ADD_SITE_USAGE = `Usage: npm run add-site -- <key> [--name "The Shop"] [--prefix store | --no-prefix] [--domain shop.example.com]…

Adds a site to this install: its folder (sites/<key>/, with one-line route files in app/sites/<key>/), its entry in
cera/server.tsx, and its row in the database the env file points at. By default it is served at /<key>.
A domain also has to be added to the hosting project; \`npm run go-live\` does that for Vercel.`;

/**
 * The port the site's dev server listens on, from package.json's `dev`
 * script (`next dev --port 3101`, `-p 3101` or `PORT=3101 …`): what the
 * addresses add-site prints should say. Next's own 3000 when it names none.
 */
export function devPort(packageJson: string): number {
  let script = '';
  try {
    script = String((JSON.parse(packageJson) as { scripts?: Record<string, unknown> }).scripts?.dev ?? '');
  } catch {
    // Not JSON: Next's default.
  }
  const found = /(?:--port|-p)[ =](\d+)/.exec(script) ?? /\bPORT=(\d+)/.exec(script);
  return found ? Number(found[1]) : 3000;
}
