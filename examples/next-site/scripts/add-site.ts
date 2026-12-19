/**
 * Adds another site to this install:
 *
 *   npm run add-site -- shop
 *   npm run add-site -- shop --name "The Shop" --domain shop.example.com
 *
 * 1. Its files: cera/sites/shop/ (content types, the admin's browser side)
 *    and app/sites/shop/ (layout, styles, the route for its pages). Files
 *    that exist are left alone.
 * 2. Its definition in cera/server.tsx (defineSite). An install with one
 *    site becomes one with several, its own site as `default`.
 * 3. Its row in the database the env file points at: .env.local for the
 *    local stack. For the hosted one, run this script with .env.hosted (as
 *    `npm run seed` is), or add the row on the admin's Network screen after
 *    deploying.
 *
 * Locally the site is at /shop (or /<prefix>), its admin at /admin/shop.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { ADD_SITE_USAGE, devPort, parseAddSite, siteFiles, wireSite } from '../lib/add-site.ts';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(ADD_SITE_USAGE);
  process.exit(0);
}
const request = parseAddSite(args);
if ('error' in request) {
  console.error(`${request.error}\n\n${ADD_SITE_USAGE}`);
  process.exit(1);
}
const root = join(import.meta.dirname, '..');
const { key, name, pathPrefix, domains } = request;

// 1. Files.
for (const [path, text] of Object.entries(siteFiles(key, name))) {
  const target = join(root, path);
  if (existsSync(target)) {
    console.log(`  kept     ${path}`);
    continue;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  console.log(`  wrote    ${path}`);
}

// 2. cera/server.tsx.
const server = join(root, 'cera', 'server.tsx');
const wired = wireSite(readFileSync(server, 'utf8'), key);
if (!wired.ok) console.log(`\n${wired.instructions}\n`);
else if (wired.already) console.log('  kept     cera/server.tsx (it defines the site already)');
else {
  writeFileSync(server, wired.source);
  console.log('  changed  cera/server.tsx');
}

// 3. The database row.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
let inDatabase = false;
if (!url || !secret) {
  console.log('\nNo database settings (run `npm run env` for the local stack), so no row was added.');
} else {
  const service = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const existing = await service.from('cera_sites').select('id').eq('key', key).maybeSingle();
  if (existing.error) throw new Error(`Couldn’t read the sites: ${existing.error.message}. Are Cera’s migrations applied (npx supabase migration up)?`);
  let id = (existing.data as { id: string } | null)?.id;
  if (id) console.log(`  kept     the database row for ${key}`);
  else {
    const added = await service.from('cera_sites').insert({ key, name, path_prefix: pathPrefix }).select('id').single();
    if (added.error) throw new Error(`Couldn’t add the site: ${added.error.message}${added.error.code === '23505' ? ' (another site has that path prefix: pass --prefix or --no-prefix)' : ''}`);
    id = (added.data as { id: string }).id;
    console.log(`  added    the database row for ${key}`);
  }
  for (const [index, domain] of domains.entries()) {
    const { error } = await service.from('cera_site_domains').upsert({ domain, site_id: id, is_primary: index === 0 }, { onConflict: 'domain', ignoreDuplicates: true });
    if (error) throw new Error(`Couldn’t add ${domain}: ${error.message}`);
    console.log(`  domain   ${domain}`);
  }
  inDatabase = true;
}

const packageFile = join(root, 'package.json');
const local = `http://localhost:${devPort(existsSync(packageFile) ? readFileSync(packageFile, 'utf8') : '')}`;
console.log(`
${name} is defined.${inDatabase ? '' : ' Its database row is still to add: run this again with database settings, or use the admin’s Network screen.'}
- Locally: ${local}/${pathPrefix ?? key}, admin at ${local}/admin/${key}.
- Network admins can open its admin already. Give other people a role on it under People.
- Its content types are in cera/sites/${key}/index.ts, its layout and styles in app/sites/${key}/.${domains.length ? `\n- ${domains.join(', ')}: also add ${domains.length > 1 ? 'them' : 'it'} to the hosting project (\`npm run go-live\` does that for Vercel) and point DNS there.` : ''}
- Deploy for the site to exist online.`);
