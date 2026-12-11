// Stills of the outdoor scene (scene.html), one per name and look query, for each view.
//   npm run scene:stills -- tuned="look=sky,sun,haze" webgpu="backend=webgpu&look=sky,sun,haze"
//   npm run scene:stills                 the six stills behind issues/scene-atmosphere
//   --views=low,high                     which cameras (default both); ground is the first-person view
//   --at=1.5,4                           stills this many seconds after the tileset root arrives,
//                                        as <name>-<view>-<seconds>s.jpg, before the settled one
// Writes scene-stills/<name>-<view>.jpg, which git ignores. Page errors print without URLs.

import {spawn} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {ROOT} from './aliases.mjs';
import {freePort} from './server.mjs';

const DEFAULTS = {
  default: 'look=sky,haze&skyExposure=1',
  tuned: 'look=sky,sun,haze',
  nohaze: 'look=sky,sun',
  late: 'look=sky,sun,haze&sunHour=3.5',
  clouds: 'look=sky,sun,haze,clouds',
  webgpu: 'backend=webgpu&look=sky,sun,haze'
};
const OUT = resolve(ROOT, 'scene-stills');
const [W, H] = [1920, 1080];
const args = process.argv.slice(2);
const views = (args.find(a => a.startsWith('--views='))?.split('=')[1] ?? 'low,high').split(',');
const at = (args.find(a => a.startsWith('--at='))?.split('=')[1] ?? '').split(',').filter(Boolean).map(Number);
const named = args.filter(a => !a.startsWith('--')).map(a => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]);
const shots = named.length ? named : Object.entries(DEFAULTS);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const scrub = text => String(text).replace(/https?:\/\/\S+/g, '<url>').slice(0, 300);

mkdirSync(OUT, {recursive: true});
const port = await freePort();
const vite = spawn(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--config', resolve(ROOT, 'vite.config.mjs')], {
  cwd: ROOT,
  env: {...process.env, QA_PORT: String(port)},
  stdio: 'ignore'
});
const base = `http://127.0.0.1:${port}/scene.html`;
for (let i = 0; i < 120; i++) {
  if (await fetch(base).then(r => r.ok, () => false)) break;
  await sleep(250);
}

const browser = await puppeteer.launch({
  executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', '--hide-scrollbars', '--enable-unsafe-webgpu', `--window-size=${W},${H}`],
  defaultViewport: {width: W, height: H, deviceScaleFactor: 1}
});
let failed = false;
try {
  for (const [name, query] of shots) {
    for (const view of views) {
      const page = await browser.newPage();
      const errors = new Set();
      page.on('pageerror', e => errors.add(scrub(e.message)));
      await page.goto(`${base}?view=${view}&${query}`, {waitUntil: 'domcontentloaded'});
      await page.waitForFunction(() => window.__scene?.backend(), {timeout: Number(process.env.QA_TIMEOUT_MS) || 120000});
      if (at.length) {
        // Stills while the tiles arrive, with the coarse stand-ins drawn at that moment.
        await page.waitForFunction(() => window.__scene.tilesStarted(), {timeout: 120000, polling: 50});
        const start = Date.now();
        for (const seconds of at) {
          await sleep(Math.max(0, seconds * 1000 - (Date.now() - start)));
          writeFileSync(resolve(OUT, `${name}-${view}-${seconds}s.jpg`), await page.screenshot({type: 'jpeg', quality: 90}));
          console.log(`${name}-${view}-${seconds}s`, JSON.stringify(await page.evaluate(() => ({coarse: window.__scene.coarse().slice(0, 4), selectedWithin100mByDepth: window.__scene.nearDepths()}))));
        }
      }
      // Wait until the tiles of this view have been loaded for six checks in a row.
      for (let i = 0, calm = 0; i < 240 && calm < 6; i++) {
        await sleep(250);
        calm = (await page.evaluate(() => window.__scene.tilesLoaded())) ? calm + 1 : 0;
      }
      await sleep(500);
      const state = await page.evaluate(() => ({backend: window.__scene.backend(), errors: window.__scene.errors}));
      state.errors.forEach(e => errors.add(scrub(e)));
      const wanted = query.includes('backend=webgpu') ? 'webgpu' : 'webgl';
      if (state.backend !== wanted) {
        failed = true;
        errors.add(`asked for ${wanted}, got ${state.backend}`);
      }
      writeFileSync(resolve(OUT, `${name}-${view}.jpg`), await page.screenshot({type: 'jpeg', quality: 90}));
      console.log(`${name}-${view}`, state.backend, errors.size ? [...errors].slice(0, 6) : 'no page errors');
      if (view === 'ground') {
        // The parents drawn in place of children the camera cannot see, and the ground height.
        const report = await page.evaluate(() => ({stuck: window.__scene.stuck().filter(tile => tile.distanceM < 1000), groundZ: [0.5, 0.7, 0.9].map(f => window.__scene.groundZ(innerWidth / 2, innerHeight * f))}));
        console.log(`${name}-${view}`, JSON.stringify(report));
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
  vite.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
