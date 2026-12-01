// Vite aliases that resolve every published @deck.gl/*, @luma.gl/* and @loaders.gl/*
// entry point to TypeScript source in a library checkout: <root>/modules/<pkg>/src.
//
// The table is generated from each package.json `exports` map, because subpaths do not
// always mirror src/ (for example @loaders.gl/scene/gltf). Never install these packages
// from npm: a second copy of their classes breaks instanceof checks across the libraries.
//
//   node scripts/aliases.mjs                 # print the table for the master checkouts
//   node scripts/aliases.mjs --case <id>     # the same for a case's "after" roots

import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The three libraries, the npm scope of their packages and the env var that overrides a root. */
export const LIBRARIES = [
  {repo: 'deck.gl', scope: '@deck.gl', env: 'QA_DECK_ROOT'},
  {repo: 'luma.gl', scope: '@luma.gl', env: 'QA_LUMA_ROOT'},
  {repo: 'loaders.gl', scope: '@loaders.gl', env: 'QA_LOADERS_ROOT'}
];

/** The master checkout of each library. */
export function masterRoots() {
  return Object.fromEntries(LIBRARIES.map(({repo}) => [repo, resolve(ROOT, 'upstream', repo)]));
}

/** `./dist/a/b.js` -> the first existing `src/a/b.ts`, `.tsx`, `.js`, `.mjs`, or undefined. */
function sourceFor(moduleDir, distTarget) {
  if (!distTarget.startsWith('./dist/')) return undefined;
  const stem = resolve(moduleDir, distTarget.replace('./dist/', './src/').replace(/\.(c|m)?js$/, ''));
  for (const ext of ['.ts', '.tsx', '.js', '.mjs', '']) {
    const candidate = stem + ext;
    if (existsSync(candidate) && (ext !== '' || /\.\w+$/.test(stem))) return candidate;
  }
  return undefined;
}

function pickTarget(conditions) {
  if (typeof conditions === 'string') return conditions;
  if (!conditions || typeof conditions !== 'object') return undefined;
  return conditions.browser ?? conditions.import ?? conditions.default;
}

const escape = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/**
 * Returns {aliases, missing} for the given roots ({'deck.gl': dir, ...}): exact-match
 * RegExp aliases, one per exported subpath, and the exports that have no source file.
 */
export function libraryAliases(roots = masterRoots()) {
  const aliases = [];
  const missing = [];
  for (const {repo, scope} of LIBRARIES) {
    const modulesDir = resolve(roots[repo], 'modules');
    if (!existsSync(modulesDir)) throw new Error(`aliases: ${modulesDir} is missing (run npm run upstream)`);
    for (const dir of readdirSync(modulesDir)) {
      const moduleDir = resolve(modulesDir, dir);
      const manifestPath = resolve(moduleDir, 'package.json');
      if (!existsSync(manifestPath)) continue;
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (!manifest.name?.startsWith(scope + '/')) continue;
      for (const [subpath, conditions] of Object.entries(manifest.exports ?? {})) {
        if (!subpath.startsWith('.')) continue;
        const target = pickTarget(conditions);
        if (typeof target !== 'string') continue;
        const specifier = manifest.name + subpath.slice(1);
        if (subpath.includes('*')) {
          // './_internal/*' -> './dist/x/*.js': alias to the extensionless source path and
          // let Vite try resolve.extensions.
          const stem = target.replace('./dist/', './src/').replace(/\.(c|m)?js$/, '');
          if (!target.startsWith('./dist/') || !existsSync(dirname(resolve(moduleDir, stem)))) {
            missing.push(`${specifier} -> ${target}`);
            continue;
          }
          const find = new RegExp(`^${specifier.split('*').map(escape).join('(.+)')}$`);
          aliases.push({find, replacement: resolve(moduleDir, stem).split('*').join('$1')});
          continue;
        }
        const source = sourceFor(moduleDir, target);
        if (!source) {
          missing.push(`${specifier} -> ${target}`);
          continue;
        }
        aliases.push({find: new RegExp(`^${escape(specifier)}$`), replacement: source});
      }
    }
  }
  return {aliases, missing};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {rootsForVariant} = await import('./cases.mjs');
  const caseFlag = process.argv.indexOf('--case');
  const roots = caseFlag > 0 ? rootsForVariant(process.argv[caseFlag + 1], 'after').roots : masterRoots();
  const {aliases, missing} = libraryAliases(roots);
  for (const a of aliases) console.log(String(a.find).padEnd(64), a.replacement.replace(ROOT + '/', ''));
  console.log(`\n${aliases.length} aliases, ${missing.length} exports without a source file:`);
  for (const m of missing) console.log('  ' + m);
}
