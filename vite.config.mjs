// One Vite server serves one set of library roots. scripts/serve.mjs and scripts/qa.mjs set
// QA_DECK_ROOT, QA_LUMA_ROOT and QA_LOADERS_ROOT (absolute paths) and QA_BUILD (what the page
// is running, as JSON); without them the page runs against the master checkouts.

import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {defineConfig} from 'vite';
import {LIBRARIES, ROOT, libraryAliases, masterRoots} from './scripts/aliases.mjs';

const defaults = masterRoots();
const roots = Object.fromEntries(LIBRARIES.map(({repo, env}) => [repo, resolve(process.env[env] || defaults[repo])]));
const {aliases} = libraryAliases(roots);
const build = process.env.QA_BUILD ? JSON.parse(process.env.QA_BUILD) : {variant: null, case: null, roots};
// Pre-bundled npm dependencies are cached per root set, so two servers never share a cache.
const rootsHash = createHash('sha1').update(JSON.stringify(roots)).digest('hex').slice(0, 10);

export default defineConfig({
  root: ROOT,
  resolve: {
    alias: [
      ...aliases,
      // The page reads the Draco decoder files from the loaders.gl checkout in use.
      {find: /^qa-loaders-root\//, replacement: roots['loaders.gl'] + '/'}
    ],
    extensions: ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.json'],
    dedupe: ['apache-arrow']
  },
  define: {__QA_BUILD__: JSON.stringify(build)},
  cacheDir: resolve(ROOT, 'node_modules/.vite', rootsHash),
  worker: {format: 'es'},
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: Number(process.env.QA_PORT) || 5190,
    strictPort: Boolean(process.env.QA_PORT),
    fs: {allow: [ROOT]},
    // No file watcher: without fsevents it polls the checkouts with stat() at about two cores per
    // server, which disturbs timings, and an edit under src/ or cases/ would reload pages in the
    // middle of a run. A server serves the files as they were when first requested; restart
    // `npm run serve` after editing.
    watch: null
  }
});
