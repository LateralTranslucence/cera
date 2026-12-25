# Cera (sketch)

The typed core of a panel-based CMS for Next.js and Supabase, successor to the Developers Only WordPress theme.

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

Cera brings landing pages, simple pages and admin pages (`@lateraltranslucence/cera/pages`), with their views and the Team screen; `extendContentType` adds fields to one. A site is one folder, `sites/<key>/` (the first site's is `sites/default/`), and its own content types live in its `content-types/`, one file each. A new one needs:

1. **The definition:** `sites/default/content-types/case-study.ts`, a `defineContentType` call. It covers its fields (`boxes`) and panels, its `route` (e.g. `/case-studies/[slug]`), SEO and JSON-LD, and how the admin shows it (`editor`: its sidebar icon, group, address and names). Field labels are optional: `imageCredit: field.text()` is labeled "Image credit". Fields are optional too; `required: true` makes one that must have a value: left empty (or only spaces), the page saves as a draft with a warning at the field ("Image credit is required.") and can't be published.
2. **A view,** if it has pages of its own: `sites/default/components/CaseStudyView.tsx`, given `{ page, contentType, loadContext }`. Cera's `site.css` styles what Cera renders; the site's own stylesheet gives the look.
3. **One line each** in the site's `content-types/index.ts` (`contentTypes`) and in `views` in its `site.tsx` (`case_study: CaseStudyView`).

`createCera` (in `cera/server.tsx`, which is handed the site) builds the type's sidebar entry, list, new and edit screens from the definition, and `cera.SitePage`, the site's catch-all route, serves its pages at their `route` (`matchRoute`) with that view.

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

That writes the site's folder, `sites/shop/` (with the one-line route files Next needs in `app/sites/shop/`), lists it in `cera/server.tsx` (`createCera`'s `sites`), and adds its row to the local database. The site is at `/shop` and its admin at `/admin/shop`; the first site's admin moves to `/admin/default`. `--domain shop.example.com` gives it a domain, `--prefix` another path, `--no-prefix` none.

- **Addresses:** a site is reached by its domain when it has one, otherwise under its path prefix on the first site's address. On localhost and preview deployments every site answers to its prefix or key.
- **People:** a role is per site. A network admin is an admin of every site, and sets sites' names, prefixes and domains at `/admin/network`.
- **Going live:** deploy, then `npm run go-live` adds the sites' domains to the Vercel project. Point each domain's DNS at Vercel.
- **Deleting a site:** on `/admin/network`, "Delete site…" removes a site with all its pages, media, submissions and roles, after you type its key. There is no undo. Its folder in `sites/`, its route files in `app/sites/` and its line in `cera/server.tsx` stay until you remove them and deploy.

A site is added in code, not from the admin. An install with one site needs none of this and works as before.

### One folder per site

A site is one folder, like a theme, and everything it is made of is in it:

```
sites/shop/
  site.tsx            what Cera is told: defineSite, with its content types, views and admin
  content-types.ts    its content types (a folder with an index.ts once it has types of its own)
  admin-client.tsx    its admin's browser side
  layout.tsx          its frame: header, menus, stylesheets
  page.tsx            every page, and each page's metadata
  components/, lib/   its views, components and helpers
  styles/             its stylesheets and fonts
  public/             its static files
```

`cera/server.tsx` only lists the sites; the install's first site is `sites/default/`. Two things live outside a site's folder because Next insists:

- **Routes.** Next serves routes from `app/` only, so `app/(site)/` (the first site) and `app/sites/<key>/[base]/` hold a line or two per route that re-export the site's `layout.tsx` and `page.tsx` (with `generateMetadata` and `generateStaticParams`). `[base]` is what the site's links start with where it was asked for: the proxy rewrites `shop.example.com/about` to `/sites/shop/_/about` and `example.com/shop/about` to `/sites/shop/shop/about`, and the layout hands its `params` to `loadMenu` and `href`. A route's own settings (`export const revalidate`, say) would stay in the `app/` file, because Next reads them there and not through a re-export.
- **Static files.** Next serves one `public/` folder, so it is built from every `sites/*/public/`, laid over one another, when the dev server or a build starts (`lib/site-files.ts`, called from `next.config.ts`; in development it follows changes). `public/` is not in git. A file at `sites/shop/public/shop/logo.svg` is served at `/shop/logo.svg`; two sites with a file at the same address stops the build.

### Moving an install to one folder per site

Installs made before this (Cera 0.6 and earlier) keep a site in several places: `cera/index.ts` or `cera/sites/<key>/`, `app/(site)/` or `app/sites/<key>/`, `components/` and `public/`. That layout still runs, on any Cera version: the package doesn't care where a site's files are, only what `createCera` is given. Such an install has its own copy of `add-site`, which goes on writing the earlier shape, and nothing has to change. The new `add-site` refuses to run there (it checks for `cera/colors.ts` and `lib/site-files.ts`) rather than mix the two.

To move one, by hand, once:

1. Copy `lib/site-files.ts`, `lib/add-site.ts`, `scripts/add-site.ts` and `next.config.ts` from a new install (`npm create cera`), keeping anything of your own in `next.config.ts`. Add `/public/` to `.gitignore`.
2. Move the palette (`backgroundColors` in `cera/index.ts`) to `cera/colors.ts`.
3. For each site, make `sites/<key>/` (the first site: `sites/default/`) and move in its content types (`cera/index.ts` and `cera/content-types/` → `content-types/`; `cera/sites/<key>/index.ts` → `content-types.ts`), its `admin-client.tsx`, its `layout.tsx`, page and stylesheets from `app/`, its components, and its static files (`public/…` → `sites/<key>/public/…`, then `git rm -r --cached public`). Fix the imports; `@/` is the install's root.
4. Give each site a `site.tsx` that exports its `defineSite({ key, contentTypes, views, Client })`, and have `cera/server.tsx` import and list them (`sites: [defaultSite, shopSite]`), or with one site hand over `contentTypes: defaultSite.contentTypes, views: defaultSite.views`.
5. Leave in `app/` only the re-exports: `export { default, metadata } from '@/sites/<key>/layout.tsx';` and `export { default, generateMetadata } from '@/sites/<key>/page.tsx';`. Then make the pages cacheable (below).

Nothing in the database changes, and addresses stay the same.

## Published pages are kept

A published page is rendered on its first visit and then served from the cache (Vercel's, or `next start`'s), with `Cache-Control: s-maxage=…` rather than `private, no-store`. Publishing or unpublishing anything in the admin (a page, a menu, a form) drops that site's kept pages, so the next visit renders them fresh; a site's name, prefix or domains changed at `/admin/network` drop every site's. Changes made outside the admin (a seed script, SQL) show within five minutes (one for a site of several). Draft-mode preview and History's old versions render per request, as before.

For that, nothing a page renders may read the request: Cera's `SitePage`, `loadMenu`, `href` and `PreviewBanner` read only draft mode, and the proxy puts what a site's links start with in the address (`[base]`), so no `headers()` is needed. A site's own layout or view that calls `headers()` or `cookies()` makes its pages render per request again (and `draftMode()` is fine). Search results and form tokens are fetched by the browser, so they stay per visitor.

### Upgrading an install (Cera 0.7 and earlier)

Pages keep working after the update with no changes, rendered per request as before. To have them kept:

1. **Every site's page route** (`app/(site)/[[...path]]/page.tsx`, and `app/sites/<key>/[[...path]]/page.tsx` for each other site): delete `export const dynamic = 'force-dynamic';`, and export `generateStaticParams` beside `generateMetadata`. With one folder per site, in `sites/<key>/page.tsx`: `export const generateStaticParams = cera.staticParams;` (or `shop.staticParams`), and in the route file `export { default, generateMetadata, generateStaticParams } from '@/sites/<key>/page.tsx';`. Otherwise in the route file itself: `export const generateStaticParams = cera.staticParams;`.
2. **Each site other than the first:** move its route files one folder down, into `[base]`: `git mv app/sites/<key>/layout.tsx 'app/sites/<key>/[base]/layout.tsx'` and `git mv 'app/sites/<key>/[[...path]]' 'app/sites/<key>/[base]/[[...path]]'` (with `mkdir -p 'app/sites/<key>/[base]'` first).
3. **Its layout** takes `params` and hands it on: `export default async function ShopLayout({ children, params }: { children: ReactNode; params: SiteParams })` (`SiteParams` from `@lateraltranslucence/cera/next`), with `shop.loadMenu('main', params)` and `shop.href('/', params)`. Without `params` they read the host, and the pages render per request.
4. **The site's own code:** look for `headers()` and `cookies()` in layouts and views. Move what needs them to the browser, or accept that those pages render per request.

The first site needs no `[base]`: its links start at the root on every host. `next build` shows whether it worked: the site routes are listed as `●` (SSG), not `ƒ` (Dynamic). Until a site's routes are moved (step 2), its pages still work: its page gets the base as the first part of its path, and takes it off.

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
