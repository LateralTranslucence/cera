# Cera (sketch)

The typed core of a panel-based CMS for Next.js and Supabase.

```ts
const blocks = definePanel({
  type: 'blocks',
  label: 'Blocks',
  fields: {
    ...panelDefaults,
    blocks: field.repeater({ fields: { title: field.text(), cta: field.cta() } }),
    perRow: field.perRow(),
    style: field.select({ options: { card: 'Card', plain: 'Plain' }, default: 'card' }),
  },
  component: () => import('./Blocks.tsx'), // props are inferred from `fields`
});
```

## Working on it

```bash
npm install
npm run check        # typecheck and tests (PGlite, no Docker needed)
npm run build        # the package, into dist/ (JavaScript and type definitions)
npm run dev          # rebuilds on change and serves the example site (see examples/next-site)
```

Inside this repository, the package's own imports resolve to `src/` through the `source` export condition (tsconfig's `customConditions`, `node --conditions=source`); everyone else gets `dist/`.

## Adding a content type

Cera brings landing pages, simple pages and admin pages (`@lateraltranslucence/cera/pages`), with their views and the Team screen; `extendContentType` adds fields to one, and gives landing pages the panels the site uses (see "A site lists the core panels it uses"). A site is one folder, `sites/<key>/` (the first site's is `sites/default/`), and its own content types live in its `content-types/`, one file each. A new one needs:

1. **The definition:** `sites/default/content-types/case-study.ts`, a `defineContentType` call. It covers its fields (`boxes`) and panels, its `route` (e.g. `/case-studies/[slug]`), SEO and JSON-LD, and how the admin shows it (`editor`: its sidebar icon, group, address and names). Field labels are optional: `imageCredit: field.text()` is labeled "Image credit". Fields are optional too; `required: true` makes one that must have a value: left empty (or only spaces), the page saves as a draft with a warning at the field ("Image credit is required.") and can't be published.
2. **A view,** if it has pages of its own: `sites/default/components/CaseStudyView.tsx`, given `{ page, contentType, loadContext }`. Cera's `site.css` styles what Cera renders; the site's own stylesheet gives the look.
3. **One line each** in the site's `content-types/index.ts` (`contentTypes`) and in `views` in its `site.tsx` (`case_study: CaseStudyView`).

`createCera` (in `cera/server.tsx`, which is handed the site) builds the type's sidebar entry, list, new and edit screens from the definition, and the site's `SitePage` (from its own handle, made in its `site.tsx`), the site's catch-all route, serves its pages at their `route` (`matchRoute`) with that view.

## A new site

`packages/create-cera` makes a new Next.js site from the example (its content types, admin, routes, Supabase settings and Cera's migrations) and gets it running. From this repository:

```bash
npm run new-site -- ../my-site
```

That refreshes the template, builds the package, and packs it into the new site as `vendor/cera.tgz`, so the site has its own copy of Cera: it runs and deploys without this checkout. Then it installs the site, starts its own local Supabase stack on free ports (so it runs next to Cera's and other sites'), writes `.env.local`, seeds an admin account, pages and menus, and makes the first git commit. It ends by printing the admin address and the account. It starts Docker if needed (see below); if Docker can't run, it stops after installing and lists what's left. `--no-start`, `--no-install` and `--no-git` skip parts.

Later, to bring the site up to this checkout's Cera (the package, and any new migrations):

```bash
npm run update-site -- ../my-site
```

Once a version is released (below), anyone can make a site without this checkout, with only Node installed:

```bash
npm create cera my-site
```

The Supabase CLI comes with each site (`npx supabase`). The local database runs in Docker: `create-cera` starts Docker when it's stopped; when it's missing, it offers to install Docker Desktop with Homebrew on a Mac (on a yes), or opens the download page and carries on once Docker runs.

To put a new site online, run `npm run go-live` in it: it creates (or uses) a Supabase project, applies the migrations, makes the first admin account, and sets up and deploys a Vercel project, asking as it goes (`-- --dry-run` shows the steps without doing them).

A site made that way depends on the released `@lateraltranslucence/cera`; update it with `npm install @lateraltranslucence/cera@latest` and copy in any new migrations.

## Several sites in one install

One deployment and one database can serve several sites, each with its own content types, pages, media, people and design (HANDOFF.md, decision 53). In a site:

```bash
npm run add-site -- shop
```

That writes the site's folder, `sites/shop/` (with the one-line route files Next needs in `app/sites/shop/`), lists it in `cera/server.tsx` (`createCera`'s `sites`, with its admin's browser side), and adds its row to the local database. The site is at `/shop` and its admin at `/admin/shop`; the first site's admin moves to `/admin/default`. `--domain shop.example.com` gives it a domain, `--prefix` another path, `--no-prefix` none.

- **Addresses:** a site is reached by its domain when it has one, otherwise under its path prefix on the first site's address. On localhost and preview deployments every site answers to its prefix or key.
- **The admin:** one admin serves every site, on every domain. `/admin` on a site's own domain opens that site (if you have a role on it); anywhere else, the first site you have a role on. The sidebar switches between your sites.
- **People:** a role is per site. A network admin is an admin of every site, and sets sites' names, prefixes and domains at `/admin/network`.
- **Going live:** deploy, then `npm run go-live` adds the sites' domains to the Vercel project. Point each domain's DNS at Vercel.
- **Deleting a site:** on `/admin/network`, "Delete site…" removes a site with all its pages, media, submissions and roles, after you type its key. There is no undo. Its folder in `sites/`, its route files in `app/sites/` and its lines in `cera/server.tsx` stay until you remove them and deploy.

A site is added in code, not from the admin. An install with one site needs none of this and works as before.

### One folder per site

A site is one folder, like a theme, and everything it is made of is in it:

```
sites/shop/
  site.tsx            what Cera is told (defineSite: its content types and views), and the site's public side
  content-types.ts    its content types (a folder with an index.ts once it has types of its own)
  admin-client.tsx    its admin's browser side
  layout.tsx          its frame: header, menus, stylesheets
  page.tsx            every page, and each page's metadata
  components/, lib/   its views, components and helpers
  styles/             its stylesheets and fonts
  public/             its static files
```

`cera/server.tsx` only lists the sites, each with its admin's browser side, and only the admin's routes import it: a site's layout and page import the site's own `site.tsx` ("A site's pages never import `cera/server.tsx`", below). The install's first site is `sites/default/`. Two things live outside a site's folder because Next insists:

- **Routes.** Next serves routes from `app/` only, so `app/(site)/` (the first site) and `app/sites/<key>/[base]/` hold a line or two per route that re-export the site's `layout.tsx` and `page.tsx` (with `generateMetadata` and `generateStaticParams`). `[base]` is what the site's links start with where it was asked for: the proxy rewrites `shop.example.com/about` to `/sites/shop/_/about` and `example.com/shop/about` to `/sites/shop/shop/about`, and the layout hands its `params` to `loadMenu` and `href`. A route's own settings (`export const revalidate`, say) would stay in the `app/` file, because Next reads them there and not through a re-export.
- **Static files.** Next serves one `public/` folder, so it is built from every `sites/*/public/`, laid over one another, when the dev server or a build starts (`lib/site-files.ts`, called from `next.config.ts`; in development it follows changes). `public/` is not in git. A file at `sites/shop/public/shop/logo.svg` is served at `/shop/logo.svg`; two sites with a file at the same address stops the build.

### Moving an install to one folder per site

Installs made before this (Cera 0.6 and earlier) keep a site in several places: `cera/index.ts` or `cera/sites/<key>/`, `app/(site)/` or `app/sites/<key>/`, `components/` and `public/`. That layout still runs, on any Cera version: the package doesn't care where a site's files are, only what `createCera` is given. Such an install has its own copy of `add-site`, which goes on writing the earlier shape, and nothing has to change. The new `add-site` refuses to run there (it checks for `cera/colors.ts` and `lib/site-files.ts`) rather than mix the two.

To move one, by hand, once:

1. Copy `lib/site-files.ts`, `lib/add-site.ts`, `scripts/add-site.ts` and `next.config.ts` from a new install (`npm create cera`), keeping anything of your own in `next.config.ts`. Add `/public/` to `.gitignore`.
2. Move the palette (`backgroundColors` in `cera/index.ts`) to `cera/colors.ts`.
3. For each site, make `sites/<key>/` (the first site: `sites/default/`) and move in its content types (`cera/index.ts` and `cera/content-types/` → `content-types/`; `cera/sites/<key>/index.ts` → `content-types.ts`), its `admin-client.tsx`, its `layout.tsx`, page and stylesheets from `app/`, its components, and its static files (`public/…` → `sites/<key>/public/…`, then `git rm -r --cached public`). Fix the imports; `@/` is the install's root.
4. Give each site a `site.tsx` that exports its `defineSite({ key, contentTypes, views })`, and have `cera/server.tsx` import and list them with their admins' browser sides (`sites: [defaultSite, { ...shopSite, Client: ShopAdminClient }]`), or with one site hand over `contentTypes: defaultSite.contentTypes, views: defaultSite.views`. Then give each site its public side (below).
5. Leave in `app/` only the re-exports: `export { default, metadata } from '@/sites/<key>/layout.tsx';` and `export { default, generateMetadata } from '@/sites/<key>/page.tsx';`. Then make the pages cacheable (below).

Nothing in the database changes, and addresses stay the same.

## Published pages are kept

A published page is rendered on its first visit and then served from the cache (Vercel's, or `next start`'s), with `Cache-Control: s-maxage=…` rather than `private, no-store`. Publishing or unpublishing anything in the admin (a page, a menu, a form) drops that site's kept pages, so the next visit renders them fresh; a site's name, prefix or domains changed at `/admin/network` drop every site's. Changes made outside the admin (a seed script, SQL) show within five minutes (one for a site of several). Draft-mode preview and History's old versions render per request, as before.

For that, nothing a page renders may read the request: Cera's `SitePage`, `loadMenu`, `href` and `PreviewBanner` read only draft mode, and the proxy puts what a site's links start with in the address (`[base]`), so no `headers()` is needed. A site's own layout or view that calls `headers()` or `cookies()` makes its pages render per request again (and `draftMode()` is fine). Search results and form tokens are fetched by the browser, so they stay per visitor.

### Upgrading an install (Cera 0.7 and earlier)

Pages keep working after the update with no changes, rendered per request as before. To have them kept:

1. **Every site's page route** (`app/(site)/[[...path]]/page.tsx`, and `app/sites/<key>/[[...path]]/page.tsx` for each other site): delete `export const dynamic = 'force-dynamic';`, and export `generateStaticParams` beside `generateMetadata`. With one folder per site, in `sites/<key>/page.tsx`: `export const generateStaticParams = cera.staticParams;` (or `shop.staticParams`), and in the route file `export { default, generateMetadata, generateStaticParams } from '@/sites/<key>/page.tsx';`. Otherwise in the route file itself: `export const generateStaticParams = cera.staticParams;`.
2. **Each site other than the first:** move its route files one folder down, into `[base]`: `git mv app/sites/<key>/layout.tsx 'app/sites/<key>/[base]/layout.tsx'` and `git mv 'app/sites/<key>/[[...path]]' 'app/sites/<key>/[base]/[[...path]]'` (with `mkdir -p 'app/sites/<key>/[base]'` first).
3. **Its layout** takes `params` and hands it on: `export default async function ShopLayout({ children, params }: { children: ReactNode; params: SiteParams })` (`SiteParams` from `@lateraltranslucence/cera/next/site`), with `shop.loadMenu('main', params)` and `shop.href('/', params)`. Without `params` they read the host, and the pages render per request.
4. **The site's own code:** look for `headers()` and `cookies()` in layouts and views. Move what needs them to the browser, or accept that those pages render per request.

The first site needs no `[base]`: its links start at the root on every host. `next build` shows whether it worked: the site routes are listed as `●` (SSG), not `ƒ` (Dynamic). Until a site's routes are moved (step 2), its pages still work: its page gets the base as the first part of its path, and takes it off.

## A site's pages never import `cera/server.tsx`

Next sends the browser every client component a route's server code imports, whether the page draws it or not. `cera/server.tsx` gives `createCera` the admin's browser side (`admin-client.tsx`: Cera's `AdminClient`, with the page editor, Tiptap and ProseMirror, over half a megabyte), and with several sites every site's, and every site's views. A layout or page that imported it, even only for `cera.site('shop')`, would send its visitors the admin, and every site's admin and components. A dynamic `import()` doesn't avoid it: Next counts those modules too. Only not importing them does.

So each site's `site.tsx` also makes the site's public side: a handle with the site's pages and nothing of the admin (`publicSite`, in `cera/public.tsx`, which calls `createSite` from `@lateraltranslucence/cera/next/site`). Its layout, page, views and helpers import that (with one site, `site` from `sites/default/site.tsx`), and take what else they use from Cera (`defineSite`, `NavMenu`, `Panels`, `jsonLdString`, `SiteParams`, `ViewProps`) from `@lateraltranslucence/cera/next/site` too, never `@lateraltranslucence/cera/next`: that one has `createCera`, and Next counts everything a module re-exports, so `NavMenu` from it brings the admin's sidebar, lists and approval screens to every page:

```tsx
// sites/shop/site.tsx
export const shopSite = defineSite({ key: 'shop', contentTypes: shopTypes, views: { … } });
export const shop = publicSite(shopSite); // createSite(site): its pages, menus, links, preview banner; no admin, no Client

// sites/shop/page.tsx
import { shop } from './site.tsx';
export default shop.SitePage;

// cera/server.tsx: only the admin's routes, Cera's handlers and the server action import it
sites: [defaultSite, { ...shopSite, Client: ShopAdminClient }],
```

A site's pages, menus and links depend only on the database's list of sites and the data cache, not on the other sites, and `createSite` and `createCera` build them the same way, under the same cache keys and tags, so publishing in the admin drops the pages the handle kept. That holds only if the handle is made the way `cera/server.tsx`'s Cera is: with the site's key once it lists `sites` (`createSite(site)`), without while there is one (`createSite({ contentTypes: site.contentTypes, views: site.views })`). `add-site` switches `cera/public.tsx` when it adds the second site. If `cera/server.tsx` gives `createCera` options that change what a page shows or where it posts (`publicClient`, `apiPath`), give them to `createSite` too, in its second argument. A site's `Client` goes in `cera/server.tsx`, not in its `defineSite`, because its pages import `site.tsx`. And `site.tsx` imports the site's views, so a view that uses the handle must use it while it draws, not when its file loads.

In the example this took each public page from 773 KB of JavaScript (200 KB with Brotli) to 185 KB (47 KB), and `createSite` about 25 KB more (Cera's admin sidebar, content list and approval screens, which came with `createCera` itself). To check an install, run `next build` and look in each site's `.next/server/app/…/[[...path]]/page_client-reference-manifest.js`: no `admin-client`, other site's module or `admin/` module (`AdminSidebar`, `ContentList`, `ApprovalList`, `ApprovalSettingsForm`) should be listed.

### Upgrading an install (Cera 0.8 and earlier)

Installs made before this have every site's layout and page import `cera/server.tsx`, so every public page carries the admin's page editor, and with several sites every site's client code (in one install with eight sites, 1.5 MB of JavaScript per page, 400 KB compressed). They keep working; to slim them down, by hand, once:

1. **`cera/public.tsx`:** copy it from Cera's example (`examples/next-site/cera/public.tsx`) for an install with several sites. With one site, change its `return` line to the one-site form, made as that `cera/server.tsx` is: `return createSite({ contentTypes: site.contentTypes, views: site.views });`. If `cera/server.tsx` gives `createCera` options that change what a page shows or where it posts (`icons`, `publicClient`, `apiPath`), give them there too.
2. **Each site's `site.tsx`:** take `Client` out of its `defineSite` (and the `admin-client.tsx` import), and export its handle: `export const shop = publicSite(shopSite);` (the first site's: `export const site = publicSite(defaultSite);`).
3. **`cera/server.tsx`:** import each site's admin client and list the site with it, `{ ...shopSite, Client: ShopAdminClient }`. The first site's stays createCera's own `Client`.
4. **Each site's layout, page, views and helpers:** replace `import { cera } from '@/cera/server.tsx'` and `cera.site('shop')` with `import { shop } from './site.tsx'` (or `'../site.tsx'`), and the first site's `cera.SitePage`, `cera.loadMenu` and the rest with `site.…`. A view that uses the handle uses it while drawing, not at the top of its file: `site.tsx` imports the views. Only `app/admin/`, `app/api/cera/` and `cera/actions.ts` should still import `cera/server.tsx`; `grep -rn "cera/server" sites app` shows what's left.
5. **Check:** `next build`, then `grep -l admin-client .next/server/app/'(site)'/'[[...path]]'/page_client-reference-manifest.js .next/server/app/sites/*/'[base]'/'[[...path]]'/page_client-reference-manifest.js` should print nothing.

Nothing in the database changes, and pages stay kept and dropped on publish as before. Then follow the next section too.

### Moving a site's pages to `createSite` (installs from Cera 0.8)

An install whose `cera/public.tsx` makes each site's handle with `createCera(…, Client: NoAdmin)` keeps working, but every public page still carries Cera's admin sidebar, content list and approval screens (about 26 KB, 7 KB with Brotli). To drop them, once:

1. **`cera/public.tsx`:** `npm run add-site` does this step when it next adds a site, if the file is as Cera wrote it. By hand: import `createSite, type PublicSite, type SiteDefinition` from `@lateraltranslucence/cera/next/site` instead of `createCera`, delete `NoAdmin`, make it `export function publicSite(site: SiteDefinition): PublicSite`, and change the `return` line: `return createSite(site);` with several sites, `return createSite({ contentTypes: site.contentTypes, views: site.views });` with one. Options you gave that `createCera` (`publicClient`, `apiPath`) go in `createSite`'s second argument. Or copy the file from Cera's example (several sites) or from create-cera's template (one).
2. **Each site's `site.tsx`, layout, views and helpers:** import from `@lateraltranslucence/cera/next/site`, not `@lateraltranslucence/cera/next` (`defineSite`, `NavMenu`, `Panels`, `PanelBoundary`, `jsonLdString`, `pageMetadata`, `SiteParams`, `ViewProps`, `CeraSite` are all there). `grep -rn "cera/next'" sites app/'(site)' app/sites cera/public.tsx` shows what's left; only `admin-client.tsx` files may keep `@lateraltranslucence/cera/admin`.
3. **Check:** `next build`, then `grep -lE 'AdminSidebar|ContentList|ApprovalList' .next/server/app/'(site)'/'[[...path]]'/page_client-reference-manifest.js .next/server/app/sites/*/'[base]'/'[[...path]]'/page_client-reference-manifest.js` should print nothing.

Cache keys and tags are as before, so kept pages are dropped on publish as they were.

## A site lists the core panels it uses

Cera's landing page (`cera/pages`) comes with no panels. A site gives it the ones it offers, Cera's and its own, with `extendContentType`, and takes each of Cera's from its own entry, `@lateraltranslucence/cera/panels/<name>` (the panel's type without `cera/`: `text`, `text-media`, `accordion`, `form`…):

```ts
// sites/default/content-types/landing-page.ts
import { extendContentType } from '@lateraltranslucence/cera';
import { landingPage as ceraLandingPage } from '@lateraltranslucence/cera/pages';
import { accordion } from '@lateraltranslucence/cera/panels/accordion';
import { text } from '@lateraltranslucence/cera/panels/text';
import { pricingTable } from '../panels/pricing-table.ts';

export const landingPage = extendContentType(ceraLandingPage, { panels: [text, accordion, pricingTable] });
```

That's because of the rule above: Next sends a route's visitors every client component its server modules import, and a panel's `component: () => import(…)` counts too. A site's pages import its content types, so every panel listed in any of them sends its client code (an accordion's, a gallery's dialog, a form, the search filters) to every page of the site, whether a page has one or not. When Cera's landing page listed all of them, and Cera's public side imported it for its view, each site got all of them, even one with no landing pages: in the example, the handbook's pages (Text, Text + Media and CTA, none with client code) went from 164 KB of JavaScript (43 KB with Brotli) to 133 KB (34 KB) without them. List only the panels a site uses, and don't import `@lateraltranslucence/cera/panels` (it has every panel, and `corePanels`) in a site's content types.

`create-cera`'s template starts with every core panel listed (its seed shows one of each); delete the lines of those the site won't use. `add-site` starts a site with Text, Text + Media and CTA.

### Upgrading an install (Cera 0.9 and earlier)

A site that lists Cera's `landingPage` as it is gets landing pages with no panels after the update. Their panels stay in the database, and the admin keeps them when a page is saved, but the site doesn't show them and the server logs `unknown-panel` warnings. So before deploying the update, for each site that has landing pages:

1. **Give it a `landing-page.ts`** (or extend the one it has) that lists the panels its pages use, as above. To see which: `select distinct p->>'type' from cera_pages, jsonb_array_elements(panels) p where content_type = 'landing_page'` (add `and site_id = …` for one site of several), in the database's SQL editor. To keep everything as it was, list all fifteen (`corePanels` from `@lateraltranslucence/cera/panels` does the same, with the old weight).
2. **List that one** in the site's content types instead of `landingPage` from `@lateraltranslucence/cera/pages`. The admin's browser side (`admin-client.tsx`) reads the same list, so the editor offers those panels.
3. **A site's own content types** that list `corePanels`, or import panels from `@lateraltranslucence/cera/panels`: take each panel from its own entry instead.
4. **Check:** `next build`, then `grep -lE 'AccordionClient|GalleryClient|TabsClient|FormClient|SearchClient' .next/server/app/'(site)'/'[[...path]]'/page_client-reference-manifest.js .next/server/app/sites/*/'[base]'/'[[...path]]'/page_client-reference-manifest.js` lists only the routes of sites that use those panels.

Nothing in the database changes.

## A site's settings

What a site has one of (its name, footer line, business details, the address its emails come from) goes in its settings, like Options in WordPress, not in a content type. Each site defines its own:

```ts
// sites/shop/settings.ts
import { defineSettings, field } from '@lateraltranslucence/cera';

export const shopSettings = defineSettings({
  groups: {
    footer: { copyright: field.text(), instagram: field.url() },
    contactForm: { from: field.email({ label: 'Sends from' }) },
  },
  // role: 'admin', // who may see and change them; default: editors and admins
});
```

1. **`site.tsx`:** `defineSite({ key: 'shop', contentTypes, settings: shopSettings })`. With one site, `cera/server.tsx` hands them on: `settings: defaultSite.settings`.
2. **`admin-client.tsx`:** `<AdminClient {...props} siteSettings={shopSettings} … />` (the browser needs the definition too).
3. **Read them** on the server, in a layout, view or form handler: `const { footer } = await shop.loadSettings(shopSettings);`. The values are typed, with defaults filled in, also before anyone has saved.

The admin's Settings screen shows each group as a section. Saving changes the live site at once: settings have no draft, history, scheduling or approval. Approval rules are a second tab there, for admins. Visitors can't read settings from the database, only what your pages show of them.

### Moving a "site details" content type to settings

For an install that kept these in a content type with a single entry. Update Cera and apply its new migration (`…_cera_site_settings.sql`) first.

1. **Define the settings** with the type's boxes as `groups`, and add them in the three places above.
2. **Copy the values,** in the database's SQL editor. This takes each site's published entry, here of a type named `site_details` with the address `site`, and leaves settings that were already saved alone:

   ```sql
   insert into public.cera_settings (site_id, key, value)
   select r.site_id, 'site', r.boxes || coalesce(r.private_boxes, '{}'::jsonb)
   from public.cera_page_revisions r
   where r.is_published and r.content_type = 'site_details' and r.slug = 'site'
   on conflict (site_id, key) do nothing;
   ```

3. **Read `loadSettings`** where the site read the entry, and take the type out of the site's content types. Its old rows stay in the database, unused, until you delete them.

## Releasing

Both packages, `@lateraltranslucence/cera` and `create-cera`, are published publicly to npm (MIT) by `.github/workflows/release.yml` when a version tag is pushed. Tag a commit on `main`:

```bash
git tag v0.3.0
git push origin v0.3.0
```

The workflow signs in to npm with npm's trusted publishing, so there's no token or secret: on npmjs.com, each package's settings name this repository and `release.yml` as a trusted publisher, with "Allow npm publish" ticked (new publishers allow only staged publishes until it is).

The workflow checks the tag is a version and on `main`, runs the tests, sets both packages to that version, builds them and publishes them. The `package.json` versions in the repository stay at 0.0.0: the tag is the version. A pre-release (`v0.4.0-beta.1`) is published under `next`, so `@latest` never installs it.

**Start with [HANDOFF.md](./HANDOFF.md).**

## License

MIT. See [LICENSE](./LICENSE).
