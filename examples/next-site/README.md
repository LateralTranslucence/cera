# Cera example site

A Next.js site that renders Cera pages from a local Supabase stack, with an admin for editing them. Its `landing_page` content type (`sites/default/content-types/`) lists every one of Cera's core panels, each from its own entry (`@lateraltranslucence/cera/panels/<name>`), and the library's tests use it too. To add a content type, see "Adding a content type" in the repository's README.

## Run it

From the repository root:

```bash
npm install
supabase start                      # local stack on ports 56320–56329, applies supabase/migrations
npm run env -w cera-next-site       # writes examples/next-site/.env.local from `supabase status`
npm run seed -w cera-next-site      # admin account + a published home and about page
npm run dev                         # builds the package, rebuilds it on change, and serves http://localhost:3100
```

- **The second site:** http://localhost:3100/handbook (the Handbook, a separate site in the same install; its admin is at `/admin/handbook`, the main site's at `/admin/default`, and `/admin/network` manages both).
- **Admin:** http://localhost:3100/admin. Sign in with `CERA_ADMIN_EMAIL` / `CERA_ADMIN_PASSWORD` from `.env.local` (generated locally; the seed creates or resets that account).
- **Supabase Studio:** http://127.0.0.1:56323.

If saves or page loads stall for many seconds, check Docker's memory: each local Supabase stack needs a few hundred MB, and a 1.4 GB Docker VM running several stacks starts swapping.

## Deployed

- **Live:** the repository's Vercel project (deploys `main` on every push; pull requests get previews behind Vercel sign-in).
- **Database:** a hosted Supabase project. Production and previews share it.

Vercel builds from `examples/next-site` but installs from the repository root (`cd ../.. && npm ci`), because the site uses the library through the npm workspace. Its environment variables are `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `CERA_PREVIEW_SECRET`.

The same values, plus the hosted admin account, are in `.env.hosted` (not committed). Published pages are rendered on their first visit and kept (`site.SitePage`; `next build` lists the site routes as SSG); publishing or unpublishing in the admin drops them at once, so the next visit shows the change. Changes made any other way, like the seed below, show on the live site within a minute or five.

To apply new migrations and seed the hosted project:

```bash
supabase db push --linked
cd examples/next-site && node --env-file=.env.hosted --import tsx scripts/seed.ts
```

## What's here

Each site is one folder in `sites/`, like a theme; `app/` holds only the route files Next needs, and `public/` is built from the sites' own static files ("One folder per site" in the repository's README).

| Path | Purpose |
|---|---|
| `sites/default/` | The main site (key `default`). `site.tsx` is what Cera is told about it (`defineSite`: its content types and views), and its public side (`site`, from `cera/public.tsx`), which its layout and page import |
| `sites/default/content-types/` | Its content types: Cera's landing page (`cera/pages`), extended in `landing-page.ts` with every core panel (`/panels` shows one of each; a real site lists only those it uses) and the Developers Only site's own settings (CSS class, page type, schema type, breadcrumbs); Cera's `simple_page` (no panels: image, description, content), which shares landing pages' addresses at `/[slug]`, and `admin_page` (read under Team); and the package's `formType` (forms, shown on pages by the Form panel) and `iconType` (your own icons). Panels come from the package (`cera/blocks`, …); a site's own panels would sit here too, under names without the reserved `cera/` prefix. `index.ts` lists every type (`contentTypes`, in the sidebar's order) |
| `sites/default/page.tsx` | Live pages at every address (`site.SitePage`): the package finds the types routed there (`matchRoute`) and the page (the live revision, cached; in draft mode the working copy, or the old version History asked for), renders its type's view, and gives `generateMetadata` from `pageMetadata` |
| `sites/default/layout.tsx`, `sites/default/styles/site.css` | The site's frame and look, over Cera's structural styles (`@lateraltranslucence/cera/site.css`, the Developers Only theme's base layer): the preview banner (`site.PreviewBanner`) and the header and footer menus (Menus in the admin, IDs `main` and `footer`: `site.loadMenu`, shown by the package's `NavMenu`) |
| `sites/default/components/LandingPageView.tsx` | The landing page's own view: Cera's, rebuilt from its parts to put the page's CSS class on `<main>` (simple pages use Cera's view, and admin pages Cera's Team screen) |
| `sites/default/admin-client.tsx`, `cera/actions.ts`, `cera/colors.ts` | The admin's browser side (the package's `AdminClient` with this site's content types and the colors: they hold functions, so the browser imports them itself), its one server action (`ceraAction`, which runs the admin action it's named through `cera.runAction`; each checks the role itself), and the background palette every site's admin shares |
| `sites/default/public/` | Its static files, served from the root (`/cera-seal-small.svg`, the admin's icon) |
| `sites/handbook/` | The second site, the Handbook: `site.tsx` (its definition and its public side, `handbook`), content types, browser wrapper, layout, page, styles and static files. `npm run add-site -- handbook` wrote it (`scripts/add-site.ts`, `lib/add-site.ts`), with its route files in `app/sites/handbook/` |
| `cera/server.tsx` | The package's `createCera` with the list of sites, each with its admin's browser side, and email by SMTP (`smtpMail`). Sign-in, the Supabase clients and the icon sets (the site's own icons, then Lucide) come from the package's defaults. Only the admin's routes, Cera's handlers and `cera/actions.ts` import it |
| `cera/public.tsx` | `publicSite`: a site's pages, menus, links and preview banner from `createSite` (`@lateraltranslucence/cera/next/site`), with nothing of the admin, which each site's `site.tsx` makes. A site's layout and page import that rather than `cera/server.tsx`, which would send its visitors every site's admin, page editor and all, and take Cera's parts (`NavMenu`, `Panels`, `defineSite`) from `cera/next/site` rather than `cera/next` ("A site's pages never import `cera/server.tsx`" in the repository's README) |
| `app/(site)/`, `app/sites/handbook/[base]/` | One-line route files that hand the main site's and the Handbook's layout and pages to their folders (Next serves routes from `app/` only). `[base]` is what the Handbook's links start with where it was asked for (`_` on its domain, `handbook` under its prefix), which the proxy puts in the address |
| `app/admin/[[...path]]/page.tsx`, `app/admin/layout.tsx` | Every admin screen (`cera.Page`) at `/admin/…`, each site's under its key: each type's list, new and edit screens at `/admin/<site>/<editor.path>` (`/admin/default/pages`, `/admin/default/forms`, …), the Network screen, Approvals, Submissions, Media, People, Settings, Account and sign-in; and the admin's fonts and CSS |
| `app/api/cera/[...path]/route.ts` | Cera's route handlers (`cera.routes`) at `/api/cera/…`: `forms` (where forms post), `search` (the Search panel), `preview` (from the admin, by session), `draft` (for outside tools: `?secret=…&slug=about`), `exit-preview`, `submissions.csv` (editors and admins), `sign-out` and `cleanup` (daily, for Vercel Cron: `vercel.json`, `CRON_SECRET`) |
| `proxy.ts` | Refreshes the admin's Supabase session cookies and sends each request to its site, by domain or path prefix (the package's `ceraProxy`) |
| `lib/site-files.ts`, `next.config.ts` | Builds `public/` (not in git) from every `sites/*/public/` before the dev server or a build starts, and follows changes while developing |
| `scripts/seed.ts` | Admin account and pages, saved through `savePage` like the admin does |
| `scripts/import-developers-only.ts` | One-off import of the Developers Only WordPress site's content from its REST API (`npm run import:devo`; see decision 35 in HANDOFF.md) |
