// Draw time of the outdoor scene on WebGL: the median of forced redraws, each ended by a one pixel
// read so the GPU has finished. Run it once per library root to compare a fix with master.
//   npm run scene:time -- "look=sky,sun"
//   QA_LUMA_ROOT=$PWD/upstream/qa/<case-id> npm run scene:time -- "look=sky,sun"
// Prints milliseconds per frame at 1920x1080 for the low view. WebGPU is not timed.

import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {ROOT} from './aliases.mjs';
import {freePort} from './server.mjs';

const query = process.argv[2] ?? 'look=sky,sun';
const FRAMES = 120;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = await freePort();
const vite = spawn(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--config', resolve(ROOT, 'vite.config.mjs')], {cwd: ROOT, env: {...process.env, QA_PORT: String(port)}, stdio: 'ignore'});
const base = `http://127.0.0.1:${port}/scene.html`;
for (let i = 0; i < 120; i++) {
  if (await fetch(base).then(r => r.ok, () => false)) break;
  await sleep(250);
}
const browser = await puppeteer.launch({
  executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-first-run', '--force-color-profile=srgb', '--hide-scrollbars', '--window-size=1920,1080'],
  defaultViewport: {width: 1920, height: 1080, deviceScaleFactor: 1}
});
try {
  const page = await browser.newPage();
  await page.goto(`${base}?view=low&${query}`, {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => window.__scene?.backend(), {timeout: 120000});
  for (let i = 0, calm = 0; i < 240 && calm < 6; i++) {
    await sleep(250);
    calm = (await page.evaluate(() => window.__scene.tilesLoaded())) ? calm + 1 : 0;
  }
  await sleep(1000);
  const times = await page.evaluate(frames => {
    const {deck} = window.__scene;
    const gl = deck.device.gl;
    const pixel = new Uint8Array(4);
    const result = [];
    for (let i = 0; i < frames + 20; i++) {
      const start = performance.now();
      deck.redraw('time');
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (i >= 20) result.push(performance.now() - start);
    }
    return result.sort((a, b) => a - b);
  }, FRAMES);
  const at = share => times[Math.floor((times.length - 1) * share)].toFixed(2);
  console.log(`${query}: median ${at(0.5)} ms, 10th to 90th percentile ${at(0.1)} to ${at(0.9)} ms, ${FRAMES} frames`);
} finally {
  await browser.close();
  vite.kill('SIGTERM');
}
