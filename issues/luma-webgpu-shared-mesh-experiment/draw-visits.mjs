// Minimal experiment for issues/luma-webgpu-shared-mesh.md: what is drawn when deck.gl's
// ScenegraphLayer draws one luma.gl Model from several glTF nodes in one render pass.
//
//   node issues/luma-webgpu-shared-mesh-experiment/draw-visits.mjs <backend> <mode>
//
// backend: webgl | webgpu. mode:
//   all   - draw as usual
//   first - draw each model only at its first visit in a render pass (skip the later visits)
//   last  - draw each model only at its last visit in a render pass (skip the earlier ones)
//
// It serves luma.gl, deck.gl and loaders.gl master (the "before" of case luma-webgpu-shared-mesh),
// wraps GPUVectorModel.prototype.draw in the page, prints every draw of a model that is drawn
// more than once in a pass (with the translation and determinant of the node transform it was
// given) and writes <backend>-<mode>.png next to this file.

import {writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';
import {loadCase} from '../../scripts/cases.mjs';
import {startServer} from '../../scripts/server.mjs';

const [backend = 'webgpu', mode = 'all'] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const c = loadCase('luma-webgpu-shared-mesh');
const server = await startServer(c, 'before');
const browser = await puppeteer.launch({
  executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', '--hide-scrollbars']
});
try {
  const page = await browser.newPage();
  await page.setViewport({width: c.size[0] + 40, height: c.size[1] + 120, deviceScaleFactor: 1});
  await page.goto(`${server.url}?case=${c.id}&backend=${backend}&variant=before`, {waitUntil: 'load'});
  await page.waitForFunction(() => window.qa && window.qa.state !== 'loading', {timeout: 120000, polling: 100});
  const result = await page.evaluate(async mode => {
    if (window.qa.state !== 'ready') return {error: window.qa.error};
    // The page imports luma.gl from source; importing the same URL returns the same module.
    const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/model/gpu-vector-model.ts'));
    const {GPUVectorModel} = await import(url);
    const original = GPUVectorModel.prototype.draw;
    const modelIds = new Map();
    const visits = new Map(); // render pass -> Map(model -> visits so far)
    const totals = new Map(); // model -> visits per pass, learnt in a first frame
    const draws = [];
    GPUVectorModel.prototype.draw = function (renderPass, options) {
      if (!modelIds.has(this)) modelIds.set(this, modelIds.size + 1);
      const perPass = visits.get(renderPass) ?? new Map();
      visits.set(renderPass, perPass);
      const visit = (perPass.get(this) ?? 0) + 1;
      perPass.set(this, visit);
      const m = this.shaderInputs.getUniformValues().scenegraph?.sceneModelMatrix;
      const determinant = m ? m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) : NaN;
      const total = totals.get(this) ?? 1;
      const skip = (mode === 'first' && visit > 1) || (mode === 'last' && visit < total);
      draws.push({model: modelIds.get(this), renderPass, visit, total, translation: m ? [m[12], m[13], m[14]].map(v => Math.round(v * 100) / 100) : null, determinant: Math.round(determinant * 100) / 100, drawn: !skip});
      return skip ? true : original.call(this, renderPass, options);
    };
    window.qa.capture();
    for (const perPass of visits.values()) for (const [model, n] of perPass) totals.set(model, Math.max(totals.get(model) ?? 0, n));
    draws.length = 0;
    visits.clear();
    const png = window.qa.capture();
    GPUVectorModel.prototype.draw = original;
    const repeated = draws.filter(d => d.total > 1).map(({renderPass, ...d}) => d);
    return {png, drawCount: draws.length, repeated, device: window.qa.info.device?.type};
  }, mode);
  if (result.error) throw new Error(result.error);
  const out = join(here, `${backend}-${mode}.png`);
  writeFileSync(out, Buffer.from(result.png.replace(/^data:image\/png;base64,/, ''), 'base64'));
  console.log(`${result.device}, mode ${mode}: ${result.drawCount} draws in the captured frame; models drawn more than once in the pass:`);
  for (const d of result.repeated) {
    console.log(`  model #${d.model} visit ${d.visit}/${d.total}: node translation ${JSON.stringify(d.translation)}, determinant ${d.determinant}, ${d.drawn ? 'drawn' : 'skipped'}`);
  }
  console.log(`wrote ${out.replace(process.cwd() + '/', '')}`);
} finally {
  await browser.close();
  await server.stop();
}
