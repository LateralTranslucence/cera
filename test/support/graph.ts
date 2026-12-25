// What a module of the package brings with it at run time, as Next counts it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(repo, 'src');

/**
 * The modules a file loads at run time, followed through the package's own
 * relative imports, dynamic `import()`s included (Next lists those in a
 * route's client manifest too): imports of types only are left out, as
 * TypeScript leaves them out of the JavaScript.
 */
export function runtimeGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const statements = source.matchAll(/^(import|export)\s+([^;]*?)\s*from\s*['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gms);
    for (const [, , clause, fromPath, bare, dynamic] of statements) {
      const target = fromPath ?? bare ?? dynamic!;
      if (!target.startsWith('.')) continue;
      if (clause !== undefined) {
        if (/^type\b/.test(clause)) continue;
        // `{ type A, type B }` with nothing else is erased too.
        const braced = clause.match(/^\{([^}]*)\}$/);
        if (braced && braced[1]!.split(',').map((part) => part.trim()).filter(Boolean).every((part) => part.startsWith('type '))) continue;
      }
      const path = resolve(dirname(file), target);
      assert.ok(existsSync(path), `${relative(repo, file)} imports ${target}, which isn't there`);
      visit(path);
    }
  };
  visit(entry);
  return seen;
}

/** The files under src/ that `entry` (a path under src/) loads, relative to src/. */
export function loadedBy(entry: string): string[] {
  return [...runtimeGraph(join(src, entry))].map((file) => relative(src, file));
}

/** Which of those files are client components ('use client'). */
export function clientModules(files: readonly string[]): string[] {
  return files.filter((file) => /^\s*['"]use client['"]/.test(readFileSync(join(src, file), 'utf8')));
}
