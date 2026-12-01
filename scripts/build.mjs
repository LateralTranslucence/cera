// Builds the package into dist/: JavaScript and type definitions from src/
// (tsconfig.build.json), plus the admin's stylesheet and the site styles
// (src/styles: dist/site.css, compiled, and the SCSS itself in dist/styles).
// `--watch` rebuilds on change, for working on the package and the example
// site together.
import { spawn } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const watching = process.argv.includes('--watch');
const assets = ['admin/admin.css'];
// npm links the compiler here (TypeScript 7 ships it as a native binary).
const tsc = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

function copyAssets() {
  for (const asset of assets) {
    mkdirSync(dirname(join(root, 'dist', asset)), { recursive: true });
    copyFileSync(join(root, 'src', asset), join(root, 'dist', asset));
  }
}

/** The site styles: compiled to dist/site.css, and the SCSS copied for sites that use Sass. */
function buildStyles() {
  const css = sass.compile(join(root, 'src', 'styles', 'site.scss'), { style: 'expanded' }).css;
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist', 'site.css'), `${css}\n`);
  cpSync(join(root, 'src', 'styles'), join(root, 'dist', 'styles'), { recursive: true });
}

/**
 * TypeScript rewrites relative ".ts" imports to ".js" in JavaScript but not in
 * type definitions. Rewrite those too, so any consumer's TypeScript resolves
 * them (to the matching .d.ts), whatever its settings.
 */
function rewriteDeclarations(directory = join(root, 'dist')) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rewriteDeclarations(path);
    else if (entry.name.endsWith('.d.ts')) {
      const text = readFileSync(path, 'utf8');
      const rewritten = text.replace(/((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+?)\.tsx?(['"])/g, '$1$2.js$3');
      if (rewritten !== text) writeFileSync(path, rewritten);
    }
  }
}

rmSync(join(root, 'dist'), { recursive: true, force: true });
copyAssets();
buildStyles();
const compiler = spawn(tsc, ['-p', join(root, 'tsconfig.build.json'), ...(watching ? ['--watch', '--preserveWatchOutput'] : [])], { stdio: 'inherit' });

if (watching) {
  for (const asset of assets) watch(join(root, 'src', asset), () => copyAssets());
  watch(join(root, 'src', 'styles'), { recursive: true }, () => {
    try {
      buildStyles();
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
    }
  });
  // In watch mode the declarations keep ".ts" imports, which this repo's example resolves (allowImportingTsExtensions).
} else {
  compiler.on('exit', (code) => {
    if (code === 0) rewriteDeclarations();
    process.exit(code ?? 1);
  });
}
