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

// The example is the Developers Only site; a new site starts with Cera's own page types instead of its extensions of them.
const LEFT_OUT = new Set(['README.md', 'package.json', 'next.config.ts', 'scripts/import-developers-only.ts', 'cera/content-types/landing-page.ts', 'components/LandingPageView.tsx']);
/** Files a new site gets instead of the example's (packages/create-cera/overrides). */
const overrides = join(here, 'overrides');
const OVERRIDDEN = ['cera/index.ts', 'cera/server.tsx'];

rmSync(template, { recursive: true, force: true });

// The example's files that git tracks or would (so nothing ignored, like .env.local, is copied).
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: example, encoding: 'utf8' }).split('\n').filter(Boolean);
// A new site starts with one site; `npm run add-site` adds more. The example's second one stays behind.
const SECOND_SITE = ['cera/sites/', 'app/sites/'];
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

writeFileSync(
  join(template, 'next.config.ts'),
  `import type { NextConfig } from 'next';\n\nconst config: NextConfig = {};\n\nexport default config;\n`,
);

// npm leaves .gitignore files out of packages, so it travels as "gitignore".
writeFileSync(join(template, 'gitignore'), ['node_modules', '.next', 'next-env.d.ts', '.env*', '!.env.example', 'supabase/.branches', 'supabase/.temp', '*.tsbuildinfo', '.vercel', ''].join('\n'));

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

- \`cera/\`: the content types (\`cera/index.ts\`: Cera's landing pages, simple pages and admin pages, forms, icons and menus, with your own from \`cera/content-types/\`), the background palette, and \`cera/server.tsx\`: \`createCera\`, with your types' views and admin screens of your own.
- \`app/(site)\`: the public site, its layout and styles. Its pages (\`cera.SitePage\`), \`app/admin\` and \`app/api/cera\` are one file each that hand pages, every admin screen and Cera's handlers (forms, search, preview, cleanup) to the package, so updating Cera updates them.
- \`components/\`: your types' views. Cera's page types bring their own (\`@lateraltranslucence/cera/pages/views\`), and \`extendContentType\` adds fields to one.
- \`supabase/migrations\`: Cera's database. Newer Cera versions ship new migrations; copy them in and run \`npx supabase migration up\`.

## Another site

\`npm run add-site -- shop\` adds a second site to this install: one deployment and one database, with its own content types, pages, media, people and design. It writes \`cera/sites/shop/\` and \`app/sites/shop/\`, defines the site in \`cera/server.tsx\`, and adds its row to the local database. The site is then at /shop and its admin at /admin/shop (the first site's moves to /admin/default). \`--domain shop.example.com\` gives it a domain; \`npm run go-live\` adds the sites' domains to the Vercel project. Network admins set names, path prefixes and domains at /admin/network.

## Updating Cera

\`npm install @lateraltranslucence/cera@latest\`, then copy in any new files from \`node_modules/@lateraltranslucence/cera/supabase/migrations\` and run \`npx supabase migration up\` (and \`npx supabase db push --linked\` for the hosted project). A site made from a Cera checkout (\`npm run new-site\`) has Cera in \`vendor/cera.tgz\` instead; update it from the checkout with \`npm run update-site\`.

## Deploy

\`npm run go-live\` puts the site online, asking as it goes: it creates (or uses) a Supabase project, applies Cera's migrations, makes your admin account, and sets up a Vercel project with the site's settings, then deploys. It needs \`npx supabase login\` and \`npx vercel login\` first, and keeps the hosted settings in \`.env.hosted\` (never committed). \`npm run go-live -- --dry-run\` shows every step without changing anything; running it again picks up where it stopped.

To do it by hand instead: set \`NEXT_PUBLIC_SUPABASE_URL\`, \`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\`, \`SUPABASE_SECRET_KEY\`, \`CERA_PREVIEW_SECRET\` and \`CRON_SECRET\` for the hosted project, push the migrations with \`npx supabase db push\`, and deploy. \`vercel.json\` runs the daily cleanup on Vercel.
`,
);

console.log(`template/ synced: ${copied} site files and the migrations.`);
