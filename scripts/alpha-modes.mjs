// Draws the Khronos AlphaBlendModeTest model with ScenegraphLayer's PBR and flat lighting, with
// the default image decode and with premultiplyAlpha 'none', on WebGL and WebGPU. Saves one
// picture per combination and prints the raw canvas RGBA at named points of the panels.
// The write-up is issues/gltf-alpha-modes.md.
//
//   npm run alpha-modes -- --out <dir>                 on upstream/current/<repo>
//   npm run alpha-modes -- --out <dir> --luma <dir>    another luma.gl checkout (--deck, --loaders likewise)

import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {LIBRARIES, ROOT} from './aliases.mjs';
import {loadCase} from './cases.mjs';
import {freePort} from './server.mjs';

/** The case that supplies the model, camera and environment. */
const CASE_ID = 'deck-webgpu-model-depth-state';
/** Canvas points, in pixels from the top left of the 800 by 400 picture. */
const POINTS = {
  opaqueTop: [140, 140],
  opaqueMiddle: [140, 200],
  opaqueBottom: [140, 262],
  blendTop: [275, 140],
  blendMiddle: [275, 200],
  cutoffAboveCut: [410, 140],
  cutoffBelowCut: [410, 230],
  wall: [600, 115]
};
/** Page parameters of each combination. */
const COMBINATIONS = {
  pbr: 'lighting=pbr',
  'pbr-straight-decode': 'lighting=pbr&premultiplyAlpha=none',
  flat: 'lighting=flat',
  'flat-straight-decode': 'lighting=flat&premultiplyAlpha=none'
};

const flags = {};
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) flags[args[i].slice(2)] = args[++i];
if (!flags.out) {
  console.error('usage: npm run alpha-modes -- --out <dir> [--deck <dir>] [--luma <dir>] [--loaders <dir>]');
  process.exit(1);
}
const OUT = resolve(flags.out);
const roots = Object.fromEntries(LIBRARIES.map(({repo}) => [repo, resolve(flags[repo.replace('.gl', '')] ?? resolve(ROOT, 'upstream/current', repo))]));
for (const [repo, dir] of Object.entries(roots)) {
  if (!existsSync(dir)) {
    console.error(`${repo}: ${dir} does not exist`);
    process.exit(1);
  }
}
const c = loadCase(CASE_ID);

const port = await freePort();
const env = {...process.env, QA_PORT: String(port)};
delete env.QA_BUILD;
for (const {repo, env: name} of LIBRARIES) env[name] = roots[repo];
const vite = spawn(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--config', resolve(ROOT, 'vite.config.mjs')], {cwd: ROOT, env, stdio: 'ignore'});
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 150; i++) {
  try {
    if ((await fetch(url)).ok) break;
  } catch {
    // not listening yet
  }
  await new Promise(r => setTimeout(r, 200));
}

// A throwaway profile, removed on exit.
const profileDir = mkdtempSync(resolve(tmpdir(), 'gltf-rendering-qa-chrome-alpha-'));
process.on('exit', () => rmSync(profileDir, {recursive: true, force: true}));
const browser = await puppeteer.launch({
  executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  userDataDir: profileDir,
  args: ['--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', '--hide-scrollbars']
});
mkdirSync(OUT, {recursive: true});
const rows = [];
try {
  for (const [name, query] of Object.entries(COMBINATIONS)) {
    for (const backend of c.backends) {
      const page = await browser.newPage();
      await page.setViewport({width: c.size[0] + 40, height: c.size[1] + 120, deviceScaleFactor: 1});
      await page.goto(`${url}?case=${CASE_ID}&backend=${backend}&variant=after&${query}`, {waitUntil: 'load'});
      await page.waitForFunction(() => window.qa && window.qa.state !== 'loading', {timeout: 60000, polling: 100});
      const row = await page.evaluate(points => {
        if (window.qa.state !== 'ready') return {state: window.qa.state, error: window.qa.error};
        const dataUrl = window.qa.capture();
        // Copy the canvas to read its pixels before the page composites them over its background.
        const canvas = document.querySelector('canvas');
        const copy = document.createElement('canvas');
        [copy.width, copy.height] = [canvas.width, canvas.height];
        const context = copy.getContext('2d');
        context.drawImage(canvas, 0, 0);
        const pixels = {};
        for (const [point, [x, y]] of Object.entries(points)) pixels[point] = Array.from(context.getImageData(x, y, 1, 1).data);
        return {state: 'ready', dataUrl, pixels};
      }, POINTS);
      if (row.dataUrl) writeFileSync(resolve(OUT, `${name}-${backend}.png`), Buffer.from(row.dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
      delete row.dataUrl;
      rows.push({combination: name, backend, ...row});
      console.log(JSON.stringify(rows.at(-1)));
      await page.close();
    }
  }
} finally {
  await browser.close();
  vite.kill('SIGTERM');
}
writeFileSync(resolve(OUT, 'summary.json'), JSON.stringify({roots, rows}, null, 2));
