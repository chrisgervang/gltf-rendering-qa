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
//   frames/<backend>-<variant>/NNN.png         the settle frames `recordFrames` kept, not tracked
//
//   npm run qa                                  every case
//   npm run qa -- --case <id> [--case <id2>]    some cases
//   npm run qa -- --case <id> --backend webgpu  one backend
//   npm run qa -- --headed                      a visible Chrome window instead of headless
//   npm run qa -- --case <id> --measure         also time the case's `measure` (timing.json)
//   npm run qa -- --case <id> --measure --rounds 1   override the case's number of timing rounds
//
// Chrome is the installed /Applications/Google Chrome.app, driven by puppeteer-core with a
// throwaway profile. Each variant gets its own Vite server (scripts/server.mjs); nothing in
// upstream/ is checked out or changed, except that a missing qa/ worktree is created.

import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {cpus, loadavg, tmpdir} from 'node:os';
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
const measure = argv.includes('--measure');
const roundsOverride = Number(values('rounds')[0]) || undefined;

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

async function capture(browser, url, size, recordRequests) {
  const page = await browser.newPage();
  const consoleLines = [];
  page.on('console', message => consoleLines.push(`${message.type()}: ${message.text()}`.slice(0, 2000)));
  page.on('pageerror', error => consoleLines.push(`pageerror: ${error.message}`.slice(0, 2000)));
  const requests = recordRequests === undefined ? undefined : await watchRequests(page, url, recordRequests);
  const withRequests = record => (requests ? {...record, requests} : record);
  try {
    await page.setViewport({width: size[0] + 40, height: size[1] + 120, deviceScaleFactor: 1});
    await page.goto(url, {waitUntil: 'load'});
    try {
      await page.waitForFunction(() => window.qa && window.qa.state !== 'loading', {timeout: Number(process.env.QA_TIMEOUT_MS) || 120_000, polling: 100});
    } catch (error) {
      const partial = await page.evaluate(() => window.qa && {info: window.qa.info, errors: window.qa.errors}).catch(() => null);
      return withRequests({state: 'timeout', error: `${error.message} (the page never reported ready or error)`, ...partial, console: consoleLines});
    }
    const state = await page.evaluate(() => ({state: window.qa.state, error: window.qa.error, info: window.qa.info, errors: window.qa.errors}));
    if (state.state !== 'ready') return withRequests({...state, console: consoleLines});
    const dataUrl = await page.evaluate(() => window.qa.capture());
    const frames = (await page.evaluate(() => window.qa.frames)).map(pngOf);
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
    return withRequests({...state, png: pngOf(dataUrl), frames, environment, console: consoleLines});
  } finally {
    await page.close();
  }
}

const pngOf = dataUrl => Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');

/**
 * recordRequests: blocks and records every request the page makes to another host (so nothing
 * off this machine is fetched or run), and records this server's requests whose URL matches
 * `pattern` or that fail or return an error status. Returns the live list.
 */
async function watchRequests(page, pageUrl, pattern) {
  const origin = new URL(pageUrl).origin;
  const matches = new RegExp(pattern);
  const requests = [];
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (/^(data|blob):/.test(url) || url.startsWith(origin + '/')) {
      request.continue();
      return;
    }
    requests.push({url, type: request.resourceType(), outcome: 'blocked: not this server'});
    request.abort('blockedbyclient');
  });
  page.on('requestfinished', request => {
    const url = request.url();
    const status = request.response()?.status();
    if (url.startsWith(origin + '/') && (matches.test(url) || status >= 400)) requests.push({url: url.slice(origin.length), type: request.resourceType(), status});
  });
  page.on('requestfailed', request => {
    const url = request.url();
    if (url.startsWith(origin + '/')) requests.push({url: url.slice(origin.length), type: request.resourceType(), outcome: `failed: ${request.failure()?.errorText}`});
  });
  return requests;
}

/**
 * Loads the page and runs window.qa.measure() (forced redraws, main-thread ms per frame). With
 * `profile`, the V8 sampling profiler (Chrome DevTools Profiler domain) runs around the measurement.
 */
async function measurePage(browser, url, size, profile) {
  const page = await browser.newPage();
  try {
    await page.setViewport({width: size[0] + 40, height: size[1] + 120, deviceScaleFactor: 1});
    await page.goto(url, {waitUntil: 'load'});
    await page.waitForFunction(() => window.qa && window.qa.state !== 'loading', {timeout: Number(process.env.QA_TIMEOUT_MS) || 120_000, polling: 100});
    const state = await page.evaluate(() => ({state: window.qa.state, error: window.qa.error, device: window.qa.info.device?.type}));
    if (state.state !== 'ready') return {error: `${state.state}: ${state.error}`};
    let session;
    if (profile) {
      session = await page.createCDPSession();
      await session.send('Profiler.enable');
      await session.send('Profiler.setSamplingInterval', {interval: PROFILE_INTERVAL_US});
      await session.send('Profiler.start');
    }
    const times = await page.evaluate(() => window.qa.measure());
    const result = {device: state.device, ...times};
    if (session) result.cpuProfile = (await session.send('Profiler.stop')).profile;
    return result;
  } finally {
    await page.close();
  }
}

const PROFILE_INTERVAL_US = 100;

/**
 * Self and inclusive time per function from V8 CPU profiles, counting only samples taken inside
 * deck.gl's Deck.redraw (the forced redraws). `fileOf(url)` turns a script URL into
 * {repo, file}; functions are keyed by name, file and line of the served (transformed) script.
 */
function summarizeProfiles(profiles, fileOf, top = 25) {
  const functions = new Map();
  let redrawMs = 0;
  let sampledMs = 0;
  for (const profile of profiles) {
    const byId = new Map(profile.nodes.map(node => [node.id, node]));
    const parent = new Map();
    for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
    const keyOf = new Map();
    for (const node of profile.nodes) {
      const {functionName, url, lineNumber} = node.callFrame;
      const {repo, file} = fileOf(url);
      const name = functionName || '(anonymous)';
      const key = `${name} ${file}:${lineNumber + 1}`;
      if (!functions.has(key)) functions.set(key, {function: name, repo, file, line: url ? lineNumber + 1 : undefined, selfMs: 0, totalMs: 0});
      keyOf.set(node.id, key);
    }
    const isRedraw = node => node.callFrame.functionName === 'redraw' && /deck\.gl\/modules\/core\/src\/lib\/deck\.ts$/.test(fileOf(node.callFrame.url).file);
    for (let i = 0; i < profile.samples.length; i++) {
      const ms = (profile.timeDeltas[i + 1] ?? 0) / 1000;
      sampledMs += ms;
      const stack = [];
      let underRedraw = false;
      for (let id = profile.samples[i]; id !== undefined; id = parent.get(id)) {
        stack.push(id);
        if (isRedraw(byId.get(id))) underRedraw = true;
      }
      if (!underRedraw) continue;
      redrawMs += ms;
      functions.get(keyOf.get(stack[0])).selfMs += ms;
      for (const key of new Set(stack.map(id => keyOf.get(id)))) functions.get(key).totalMs += ms;
    }
  }
  const round = x => Math.round(x * 100) / 100;
  const rows = [...functions.values()].map(f => ({...f, selfMs: round(f.selfMs), selfPct: round((100 * f.selfMs) / redrawMs), totalMs: round(f.totalMs), totalPct: round((100 * f.totalMs) / redrawMs)}));
  const byRepoSelf = {};
  for (const f of functions.values()) byRepoSelf[f.repo] = round((byRepoSelf[f.repo] ?? 0) + f.selfMs);
  const library = rows.filter(f => ['deck.gl', 'luma.gl'].includes(f.repo));
  return {
    profiles: profiles.length,
    samplingIntervalUs: PROFILE_INTERVAL_US,
    sampledMs: round(sampledMs),
    redrawMs: round(redrawMs),
    selfMsByRepo: byRepoSelf,
    topSelf: rows.filter(f => f.selfMs > 0).sort((a, b) => b.selfMs - a.selfMs).slice(0, top),
    topSelfDeckLuma: library.filter(f => f.selfMs > 0).sort((a, b) => b.selfMs - a.selfMs).slice(0, top),
    topInclusiveDeckLuma: library.sort((a, b) => b.totalMs - a.totalMs).slice(0, top)
  };
}

/** Other runs of this project that would disturb a timing: runners, and headless Chromes with this project's profile prefix. */
function otherQaActivity(ownProfile) {
  const {stdout} = spawnSync('ps', ['-Ao', 'pid=,args='], {encoding: 'utf8'});
  return stdout
    .split('\n')
    .map(line => line.trim())
    .filter(line => {
      const [pid, exe, script] = line.split(/\s+/);
      if (Number(pid) === process.pid) return false;
      if (/(^|\/)node$/.test(exe) && /(^|\/)scripts\/qa\.mjs$/.test(script ?? '')) return true;
      return /--user-data-dir=\S*gltf-rendering-qa-chrome-/.test(line) && !line.includes(ownProfile) && !/--type=/.test(line);
    })
    .map(line => line.slice(0, 160));
}

/** Median, spread and per-round medians of each variant's frame times, and the after/before ratio of the medians. */
function summarizeRounds(rounds, variants) {
  const median = xs => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const round = x => Math.round(x * 1000) / 1000;
  const summary = {};
  for (const variant of variants) {
    const ok = rounds.map(r => r[variant]).filter(m => m && !m.error);
    if (!ok.length) continue;
    const roundMedians = ok.map(m => m.ms.median);
    const pooled = ok.flatMap(m => m.samples).sort((a, b) => a - b);
    const at = q => pooled[Math.round(q * (pooled.length - 1))];
    summary[variant] = {
      rounds: ok.length,
      framesPerRound: ok[0].frames,
      drawsPerFrame: ok[0].drawsPerFrame,
      medianOfRoundMedians: round(median(roundMedians)),
      roundMedians,
      pooled: {median: round(median(pooled)), p25: round(at(0.25)), p75: round(at(0.75)), min: round(pooled[0]), max: round(pooled[pooled.length - 1])}
    };
  }
  if (summary.before && summary.after) summary.afterOverBefore = round(summary.after.medianOfRoundMedians / summary.before.medianOfRoundMedians);
  return summary;
}

/**
 * --measure: for each backend, `rounds` rounds of before then after (interleaved), each in a
 * fresh page, written to results/<id>/timing.json; with `profile`, also a CPU profile summary
 * and the last round's raw profile per variant (<backend>-<variant>.cpuprofile). Refuses to start
 * while another run of this project is going.
 */
async function runTiming(browser, c, servers, variants, backends, result, outDir) {
  const spec = c.measure;
  const rounds = roundsOverride ?? spec.rounds ?? 5;
  const other = otherQaActivity(profileDir);
  if (other.length) {
    console.error(`  timing not taken: another run of this project is going:\n    ${other.join('\n    ')}`);
    return false;
  }
  const round2 = x => Math.round(x * 100) / 100;
  const checkoutPaths = Object.values(result.variants).flatMap(checkouts => Object.entries(checkouts).map(([repo, {path}]) => [path, repo]));
  const fileOf = url => {
    if (!url) return {repo: 'native', file: ''};
    let path;
    try {
      const {pathname} = new URL(url);
      path = decodeURIComponent(pathname.startsWith('/@fs/') ? pathname.slice(4) : resolve(ROOT, '.' + pathname));
    } catch {
      return {repo: 'other', file: url};
    }
    const rel = path.startsWith(ROOT + '/') ? path.slice(ROOT.length + 1) : path;
    const match = checkoutPaths.find(([prefix]) => rel.startsWith(prefix + '/'));
    if (match) return {repo: match[1], file: match[1] + rel.slice(match[0].length)};
    if (rel.includes('node_modules/.vite/')) return {repo: 'npm', file: rel.replace(/^.*node_modules\/\.vite\/[^/]+\/deps\//, 'deps/')};
    return {repo: 'other', file: rel};
  };
  const timing = {
    case: c.id,
    title: c.title,
    model: c.model,
    generatedAt: new Date().toISOString(),
    browser: result.browser,
    machine: {cpus: cpus().length, cpu: cpus()[0]?.model, loadavgAtStart: loadavg().map(round2)},
    spec: {rounds, ...spec},
    variants: result.variants,
    backends: {}
  };
  for (const backend of backends) {
    const entry = (timing.backends[backend] = {rounds: []});
    const profiles = Object.fromEntries(variants.map(v => [v, []]));
    for (let r = 0; r < rounds; r++) {
      const row = {loadavgBefore: loadavg().map(round2), otherQaActivity: otherQaActivity(profileDir)};
      for (const variant of variants) {
        const url = `${servers[variant].url}?case=${encodeURIComponent(c.id)}&backend=${backend}&variant=${variant}`;
        const m = await measurePage(browser, url, c.size, spec.profile).catch(error => ({error: error.message}));
        if (m.cpuProfile) profiles[variant].push(m.cpuProfile);
        delete m.cpuProfile;
        if (m.device && m.device !== backend) m.error = `asked for ${backend}, got a ${m.device} device`;
        row[variant] = m;
        console.log(`  ${backend} timing ${r + 1}/${rounds} ${variant}: ${m.error ?? `median ${m.ms.median} ms (p25 ${m.ms.p25}, p75 ${m.ms.p75}), ${m.drawsPerFrame} draws/frame, ${m.otherRedraws} other redraws`}`);
      }
      row.loadavgAfter = loadavg().map(round2);
      entry.rounds.push(row);
    }
    entry.summary = summarizeRounds(entry.rounds, variants);
    const s = entry.summary;
    console.log(`  ${backend} timing: ${variants.map(v => s[v] && `${v} ${s[v].medianOfRoundMedians} ms (rounds ${Math.min(...s[v].roundMedians)}-${Math.max(...s[v].roundMedians)})`).join(', ')}${s.afterOverBefore ? `, after/before ${s.afterOverBefore}` : ''}`);
    if (spec.profile) {
      entry.profile = {};
      for (const v of variants) {
        if (!profiles[v].length) continue;
        entry.profile[v] = summarizeProfiles(profiles[v], fileOf);
        writeFileSync(join(outDir, `${backend}-${v}.cpuprofile`), withoutLocalPaths(JSON.stringify(profiles[v].at(-1))));
      }
    }
  }
  timing.machine.loadavgAtEnd = loadavg().map(round2);
  writeFileSync(join(outDir, 'timing.json'), withoutLocalPaths(JSON.stringify(timing, null, 2)) + '\n');
  return true;
}

/** Replaces this checkout's absolute path (plain and URL-encoded, as in puppeteer's script URLs) with ".". */
function withoutLocalPaths(text) {
  return text.split(encodeURIComponent(ROOT)).join('.').split(ROOT).join('.');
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
        const shot = await capture(browser, url, c.size, c.recordRequests);
        const {png, frames, ...record} = shot;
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
        if (frames.length) {
          // recordFrames: the kept settle frames, numbered in drawing order. Not tracked by git.
          const dir = join(outDir, 'frames', `${backend}-${variant}`);
          rmSync(dir, {recursive: true, force: true});
          mkdirSync(dir, {recursive: true});
          frames.forEach((frame, i) => writeFileSync(join(dir, `${String(i).padStart(3, '0')}.png`), frame));
          entry[variant].frames = dir.replace(ROOT + '/', '');
        }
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
    if (c.measure && !measure) console.log('  timing: skipped (pass --measure)');
    if (c.measure && measure) result.timingTaken = await runTiming(browser, c, servers, variants, backends, result, outDir);
  } finally {
    await Promise.all(Object.values(servers).map(s => s.stop()));
    writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  }
  return result;
}

const cases = caseIds.map(loadCase);
const profileDir = mkdtempSync(join(tmpdir(), 'gltf-rendering-qa-chrome-'));
const browser = await puppeteer.launch({executablePath: CHROME, headless: !headed, userDataDir: profileDir, args: CHROME_ARGS, defaultViewport: null});
let failed = 0;
try {
  for (const c of cases) {
    console.log(`${c.id} (${c.repo}, ${c.model})`);
    const result = await runCase(browser, c);
    for (const [backend, entry] of Object.entries(result.backends)) {
      // expectError: an observation case whose finding is that the page fails or never settles (no image).
      if (c.expectError && c.branch === null && ['error', 'timeout'].includes(entry.before?.state)) {
        console.log(`  ${backend}: failed as the case expects (expectError)`);
        continue;
      }
      if (c.branch === null ? !entry.before?.png : entry.rmse === undefined) {
        failed++;
        console.error(`  ${backend}: no comparison (see results/${c.id}/result.json)`);
      }
    }
    if (result.timingTaken === false) failed++;
  }
} finally {
  await browser.close();
  rmSync(profileDir, {recursive: true, force: true});
}
process.exit(failed ? 1 : 0);
