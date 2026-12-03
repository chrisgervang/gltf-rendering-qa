// Measures and composes the before and after animation of a depth pick on WebGPU, for deck.gl
// pull request 11436. It reads the frames that the case deck-webgpu-shadow-pass-parameters-pick
// recorded, so run that case first:
//
//   npm run qa -- --case deck-webgpu-shadow-pass-parameters-pick
//   node issues/deck-webgpu-shadow-pass-parameters-check/animation.mjs
//
// It writes animation-before-after.gif and output.txt next to this file. The measurements use the
// recorded PNG frames, not the GIF. RMSE is the root-mean-square difference of the 8-bit RGBA values,
// alpha 255 everywhere, normalized to 0..1, as `magick compare -metric RMSE` reports it in
// result.json.

import {execFileSync} from 'node:child_process';
import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CASE = 'deck-webgpu-shadow-pass-parameters-pick';
const BACKEND = 'webgpu';
const FPS = 10;
const GIF = join(HERE, 'animation-before-after.gif');
const FONT = '/System/Library/Fonts/Supplemental/Arial.ttf';
const BOLD = '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
/** A channel that moved by more than this many 8-bit levels counts the pixel as changed. */
const CHANGED_LEVELS = 2;

const c = JSON.parse(readFileSync(join(ROOT, 'cases', `${CASE}.json`), 'utf8'));
const result = JSON.parse(readFileSync(join(ROOT, 'results', CASE, 'result.json'), 'utf8'));
const runs = result.backends[BACKEND];
const [width, height] = c.size;
const frameCount = runs.before.info.recordedFrames.kept;
/** Index of the first frame drawn after the pick. recordFrames is 1, so frames are not skipped. */
const pickFrame = runs.before.info.changedAfterSettle.afterSettleFrames;
const {x: pickX, y: pickY} = c.changeAfterSettle.pick;
for (const variant of ['before', 'after']) {
  const {pick} = runs[variant].info.changedAfterSettle;
  if (pick.layer !== 'extra-0') throw new Error(`${variant}: the pick found ${pick.layer}, not the AlphaBlendModeTest layer`);
  if (runs[variant].info.recordedFrames.kept !== frameCount) throw new Error(`${variant}: another frame count`);
}

const framePath = (variant, i) => join(ROOT, 'results', CASE, 'frames', `${BACKEND}-${variant}`, `${String(i).padStart(3, '0')}.png`);
const rgba = (png, [x, y, w, h]) => execFileSync('magick', [png, '-crop', `${w}x${h}+${x}+${y}`, '+repage', '-depth', '8', 'rgba:-'], {maxBuffer: 1 << 26});

function rmse(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum / a.length) / 255;
}

function changedPixels(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > CHANGED_LEVELS) n++;
  }
  return n;
}

const f = x => (Number.isInteger(x) ? String(x) : x.toFixed(4));
const range = values => `${f(Math.min(...values))} to ${f(Math.max(...values))}`;
const regions = {'Blend panel': c.crop, 'whole frame': [0, 0, width, height]};
const lines = [
  `case ${CASE}, ${BACKEND}, ${frameCount} frames per variant, the pick ran before frame ${pickFrame + 1} of ${frameCount}`,
  `pick at (${pickX}, ${pickY}): layer ${runs.before.info.changedAfterSettle.pick.layer} in both variants, coordinate ${JSON.stringify(runs.before.info.changedAfterSettle.pick.coordinate)}`,
  ...['before', 'after'].map(v => `${v}: ${Object.entries(result.variants[v]).map(([repo, {branch, commit}]) => `${repo} ${branch} ${commit.slice(0, 9)}`).join(', ')}`),
  ...['before', 'after'].map(v => `${v}: blend of the AlphaBlendModeTest models at creation ${JSON.stringify(runs[v].info.extraLayers[0].modelsAtCreation.blend)}, after the last frame ${JSON.stringify(runs[v].info.extraLayers[0].modelsAfterDraw.blend)}`),
  `changed pixel: a channel moved by more than ${CHANGED_LEVELS} of 255`
];
for (const [name, rect] of Object.entries(regions)) {
  const frames = Object.fromEntries(['before', 'after'].map(v => [v, Array.from({length: frameCount}, (_, i) => rgba(framePath(v, i), rect))]));
  const pixels = rect[2] * rect[3];
  const prePick = Array.from({length: pickFrame}, (_, i) => i);
  const postPick = Array.from({length: frameCount - pickFrame}, (_, i) => pickFrame + i);
  const lastBefore = pickFrame - 1;
  lines.push(
    `${name} [${rect.join(', ')}], ${pixels} pixels:`,
    `  frames 1 to ${pickFrame}, before against after: RMSE ${range(prePick.map(i => rmse(frames.before[i], frames.after[i])))}, changed pixels ${range(prePick.map(i => changedPixels(frames.before[i], frames.after[i])))}`,
    `  frames ${pickFrame + 1} to ${frameCount} against frame ${pickFrame}, before: RMSE ${range(postPick.map(i => rmse(frames.before[i], frames.before[lastBefore])))}, changed pixels ${range(postPick.map(i => changedPixels(frames.before[i], frames.before[lastBefore])))}`,
    `  frames ${pickFrame + 1} to ${frameCount} against frame ${pickFrame}, after: RMSE ${range(postPick.map(i => rmse(frames.after[i], frames.after[lastBefore])))}, changed pixels ${range(postPick.map(i => changedPixels(frames.after[i], frames.after[lastBefore])))}`,
    `  frames ${pickFrame + 1} to ${frameCount}, before against after: RMSE ${range(postPick.map(i => rmse(frames.before[i], frames.after[i])))}`
  );
}

// Two panels with a title bar each, a 12 px gap and a footer that changes at the pick. A cross
// marks the pick point for the first six frames after it.
const TITLE_H = 40;
const FOOTER_H = 34;
const GAP = 12;
const MARGIN = 4;
const marked = `between(n,${pickFrame},${pickFrame + 5})`;
const cross = (x, y) =>
  [
    `drawbox=x=${x - 11}:y=${y - 3}:w=23:h=7:color=white:t=fill:enable='${marked}'`,
    `drawbox=x=${x - 3}:y=${y - 11}:w=7:h=23:color=white:t=fill:enable='${marked}'`,
    `drawbox=x=${x - 9}:y=${y - 1}:w=19:h=3:color=black:t=fill:enable='${marked}'`,
    `drawbox=x=${x - 1}:y=${y - 9}:w=3:h=19:color=black:t=fill:enable='${marked}'`
  ].join(',');
/** The graph parser strips the quotes, then the option parser splits at unescaped colons. */
const text = (string, size, font, x, y, extra = '') => `drawtext=fontfile='${font}':text='${string.replace(/:/g, '\\:')}':fontsize=${size}:fontcolor=0x1a1a1a:x=${x}:y=${y}${extra}`;
const panel = (input, title, padRight) =>
  `[${input}]${cross(pickX, pickY)},pad=w=${width + padRight}:h=${height + TITLE_H}:x=0:y=${TITLE_H}:color=white,${text(title, 22, BOLD, '(' + width + '-text_w)/2', 10)}[p${input}]`;
const footer = [
  text(`Frame %{eif:n+1:d} of ${frameCount}.`, 16, FONT, 14, `${height + TITLE_H + 9}`),
  text('No pick yet.', 16, FONT, 140, `${height + TITLE_H + 9}`, `:enable='lt(n,${pickFrame})'`),
  text(`deck.pickObjectAsync with unproject3D ran at the cross before frame ${pickFrame + 1}.`, 16, FONT, 140, `${height + TITLE_H + 9}`, `:enable='gte(n,${pickFrame})'`)
].join(',');
const graph = [
  panel(0, 'Before: deck.gl master', GAP),
  panel(1, 'After: with this pull request', 0),
  `[p0][p1]hstack=inputs=2,pad=w=iw+${2 * MARGIN}:h=ih+${FOOTER_H}:x=${MARGIN}:y=0:color=white,${footer},split[s0][s1]`,
  '[s0]palettegen=max_colors=256:stats_mode=full:reserve_transparent=0[palette]',
  '[s1][palette]paletteuse=dither=none'
].join(';');
execFileSync('ffmpeg', [
  '-hide_banner', '-loglevel', 'error', '-y',
  ...['before', 'after'].flatMap(v => ['-framerate', String(FPS), '-i', join(ROOT, 'results', CASE, 'frames', `${BACKEND}-${v}`, '%03d.png')]),
  '-filter_complex', graph,
  '-loop', '0',
  GIF
]);

const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate', '-of', 'json', GIF]).toString()).streams[0];
lines.push(`${GIF.replace(ROOT + '/', '')}: ${probe.width} x ${probe.height}, ${probe.nb_read_frames} frames at ${FPS} fps, ${(probe.nb_read_frames / FPS).toFixed(1)} s, looping, ${statSync(GIF).size} bytes`);
writeFileSync(join(HERE, 'output.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
