// Recreates models/glTF-Sample-Assets: a partial (blob:none), shallow, sparse checkout of
// KhronosGroup/glTF-Sample-Assets at the commit in versions.json, with only the model
// folders listed there. Each folder keeps its README, LICENSE, metadata and screenshot.
//
//   npm run models            # clone, or update the folder list of an existing checkout
//
// To add a model: append its folder name to versions.json "models.folders" and rerun.

import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ROOT} from './aliases.mjs';

const versions = JSON.parse(readFileSync(resolve(ROOT, 'versions.json'), 'utf8'));
const {repository, commit, folders} = versions.models;
const dir = resolve(ROOT, 'models', 'glTF-Sample-Assets');
const git = (...args) => execFileSync('git', args, {cwd: dir, stdio: ['ignore', 'pipe', 'inherit']}).toString().trim();

if (!existsSync(resolve(dir, '.git'))) {
  mkdirSync(dir, {recursive: true});
  git('init', '--quiet');
  git('remote', 'add', 'origin', repository);
  git('config', 'remote.origin.promisor', 'true');
  git('config', 'remote.origin.partialclonefilter', 'blob:none');
}
git('sparse-checkout', 'set', '--cone', ...folders.map(name => `Models/${name}`));
const hasCommit = (() => {
  try {
    git('cat-file', '-e', `${commit}^{commit}`);
    return true;
  } catch {
    return false;
  }
})();
if (!hasCommit) git('fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', commit);
// Also populates the folders just added to the sparse set (blobs are fetched on demand).
git('checkout', '--quiet', '--detach', commit);
const missing = folders.filter(name => !existsSync(resolve(dir, 'Models', name)));
if (missing.length) throw new Error(`models: not in the repository at ${commit.slice(0, 7)}: ${missing.join(', ')}`);
console.log(`models: ${folders.length} folders at ${commit.slice(0, 7)} in ${dir.replace(ROOT + '/', '')}`);
