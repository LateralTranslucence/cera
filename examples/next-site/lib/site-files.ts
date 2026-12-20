/**
 * Each site keeps its static files in its own folder (sites/<key>/public/),
 * but Next only serves the one public/ folder at the root. So public/ is
 * built from the sites' folders, laid over one another: a file at
 * sites/shop/public/shop/logo.svg is served at /shop/logo.svg. public/ is
 * not in git; never edit it.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, watch } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const root = process.cwd();
const sitesDir = join(root, 'sites');
const publicDir = join(root, 'public');

/** Each site's public folder that exists. */
function sources(): string[] {
  if (!existsSync(sitesDir)) return [];
  return readdirSync(sitesDir)
    .map((site) => join(sitesDir, site, 'public'))
    .filter((folder) => existsSync(folder) && statSync(folder).isDirectory());
}

/** Every file under a folder, as paths from it. */
function files(folder: string, under = ''): string[] {
  return readdirSync(join(folder, under), { withFileTypes: true }).flatMap((entry) => {
    const path = join(under, entry.name);
    if (entry.isDirectory()) return files(folder, path);
    // Not dotfiles (.DS_Store, a .gitkeep holding an empty folder).
    return entry.name.startsWith('.') ? [] : [path];
  });
}

/** Rebuilds public/ from the sites' folders. Two sites with a file at the same address is a mistake, and stops the build. */
export function buildPublic(): void {
  const owner = new Map<string, string>();
  for (const folder of sources()) {
    for (const file of files(folder)) {
      const other = owner.get(file);
      if (other) throw new Error(`Two sites have a static file at /${file.split(sep).join('/')}: ${relative(root, other)} and ${relative(root, folder)}. Rename one.`);
      owner.set(file, folder);
    }
  }
  // No site keeps static files of its own (an install from before sites had folders): public/ is someone's, so it stays.
  if (owner.size === 0 && sources().length === 0) return;
  rmSync(publicDir, { recursive: true, force: true });
  mkdirSync(publicDir, { recursive: true });
  for (const [file, folder] of owner) {
    mkdirSync(dirname(join(publicDir, file)), { recursive: true });
    cpSync(join(folder, file), join(publicDir, file));
  }
}

/** While developing: a file added to, changed in or removed from a site's public folder shows up without a restart. */
export function watchPublic(): void {
  let pending: NodeJS.Timeout | undefined;
  for (const folder of sources()) {
    try {
      watch(folder, { recursive: true }, () => {
        clearTimeout(pending);
        pending = setTimeout(() => {
          try {
            buildPublic();
          } catch (error) {
            console.error(error instanceof Error ? error.message : error);
          }
        }, 200);
      });
    } catch {
      // No file watching here: restart the dev server after changing a static file.
    }
  }
}
