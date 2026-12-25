// Refreshes template/ from the repository's example site (examples/next-site)
// and Supabase setup, so a new site starts as the example does, minus what is
// only for this repository (the Developers Only import, the workspace build
// steps). Runs before packing; template/ isn't committed.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPABASE_CLI_VERSION } from '../lib.mjs';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(here, '..', '..');
const example = join(repo, 'examples', 'next-site');
const template = join(here, 'template');

// The example is the Developers Only site; a new site starts with Cera's own page types instead of its extensions of them
// (its landing page only given the core panels, in overrides/).
const LEFT_OUT = new Set(['README.md', 'package.json', 'scripts/import-developers-only.ts', 'sites/default/components/LandingPageView.tsx']);
/** Files a new site gets instead of the example's (packages/create-cera/overrides). */
const overrides = join(here, 'overrides');
const OVERRIDDEN = ['cera/server.tsx', 'cera/public.tsx', 'cera/colors.ts', 'sites/default/site.tsx', 'sites/default/content-types/index.ts', 'sites/default/content-types/landing-page.ts'];

rmSync(template, { recursive: true, force: true });

// The example's files that git tracks or would (so nothing ignored, like .env.local, is copied).
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: example, encoding: 'utf8' }).split('\n').filter(Boolean);
// A new site starts with one site; `npm run add-site` adds more. The example's second one stays behind.
const SECOND_SITE = ['sites/handbook/', 'app/sites/'];
let copied = 0;
for (const file of files) {
  if (LEFT_OUT.has(file) || SECOND_SITE.some((folder) => file.startsWith(folder))) continue;
  copied++;
  mkdirSync(dirname(join(template, file)), { recursive: true });
  copyFileSync(join(OVERRIDDEN.includes(file) ? overrides : example, file), join(template, file));
}

// Supabase: the stack's settings and Cera's migrations.
mkdirSync(join(template, 'supabase', 'migrations'), { recursive: true });
copyFileSync(join(repo, 'supabase', 'config.toml'), join(template, 'supabase', 'config.toml'));
for (const migration of readdirSync(join(repo, 'supabase', 'migrations'))) {
  if (migration.endsWith('.sql')) copyFileSync(join(repo, 'supabase', 'migrations', migration), join(template, 'supabase', 'migrations', migration));
}

// package.json: no workspace build steps or repository-only scripts, and Cera from npm.
const site = JSON.parse(readFileSync(join(example, 'package.json'), 'utf8'));
const cera = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const scripts = {};
for (const [name, command] of Object.entries(site.scripts)) {
  if (name.startsWith('pre') || name === 'dev:site' || name === 'import:devo') continue;
  scripts[name] = command.replace(' --conditions=source', '');
}
writeFileSync(
  join(template, 'package.json'),
  `${JSON.stringify(
    {
      name: '__NAME__',
      version: '0.1.0',
      private: true,
      type: 'module',
      scripts,
      dependencies: { ...site.dependencies, '@lateraltranslucence/cera': `^${cera.version}` },
      // The Supabase CLI comes with the site, so nobody installs it themselves.
      devDependencies: { ...site.devDependencies, supabase: SUPABASE_CLI_VERSION },
    },
    null,
    2,
  )}\n`,
);

// npm leaves .gitignore files out of packages, so it travels as "gitignore".
writeFileSync(join(template, 'gitignore'), ['node_modules', '.next', 'next-env.d.ts', '.env*', '!.env.example', 'supabase/.branches', 'supabase/.temp', '*.tsbuildinfo', '.vercel', "# Built from each site's own static files (sites/<key>/public/), by lib/site-files.ts.", '/public/', ''].join('\n'));

writeFileSync(
  join(template, 'README.md'),
  `# __NAME__

A Next.js site built on [Cera](https://github.com/LateralTranslucence/cera): pages made of panels, edited in the admin at /admin, stored in Supabase.

## Run it locally

Needs Node 22 and Docker; the Supabase CLI comes with the site (\`npx supabase\`). Making the site (\`npm create cera\` or \`npm run new-site\`) already ran the first four steps; run them again on another computer, or after \`npx supabase stop --no-backup\`.

\`\`\`bash
npm install
npx supabase start  # a local Supabase stack on ports 56320–56329, with Cera's migrations applied
npm run env         # writes .env.local from the stack
npm run seed        # an admin account, a few example pages and the menus
npm run dev         # http://localhost:3100, admin at /admin
\`\`\`

Sign in to the admin with \`CERA_ADMIN_EMAIL\` / \`CERA_ADMIN_PASSWORD\` from \`.env.local\`.

## Where things are

A site is one folder in \`sites/\`, like a theme. Everything it is made of is there:

\`\`\`
sites/default/
  site.tsx            what Cera is told: its content types and views; and its public side, for its layout, page and views
  content-types/      its content types (index.ts lists them; your own go beside it, one file each)
  admin-client.tsx    its admin's browser side
  layout.tsx          its frame: header, menus, stylesheets
  page.tsx            every page, and each page's metadata
  components/         its views and components
  styles/             its stylesheets
  public/             its static files
\`\`\`

\`sites/default/\` is the site this install started with (its key is \`default\`). Cera's landing pages, simple pages and admin pages, forms, icons and menus are in its \`content-types/index.ts\`; Cera's page types bring their own views (\`@lateraltranslucence/cera/pages/views\`), and \`extendContentType\` adds fields to one.

Outside the sites' folders:

- \`cera/server.tsx\`: \`createCera\`, with the site (or the list of sites) and the admin. \`cera/actions.ts\` is the admin's server action and \`cera/colors.ts\` the background palette every site's admin shares.
- \`cera/public.tsx\`: a site's public side (\`publicSite\`), from \`createSite\` (\`@lateraltranslucence/cera/next/site\`): its pages, menus, links and preview banner, with nothing of the admin. A site's layout, page and views import their own (\`site\` from \`sites/default/site.tsx\`), never \`cera/server.tsx\`: Next sends the browser every client component a route's server code imports, and that file brings the admin, page editor and all (over half a megabyte), and every site's views. For the same reason they take Cera's parts (\`NavMenu\`, \`Panels\`, \`defineSite\`) from \`@lateraltranslucence/cera/next/site\`, not \`@lateraltranslucence/cera/next\`, which has the admin's screens.
- \`app/\` holds routes only, because Next serves routes from nowhere else. The files under \`app/(site)/\` (the first site) and \`app/sites/<key>/[base]/\` (each other one) are a line or two each: they hand the route to the site's folder. Don't put code there, and don't add \`export const dynamic = 'force-dynamic'\`: published pages are rendered once and kept until something is published, and that would render them on every visit. \`app/admin\` and \`app/api/cera\` hand every admin screen and Cera's handlers (forms, search, preview, cleanup) to the package, so updating Cera updates them.
- \`public/\` is not in git and is not edited: it is built from the sites' \`public/\` folders, laid over one another, when the dev server or a build starts (\`lib/site-files.ts\`, from \`next.config.ts\`), and kept up to date while the dev server runs. A file at \`sites/shop/public/shop/logo.svg\` is served at \`/shop/logo.svg\`, so keep each added site's files in a folder of its own name there (the first site's are at the top). Two sites with a file at the same address stops the build.
- \`lib/\` and \`scripts/\`: the install's own tools (\`add-site\`, \`go-live\`, \`seed\`, \`env\`).
- \`supabase/migrations\`: Cera's database. Newer Cera versions ship new migrations; copy them in and run \`npx supabase migration up\`.

## Another site

\`npm run add-site -- shop\` adds a second site to this install: one deployment and one database, with its own content types, pages, media, people and design. It writes the site's folder, \`sites/shop/\` (and the one-line route files in \`app/sites/shop/\`), lists the site in \`cera/server.tsx\` (switching \`cera/public.tsx\` to several sites), and adds its row to the local database. The site is then at /shop and its admin at /admin/shop (the first site's moves to /admin/default). \`--domain shop.example.com\` gives it a domain; \`npm run go-live\` adds the sites' domains to the Vercel project. Network admins set names, path prefixes and domains at /admin/network.

## Updating Cera

\`npm install @lateraltranslucence/cera@latest\`, then copy in any new files from \`node_modules/@lateraltranslucence/cera/supabase/migrations\` and run \`npx supabase migration up\` (and \`npx supabase db push --linked\` for the hosted project). A site made from a Cera checkout (\`npm run new-site\`) has Cera in \`vendor/cera.tgz\` instead; update it from the checkout with \`npm run update-site\`.

## Deploy

\`npm run go-live\` puts the site online, asking as it goes: it creates (or uses) a Supabase project, applies Cera's migrations, makes your admin account, and sets up a Vercel project with the site's settings, then deploys. It needs \`npx supabase login\` and \`npx vercel login\` first, and keeps the hosted settings in \`.env.hosted\` (never committed). \`npm run go-live -- --dry-run\` shows every step without changing anything; running it again picks up where it stopped.

To do it by hand instead: set \`NEXT_PUBLIC_SUPABASE_URL\`, \`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\`, \`SUPABASE_SECRET_KEY\`, \`CERA_PREVIEW_SECRET\` and \`CRON_SECRET\` for the hosted project, push the migrations with \`npx supabase db push\`, and deploy. \`vercel.json\` runs the daily cleanup on Vercel.
`,
);

console.log(`template/ synced: ${copied} site files and the migrations.`);
