// Recreates upstream/: partial (blob:none), shallow, sparse clones of deck.gl, luma.gl and
// loaders.gl (modules/ only, without test data) in two sets:
//
// - upstream/<repo>: the baseline commits in versions.json (`baseline`, the initial master of
//   2026-11-30), with one branch per case, qa/<case-id>, cut from that commit with
//   patches/<repo>/<case-id>.patch applied. Each branch is checked out in its own worktree,
//   upstream/qa/<case-id>, so the baseline checkouts never change branch and cases can run side
//   by side. results/ was rendered on these, and npm run qa still renders them.
// - upstream/current/<repo>: the current upstream commits in versions.json (`libraries`), which
//   npm run verify renders by default. No branches are cut from these.
//
//   npm run upstream                  # clone what is missing, create missing branches
//   npm run upstream -- --check       # report state only, change nothing
//
// Existing clones and branches are left alone; the script reports when a clone's HEAD is not
// the commit in versions.json, or a branch's diff no longer matches its patch file.

import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {ROOT} from './aliases.mjs';

const versions = JSON.parse(readFileSync(resolve(ROOT, 'versions.json'), 'utf8'));
const checkOnly = process.argv.includes('--check');
// Top-level files (each module's tsconfig extends the root one) and modules/, without test data.
const SPARSE = ['/*', '!/*/', '/modules/', '!/modules/*/test/'];

const run = (cwd, args, options = {}) =>
  execFileSync('git', args, {cwd, stdio: ['ignore', 'pipe', 'pipe'], ...options}).toString().trim();

/** Whether applying the patch file to `base` gives the same tree as `branch` (a scratch index, nothing checked out). */
function branchMatchesPatch(dir, base, branch, patchPath) {
  const index = resolve(dir, '.git', `qa-check-${process.pid}.index`);
  // A plain write-tree checks that every blob in the index exists, which in a partial clone
  // downloads the whole tree (website and examples included). The patched files are checked out.
  const env = {...process.env, GIT_INDEX_FILE: index, GIT_NO_LAZY_FETCH: '1'};
  try {
    run(dir, ['read-tree', base], {env});
    run(dir, ['apply', '--cached', patchPath], {env});
    return run(dir, ['write-tree', '--missing-ok'], {env}) === run(dir, ['rev-parse', `${branch}^{tree}`]);
  } catch {
    return false;
  } finally {
    rmSync(index, {force: true});
  }
}

/** Name and email from the first `From:` header of a patch, used as committer so it matches the author. */
function patchAuthor(patchText) {
  const match = /^From: (.+) <([^>]+)>$/m.exec(patchText);
  return match ? {name: match[1], email: match[2]} : {name: 'gltf-rendering-qa', email: 'noreply@example.invalid'};
}

/** A shallow, sparse clone of `repository` at `commit` in `dir`, unless one is there already. Returns false in --check mode when missing. */
function ensureClone(label, dir, repository, commit) {
  if (!existsSync(resolve(dir, '.git'))) {
    if (checkOnly) {
      console.log(`${label}: missing`);
      return false;
    }
    mkdirSync(dir, {recursive: true});
    run(dir, ['init', '--quiet']);
    run(dir, ['remote', 'add', 'origin', repository]);
    run(dir, ['config', 'remote.origin.promisor', 'true']);
    run(dir, ['config', 'remote.origin.partialclonefilter', 'blob:none']);
    run(dir, ['sparse-checkout', 'set', '--no-cone', ...SPARSE]);
    run(dir, ['fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', commit]);
    run(dir, ['checkout', '--quiet', '-B', 'master', commit]);
    console.log(`${label}: cloned at ${commit.slice(0, 9)}`);
  }
  const head = run(dir, ['rev-parse', 'HEAD']);
  if (head !== commit) {
    console.warn(`${label}: HEAD is ${head.slice(0, 9)}, versions.json says ${commit.slice(0, 9)}; left alone`);
  } else {
    console.log(`${label}: at ${commit.slice(0, 9)}`);
  }
  return true;
}

for (const [repo, {repository, commit, ref}] of Object.entries(versions.libraries)) {
  ensureClone(`current/${repo} (${ref ?? 'commit'})`, resolve(ROOT, 'upstream', 'current', repo), repository, commit);
}

for (const [repo, {repository, commit}] of Object.entries(versions.baseline.libraries)) {
  const dir = resolve(ROOT, 'upstream', repo);
  if (!ensureClone(`${repo} (baseline ${versions.baseline.name})`, dir, repository, commit)) continue;

  const patchDir = resolve(ROOT, 'patches', repo);
  const patches = existsSync(patchDir) ? readdirSync(patchDir).filter(f => f.endsWith('.patch')).sort() : [];
  for (const file of patches) {
    const id = file.replace(/\.patch$/, '');
    const branch = `qa/${id}`;
    const worktree = resolve(ROOT, 'upstream', 'qa', id);
    const patchPath = resolve(patchDir, file);
    const patchText = readFileSync(patchPath, 'utf8');
    const exists = (() => {
      try {
        run(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
        return true;
      } catch {
        return false;
      }
    })();
    if (exists) {
      const same = branchMatchesPatch(dir, commit, branch, patchPath);
      if (!existsSync(worktree) && !checkOnly) run(dir, ['worktree', 'add', '--quiet', worktree, branch]);
      console.log(`  ${branch}: exists${same ? '' : ' (its diff from master differs from the patch file)'}`);
      continue;
    }
    if (checkOnly) {
      console.log(`  ${branch}: missing`);
      continue;
    }
    run(dir, ['worktree', 'add', '--quiet', '-b', branch, worktree, commit]);
    const {name, email} = patchAuthor(patchText);
    try {
      run(worktree, ['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'am', '--quiet', '--3way', '--committer-date-is-author-date', patchPath]);
      console.log(`  ${branch}: created`);
    } catch (error) {
      // `git am` can fail before it starts a session, and then there is nothing to abort.
      try {
        run(worktree, ['am', '--abort']);
      } catch {
        // nothing in progress
      }
      console.warn(`  ${branch}: ${file} does not apply on ${commit.slice(0, 9)}; branch left at master\n${error.stderr ?? error}`);
    }
  }
}
