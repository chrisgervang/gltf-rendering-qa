// Case files (cases/<id>.json) and the library roots each variant of a case runs against.
//
// before: every library at its master checkout, upstream/<repo>, unless the case names a
//         `before` branch in its repo (for a fix stacked on another fix), or a `base` branch
//         for another repo (a fix in that repo the case needs in both variants).
// after:  the same, except the case's repo, which runs from the worktree of its branch,
//         upstream/qa/<branch without "qa/">. Worktrees are created if they are missing.
// Only the case's repo differs between before and after.

import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {LIBRARIES, ROOT, masterRoots} from './aliases.mjs';

export const CASES_DIR = resolve(ROOT, 'cases');
export const BACKENDS = ['webgl', 'webgpu'];
export const VARIANTS = ['before', 'after'];

const git = (cwd, ...args) => execFileSync('git', args, {cwd, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();

export function listCaseIds() {
  return readdirSync(CASES_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => f.replace(/\.json$/, ''))
    .sort();
}

/** Reads and checks one case file. Throws with every problem found. */
export function loadCase(id) {
  const path = resolve(CASES_DIR, `${id}.json`);
  if (!existsSync(path)) throw new Error(`case ${id}: ${path} does not exist (cases: ${listCaseIds().join(', ')})`);
  const c = JSON.parse(readFileSync(path, 'utf8'));
  const problems = [];
  if (c.id !== id) problems.push(`id is "${c.id}", file name says "${id}"`);
  for (const key of ['title', 'repo', 'model', 'camera', 'backends', 'review']) {
    if (c[key] === undefined) problems.push(`missing "${key}"`);
  }
  if (c.repo && !LIBRARIES.some(l => l.repo === c.repo)) problems.push(`repo must be one of ${LIBRARIES.map(l => l.repo).join(', ')}`);
  if (c.backends && (!Array.isArray(c.backends) || !c.backends.length || c.backends.some(b => !BACKENDS.includes(b)))) {
    problems.push(`backends must be a non-empty list of ${BACKENDS.join(', ')}`);
  }
  if (c.camera && !['orbit', 'map', 'globe', 'first-person', 'orthographic'].includes(c.camera.view)) problems.push('camera.view must be "orbit", "map", "globe", "first-person" or "orthographic"');
  if (c.model && !existsSync(resolve(ROOT, 'models/glTF-Sample-Assets/Models', c.model))) {
    problems.push(`model ${c.model} is not under models/glTF-Sample-Assets/Models (run npm run models, or add its folder to versions.json)`);
  }
  if (c.crop && !(Array.isArray(c.crop) && c.crop.length === 4)) problems.push('crop must be [x, y, width, height]');
  if (c.cropScale !== undefined && !(Number.isInteger(c.cropScale) && c.cropScale >= 1)) problems.push('cropScale must be an integer of 1 or more');
  if (c.recordFrames !== undefined && !(Number.isInteger(c.recordFrames) && c.recordFrames >= 1)) problems.push('recordFrames must be an integer of 1 or more');
  const pick = c.changeAfterSettle?.pick;
  if (pick && !(Number.isFinite(pick.x) && Number.isFinite(pick.y))) problems.push('changeAfterSettle.pick needs numbers x and y');
  if (c.reference !== undefined && !(c.model && existsSync(resolve(ROOT, 'models/glTF-Sample-Assets/Models', c.model.split('/')[0], c.reference)))) {
    problems.push(`reference ${c.reference} is not in the model's folder`);
  }
  for (const repo of Object.keys(c.base ?? {})) {
    if (repo === c.repo) problems.push(`base cannot name the case's own repo (${repo}); use "before"`);
    else if (!LIBRARIES.some(l => l.repo === repo)) problems.push(`base names an unknown repo ${repo}`);
  }
  if (problems.length) throw new Error(`case ${id}:\n  ${problems.join('\n  ')}`);
  return {branch: `qa/${id}`, before: 'master', base: {}, size: [800, 600], ...c};
}

/** The checkout of `branch` in `repo`: the master clone for master, else its worktree (created if missing). */
export function checkoutFor(repo, branch) {
  const clone = resolve(ROOT, 'upstream', repo);
  if (branch === 'master') return clone;
  if (!branch.startsWith('qa/')) throw new Error(`branch ${branch}: case branches are named qa/<name>`);
  const worktree = resolve(ROOT, 'upstream', 'qa', branch.slice(3));
  if (!existsSync(worktree)) {
    git(clone, 'rev-parse', '--verify', `refs/heads/${branch}`); // throws when the branch is missing
    git(clone, 'worktree', 'add', '--quiet', worktree, branch);
  }
  const head = git(worktree, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (head !== branch) throw new Error(`${worktree} has ${head} checked out, expected ${branch}`);
  return worktree;
}

/** Commit, branch and dirty state of one checkout, for the result record. */
export function describeCheckout(dir) {
  return {
    path: dir.replace(ROOT + '/', ''),
    branch: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'),
    commit: git(dir, 'rev-parse', 'HEAD'),
    dirty: git(dir, 'status', '--porcelain').length > 0
  };
}

/** {roots, checkouts} for one variant of a case: the directory and state of each library. */
export function rootsForVariant(caseOrId, variant) {
  const c = typeof caseOrId === 'string' ? loadCase(caseOrId) : caseOrId;
  if (!VARIANTS.includes(variant)) throw new Error(`variant must be one of ${VARIANTS.join(', ')}`);
  if (variant === 'after' && c.branch === null) throw new Error(`case ${c.id} is an observation case ("branch": null): it has no after variant`);
  const roots = masterRoots();
  for (const [repo, branch] of Object.entries(c.base ?? {})) roots[repo] = checkoutFor(repo, branch);
  roots[c.repo] = checkoutFor(c.repo, variant === 'after' ? c.branch : c.before);
  const checkouts = Object.fromEntries(Object.entries(roots).map(([repo, dir]) => [repo, describeCheckout(dir)]));
  return {roots, checkouts};
}
