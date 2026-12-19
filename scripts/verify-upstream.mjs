// Renders every case once on one set of library checkouts and compares each picture with the
// stored before and after renders in results/, which were drawn on the baseline commits in
// versions.json. It answers whether newer upstream commits changed what the cases draw, without
// touching results/.
//
//   npm run verify -- --out <dir>                      every case, on upstream/current/<repo> (versions.json `libraries`)
//   npm run verify -- --out <dir> --set baseline       on upstream/<repo>, the baseline commits (no fixes applied)
//   npm run verify -- --out <dir> --set verify         on upstream/verify/<repo>, checkouts you made by hand
//   npm run verify -- --out <dir> <case id> ...        some cases
//   npm run verify -- --out <dir> --deck <dir>         another deck.gl checkout (--luma, --loaders likewise)
//   npm run verify -- --out <dir> --against <dir>      also compare with an earlier run's pictures
//
// Checkouts must sit inside this project (under upstream/) so that their imports resolve to
// this project's node_modules. The timing cases are skipped. Each line printed, and
// <out>/summary.json, has the RMSE against the stored before and after renders: near 0 against
// "after" means the fix is in the checkout, near 0 against "before" means the defect is still there.

import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {LIBRARIES, ROOT} from './aliases.mjs';
import {listCaseIds, loadCase} from './cases.mjs';
import {freePort} from './server.mjs';

const args = process.argv.slice(2);
const flags = {};
const only = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) flags[args[i].slice(2)] = args[++i];
  else only.push(args[i]);
}
if (!flags.out) {
  console.error('usage: npm run verify -- --out <dir> [--deck <dir>] [--luma <dir>] [--loaders <dir>] [--against <dir>] [case id ...]');
  process.exit(1);
}
const OUT = resolve(flags.out);
const SETS = {current: 'upstream/current', baseline: 'upstream', verify: 'upstream/verify'};
const set = flags.set ?? 'current';
if (!SETS[set]) {
  console.error(`--set must be one of ${Object.keys(SETS).join(', ')}`);
  process.exit(1);
}
const roots = Object.fromEntries(LIBRARIES.map(({repo}) => [repo, resolve(flags[repo.replace('.gl', '')] ?? resolve(ROOT, SETS[set], repo))]));
for (const [repo, dir] of Object.entries(roots)) {
  if (!existsSync(dir)) {
    console.error(`${repo}: ${dir} does not exist`);
    process.exit(1);
  }
}

const port = await freePort();
const env = {...process.env, QA_PORT: String(port)};
delete env.QA_BUILD;
for (const {repo, env: name} of LIBRARIES) env[name] = roots[repo];
const vite = spawn(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--config', resolve(ROOT, 'vite.config.mjs')], {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
let viteOutput = '';
vite.stdout.on('data', chunk => (viteOutput += chunk));
vite.stderr.on('data', chunk => (viteOutput += chunk));
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 150; i++) {
  try {
    if ((await fetch(url)).ok) break;
  } catch {
    // not listening yet
  }
  await new Promise(r => setTimeout(r, 200));
}

const rmse = (a, b) => {
  const r = spawnSync('magick', ['compare', '-metric', 'RMSE', a, b, 'null:'], {encoding: 'utf8'});
  const m = /\(([\d.e+-]+)\)/.exec(r.stdout + r.stderr);
  return m ? Number(m[1]) : null;
};

const cases = listCaseIds()
  .filter(id => !only.length || only.includes(id))
  // The uniform upload and draw cost cases are about time, and their pictures say nothing new.
  .filter(id => !/^luma-(upload-changed-uniforms|draw-cost)/.test(id))
  .map(loadCase);
// A throwaway profile, removed on exit: each one is about 200 MB.
const profileDir = mkdtempSync(resolve(tmpdir(), 'gltf-rendering-qa-chrome-verify-'));
process.on('exit', () => rmSync(profileDir, {recursive: true, force: true}));
const browser = await puppeteer.launch({
  executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  userDataDir: profileDir,
  args: ['--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', '--hide-scrollbars']
});
mkdirSync(OUT, {recursive: true});
const rows = [];
for (const c of cases) {
  for (const backend of c.backends) {
    const row = {id: c.id, backend};
    const page = await browser.newPage();
    const lines = [];
    page.on('console', m => ['error', 'warn'].includes(m.type()) && lines.push(`${m.type()}: ${m.text()}`.slice(0, 400)));
    page.on('pageerror', e => lines.push(`pageerror: ${e.message}`.slice(0, 400)));
    try {
      await page.setViewport({width: c.size[0] + 40, height: c.size[1] + 120, deviceScaleFactor: 1});
      await page.goto(`${url}?case=${c.id}&backend=${backend}&variant=after`, {waitUntil: 'load'});
      await page.waitForFunction(() => window.qa && window.qa.state !== 'loading', {timeout: 60000, polling: 100});
      const s = await page.evaluate(() => ({state: window.qa.state, error: window.qa.error, device: window.qa.info?.device?.type, errors: window.qa.errors}));
      Object.assign(row, {state: s.state, error: s.error, device: s.device, errors: (s.errors ?? []).slice(0, 5)});
      if (s.state === 'ready') {
        const dataUrl = await page.evaluate(() => window.qa.capture());
        mkdirSync(resolve(OUT, c.id), {recursive: true});
        const png = resolve(OUT, c.id, `${backend}.png`);
        writeFileSync(png, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
        const earlier = flags.against && resolve(flags.against, c.id, `${backend}.png`);
        if (earlier && existsSync(earlier)) row.against = rmse(earlier, png);
        for (const variant of ['before', 'after']) {
          const stored = resolve(ROOT, 'results', c.id, `${backend}-${variant}.png`);
          if (existsSync(stored)) row[variant] = rmse(stored, png);
        }
      }
    } catch (e) {
      row.state = 'exception';
      row.error = String(e.message).slice(0, 400);
    } finally {
      await page.close();
    }
    row.console = lines.slice(0, 5);
    rows.push(row);
    console.log(JSON.stringify(row));
    writeFileSync(resolve(OUT, 'summary.json'), JSON.stringify(rows, null, 1));
  }
}
await browser.close();
vite.kill('SIGTERM');
writeFileSync(resolve(OUT, 'vite.log'), viteOutput);
