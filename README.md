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

Cera brings landing pages, simple pages and admin pages (`@lateraltranslucence/cera/pages`), with their views and the Team screen; `extendContentType` adds fields to one. A site's own content types live in `cera/content-types/`, one file each. A new one needs:

1. **The definition:** `cera/content-types/case-study.ts`, a `defineContentType` call. It covers its fields (`boxes`) and panels, its `route` (e.g. `/case-studies/[slug]`), SEO and JSON-LD, and how the admin shows it (`editor`: its sidebar icon, group, address and names). Field labels are optional: `imageCredit: field.text()` is labeled "Image credit".
2. **A view,** if it has pages of its own: `components/CaseStudyView.tsx`, given `{ page, contentType, loadContext }`. Cera's `site.css` styles what Cera renders; the site's own stylesheet gives the look.
3. **One line each** in `cera/index.ts` (`contentTypes`) and in `views` in `cera/server.tsx` (`case_study: CaseStudyView`).

`createCera` (in `cera/server.tsx`) builds the type's sidebar entry, list, new and edit screens from the definition, and `cera.SitePage`, the site's catch-all route, serves its pages at their `route` (`matchRoute`) with that view.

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

That writes the site's files (`cera/sites/shop/` and `app/sites/shop/`), defines it in `cera/server.tsx` (`defineSite`, in `createCera`'s `sites`), and adds its row to the local database. The site is at `/shop` and its admin at `/admin/shop`; the first site's admin moves to `/admin/default`. `--domain shop.example.com` gives it a domain, `--prefix` another path, `--no-prefix` none.

- **Addresses:** a site is reached by its domain when it has one, otherwise under its path prefix on the first site's address. On localhost and preview deployments every site answers to its prefix or key.
- **People:** a role is per site. A network admin is an admin of every site, and sets sites' names, prefixes and domains at `/admin/network`.
- **Going live:** deploy, then `npm run go-live` adds the sites' domains to the Vercel project. Point each domain's DNS at Vercel.
- **Deleting a site:** on `/admin/network`, "Delete site…" removes a site with all its pages, media, submissions and roles, after you type its key. There is no undo. Its files in `cera/sites/` and `app/sites/` stay until you remove them and deploy.

A site is added in code, not from the admin. An install with one site needs none of this and works as before.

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
