// Renders each case before (master) and after (its qa/<case-id> branch) on each backend it
// lists, and writes the evidence to results/<case-id>/:
//
//   <backend>-before.png, <backend>-after.png   the canvas, composited over the case background
//   <backend>-diff.png                          ImageMagick's difference highlight
//   <backend>-sheet.png                         before | after, captioned with branch and commit
//   <backend>-*-crop.png, <backend>-sheet-crop.png   the same for the case's crop rectangle
//   <backend>-reference-sheet.png               before | after | the case's `reference` image
//   backends-<variant>-sheet.png                webgl | webgpu, with `compareBackends`
//   result.json                                RMSE, commits, browser, GPU, page diagnostics
//
//   npm run qa                                  every case
//   npm run qa -- --case <id> [--case <id2>]    some cases
//   npm run qa -- --case <id> --backend webgpu  one backend
//   npm run qa -- --headed                      a visible Chrome window instead of headless
//
// Chrome is the installed /Applications/Google Chrome.app, driven by puppeteer-core with a
// throwaway profile. Each variant gets its own Vite server (scripts/server.mjs); nothing in
// upstream/ is checked out or changed, except that a missing qa/ worktree is created.

import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {ROOT} from './aliases.mjs';
import {VARIANTS, listCaseIds, loadCase} from './cases.mjs';
import {startServer} from './server.mjs';

const CHROME = process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** Flags: no first-run UI, and a fixed colour profile so captures do not depend on the display. */
const CHROME_ARGS = ['--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', '--hide-scrollbars'];
const FONT = ['/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf'].find(existsSync);

const argv = process.argv.slice(2);
const values = name => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]] : []));
const caseIds = values('case').length ? values('case') : listCaseIds();
const onlyBackends = values('backend');
const headed = argv.includes('--headed');

function magick(args) {
  const {status, stdout, stderr, error} = spawnSync('magick', args, {encoding: 'utf8'});
  if (error) throw error;
  // `magick compare` exits 0 for similar and 1 for different images, with its metric on stderr.
  if (status !== 0 && !(args[0] === 'compare' && status === 1)) throw new Error(`magick ${args.join(' ')}:\n${stderr}`);
  return stdout + stderr;
}

/** Normalised RMSE (0..1) between two images, and writes the difference image when `diffPath` is given. */
function rmse(a, b, diffPath) {
  const out = magick(['compare', '-metric', 'RMSE', a, b, diffPath ?? 'null:']);
  const match = /\(([\d.e+-]+)\)/.exec(out);
  if (!match) throw new Error(`could not read RMSE from: ${out}`);
  return Number(match[1]);
}

/** Cuts the rectangle out, then enlarges it `scale` times without smoothing (pixel edges stay visible). */
function crop(src, dst, [x, y, w, h], scale = 1) {
  magick([src, '-crop', `${w}x${h}+${x}+${y}`, '+repage', ...(scale > 1 ? ['-filter', 'point', '-resize', `${scale * 100}%`] : []), dst]);
}

/** before | after side by side, each with a caption bar. */
function sheet(beforePng, afterPng, captions, dst) {
  const font = FONT ? ['-font', FONT] : [];
  const panel = (png, caption) => ['(', png, '-background', '#ffffff', '-fill', '#1a1a1a', ...font, '-pointsize', '15', '-gravity', 'north', '-splice', '0x30', '-annotate', '+0+7', caption, ')'];
  magick([...panel(beforePng, captions[0]), ...panel(afterPng, captions[1]), '-background', '#ffffff', '-splice', '0x0', '+append', '-bordercolor', '#ffffff', '-border', '6', dst]);
}

/** Any number of images side by side, each resized to `height` pixels high, with a caption bar. */
function strip(pngs, captions, height, dst) {
  const font = FONT ? ['-font', FONT] : [];
  const panel = (png, caption) => ['(', png, '-resize', `x${height}`, '-background', '#ffffff', '-fill', '#1a1a1a', ...font, '-pointsize', '15', '-gravity', 'north', '-splice', '0x30', '-annotate', '+0+7', caption, ')'];
  magick([...pngs.flatMap((png, i) => panel(png, captions[i])), '-background', '#ffffff', '+append', '-bordercolor', '#ffffff', '-border', '6', dst]);
}

async function capture(browser, url, size) {
  const page = await browser.newPage();
  const consoleLines = [];
  page.on('console', message => consoleLines.push(`${message.type()}: ${message.text()}`.slice(0, 2000)));
  page.on('pageerror', error => consoleLines.push(`pageerror: ${error.message}`.slice(0, 2000)));
  try {
    await page.setViewport({width: size[0] + 40, height: size[1] + 120, deviceScaleFactor: 1});
    await page.goto(url, {waitUntil: 'load'});
    try {
      await page.waitForFunction(() => window.qa && window.qa.state !== 'loading', {timeout: Number(process.env.QA_TIMEOUT_MS) || 120_000, polling: 100});
    } catch (error) {
      const partial = await page.evaluate(() => window.qa && {info: window.qa.info, errors: window.qa.errors}).catch(() => null);
      return {state: 'timeout', error: `${error.message} (the page never reported ready or error)`, ...partial, console: consoleLines};
    }
    const state = await page.evaluate(() => ({state: window.qa.state, error: window.qa.error, info: window.qa.info, errors: window.qa.errors}));
    if (state.state !== 'ready') return {...state, console: consoleLines};
    const dataUrl = await page.evaluate(() => window.qa.capture());
    const environment = await page.evaluate(async () => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      const adapter = navigator.gpu ? await navigator.gpu.requestAdapter() : null;
      return {
        webglRenderer: gl ? gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : null,
        webgpuAdapter: adapter ? {vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, isFallbackAdapter: adapter.info?.isFallbackAdapter} : null,
        userAgent: navigator.userAgent
      };
    });
    return {...state, png: Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'), environment, console: consoleLines};
  } finally {
    await page.close();
  }
}

const short = checkout => `${checkout.branch} ${checkout.commit.slice(0, 9)}${checkout.dirty ? ' (dirty)' : ''}`;

async function runCase(browser, c) {
  const outDir = resolve(ROOT, 'results', c.id);
  mkdirSync(outDir, {recursive: true});
  const backends = c.backends.filter(b => !onlyBackends.length || onlyBackends.includes(b));
  const servers = {};
  const result = {
    case: c.id,
    title: c.title,
    repo: c.repo,
    model: c.model,
    review: c.review,
    generatedAt: new Date().toISOString(),
    browser: {version: await browser.version(), mode: headed ? 'headed' : 'headless', args: CHROME_ARGS},
    variants: {},
    backends: {}
  };
  // An observation case (`"branch": null`) has no fix to compare: only master ("before") is drawn.
  const variants = c.branch === null ? ['before'] : VARIANTS;
  const caption = (variant, backend) => `${variant}: ${c.repo} ${short(result.variants[variant][c.repo])} (${backend})`;
  const filesByBackend = {};
  try {
    for (const variant of variants) {
      servers[variant] = await startServer(c, variant);
      result.variants[variant] = servers[variant].checkouts;
    }
    for (const backend of backends) {
      const entry = (result.backends[backend] = {});
      const files = (filesByBackend[backend] = {});
      for (const variant of variants) {
        const url = `${servers[variant].url}?case=${encodeURIComponent(c.id)}&backend=${backend}&variant=${variant}`;
        const shot = await capture(browser, url, c.size);
        const {png, ...record} = shot;
        entry[variant] = {url, ...record};
        if (shot.state !== 'ready') {
          console.error(`  ${backend} ${variant}: ${shot.state}: ${shot.error}`);
          continue;
        }
        if (shot.info?.device?.type && shot.info.device.type !== backend) {
          entry[variant].state = 'error';
          entry[variant].error = `asked for ${backend}, got a ${shot.info.device.type} device`;
          console.error(`  ${backend} ${variant}: ${entry[variant].error}`);
          continue;
        }
        files[variant] = join(outDir, `${backend}-${variant}.png`);
        writeFileSync(files[variant], png);
        entry[variant].png = files[variant].replace(ROOT + '/', '');
        if (record.errors?.length) console.warn(`  ${backend} ${variant}: ${record.errors.length} console/WebGPU message(s), see result.json`);
      }
      if (c.reference && files.before) {
        // The model's own reference image (a Khronos screenshot), scaled to the canvas height.
        const shown = variants.filter(v => files[v]);
        const referencePng = resolve(ROOT, 'models/glTF-Sample-Assets/Models', c.model.split('/')[0], c.reference);
        strip([...shown.map(v => files[v]), referencePng], [...shown.map(v => caption(v, backend)), `reference: ${c.model.split('/')[0]}/${c.reference}`], c.size[1], join(outDir, `${backend}-reference-sheet.png`));
      }
      if (c.branch === null) {
        if (files.before) console.log(`  ${backend}: observation (master only)`);
        continue;
      }
      if (!files.before || !files.after) continue;
      entry.rmse = rmse(files.before, files.after, join(outDir, `${backend}-diff.png`));
      const captions = [`before: ${c.repo} ${short(result.variants.before[c.repo])} (${backend})`, `after: ${c.repo} ${short(result.variants.after[c.repo])} (${backend})`];
      sheet(files.before, files.after, captions, join(outDir, `${backend}-sheet.png`));
      if (c.crop) {
        const cropped = Object.fromEntries(VARIANTS.map(v => [v, join(outDir, `${backend}-${v}-crop.png`)]));
        for (const v of VARIANTS) crop(files[v], cropped[v], c.crop, c.cropScale);
        entry.rmseCrop = rmse(cropped.before, cropped.after);
        sheet(cropped.before, cropped.after, captions, join(outDir, `${backend}-sheet-crop.png`));
      }
      console.log(`  ${backend}: RMSE ${entry.rmse.toFixed(5)}${entry.rmseCrop !== undefined ? `, crop ${entry.rmseCrop.toFixed(5)}` : ''}`);
    }
    if (c.compareBackends && filesByBackend.webgl && filesByBackend.webgpu) {
      // How far the two backends are apart, before and after: for fixes that bring one in line with the other.
      result.rmseBackends = {};
      for (const variant of variants) {
        const [webgl, webgpu] = [filesByBackend.webgl[variant], filesByBackend.webgpu[variant]];
        if (!webgl || !webgpu) continue;
        result.rmseBackends[variant] = rmse(webgl, webgpu);
        sheet(webgl, webgpu, [caption(variant, 'webgl'), caption(variant, 'webgpu')], join(outDir, `backends-${variant}-sheet.png`));
      }
      console.log(`  webgl vs webgpu: ${Object.entries(result.rmseBackends).map(([v, value]) => `${v} RMSE ${value.toFixed(5)}`).join(', ')}`);
    }
  } finally {
    await Promise.all(Object.values(servers).map(s => s.stop()));
    writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  }
  return result;
}

const cases = caseIds.map(loadCase);
const profile = mkdtempSync(join(tmpdir(), 'gltf-rendering-qa-chrome-'));
const browser = await puppeteer.launch({executablePath: CHROME, headless: !headed, userDataDir: profile, args: CHROME_ARGS, defaultViewport: null});
let failed = 0;
try {
  for (const c of cases) {
    console.log(`${c.id} (${c.repo}, ${c.model})`);
    const result = await runCase(browser, c);
    for (const [backend, entry] of Object.entries(result.backends)) {
      if (c.branch === null ? !entry.before?.png : entry.rmse === undefined) {
        failed++;
        console.error(`  ${backend}: no comparison (see results/${c.id}/result.json)`);
      }
    }
  }
} finally {
  await browser.close();
  rmSync(profile, {recursive: true, force: true});
}
process.exit(failed ? 1 : 0);
