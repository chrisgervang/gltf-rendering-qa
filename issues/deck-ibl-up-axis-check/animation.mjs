// Measures and composes the before and after animation of image-based lighting in a map view while
// the camera bearing turns, for the deck.gl pull request that takes the environment's up axis from
// the view. It reads the frames that the case deck-ibl-up-axis-from-view-moving-camera recorded, so
// run that case first:
//
//   npm run qa -- --case deck-ibl-up-axis-from-view-moving-camera
//   node issues/deck-ibl-up-axis-check/animation.mjs
//
// It writes animation-before-after.gif and output.txt next to this file. The GIF shows WebGL and
// plays one full turn of the bearing, which loops without a jump. The measurements use the recorded
// PNG frames, not the GIF. RMSE is the root-mean-square difference of the 8-bit RGBA values, alpha
// 255 everywhere, normalized to 0..1, as `magick compare -metric RMSE` reports it in result.json.
//
// The environment is red above the horizon and green below. For the mirror sphere on the camera
// target, the script also counts the sphere pixels where red is brighter than green, in the upper
// and in the lower half of the sphere. With the right up axis the upper half is red and the lower
// half is not, from every bearing. Near bearings 90 and 270 the camera looks along the row of
// spheres and other spheres touch or cover the target sphere on screen. Those frames are left out
// of the count: a frame counts when the measured disc has the centre and radius of frame 0's.

import {execFileSync} from 'node:child_process';
import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CASE = 'deck-ibl-up-axis-from-view-moving-camera';
const FPS = 15;
const GIF = join(HERE, 'animation-before-after.gif');
const FONT = '/System/Library/Fonts/Supplemental/Arial.ttf';
const BOLD = '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
const BACKGROUND = [0xd9, 0xd9, 0xd9];

const c = JSON.parse(readFileSync(join(ROOT, 'cases', `${CASE}.json`), 'utf8'));
const result = JSON.parse(readFileSync(join(ROOT, 'results', CASE, 'result.json'), 'utf8'));
const [width, height] = c.size;
const frameCount = result.backends.webgl.before.info.recordedFrames.kept;
const step = c.cameraStep.bearing;
/** Frame i is drawn after i + 1 camera steps. */
const bearing = i => c.camera.bearing + step * (i + 1);
for (const backend of ['webgl', 'webgpu']) {
  for (const variant of ['before', 'after']) {
    const {kept} = result.backends[backend][variant].info.recordedFrames;
    if (kept !== frameCount) throw new Error(`${backend} ${variant}: ${kept} frames, expected ${frameCount}`);
  }
}
if (step * frameCount !== 360) throw new Error(`${frameCount} steps of ${step} degrees are not one full turn`);

const frameDir = (backend, variant) => join(ROOT, 'results', CASE, 'frames', `${backend}-${variant}`);
const framePath = (backend, variant, i) => join(frameDir(backend, variant), `${String(i).padStart(3, '0')}.png`);
const rgba = png => execFileSync('magick', [png, '-depth', '8', 'rgba:-'], {maxBuffer: 1 << 26});

function rmse(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum / a.length) / 255;
}

const isBackground = (frame, p) =>
  Math.abs(frame[4 * p] - BACKGROUND[0]) + Math.abs(frame[4 * p + 1] - BACKGROUND[1]) + Math.abs(frame[4 * p + 2] - BACKGROUND[2]) <= 6;

/**
 * The mirror sphere on the camera target: the connected non-background pixels around the canvas
 * centre, limited to a square of 1.2 times its radius, measured on the row through the centre.
 * Returns the share of its pixels where red is brighter than green, in its upper and lower halves.
 */
function targetSphereRedShares(frame) {
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  let left = cx;
  let right = cx;
  while (left > 0 && !isBackground(frame, cy * width + left - 1)) left--;
  while (right < width - 1 && !isBackground(frame, cy * width + right + 1)) right++;
  const radius = (right - left + 1) / 2;
  const centerX = (left + right) / 2;
  let top = cy;
  let bottom = cy;
  while (top > 0 && !isBackground(frame, (top - 1) * width + Math.round(centerX))) top--;
  while (bottom < height - 1 && !isBackground(frame, (bottom + 1) * width + Math.round(centerX))) bottom++;
  const centerY = (top + bottom) / 2;
  const halves = {upper: [0, 0], lower: [0, 0]};
  for (let y = Math.ceil(centerY - radius); y <= centerY + radius; y++) {
    for (let x = Math.ceil(centerX - radius); x <= centerX + radius; x++) {
      if ((x - centerX) ** 2 + (y - centerY) ** 2 > (radius - 2) ** 2) continue;
      const p = y * width + x;
      if (isBackground(frame, p)) continue;
      const half = y < centerY ? halves.upper : halves.lower;
      half[0] += frame[4 * p] > frame[4 * p + 1] ? 1 : 0;
      half[1]++;
    }
  }
  return {radius, centerX, centerY, upper: halves.upper[0] / halves.upper[1], lower: halves.lower[0] / halves.lower[1]};
}

const f = x => (Number.isInteger(x) ? String(x) : x < 1e-4 ? x.toExponential(1) : x.toFixed(4));
const summary = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return `min ${f(sorted[0])}, median ${f(sorted[Math.floor(sorted.length / 2)])}, max ${f(sorted.at(-1))}`;
};

const indices = Array.from({length: frameCount}, (_, i) => i);
const frames = {};
for (const backend of ['webgl', 'webgpu']) {
  for (const variant of ['before', 'after']) frames[`${backend}-${variant}`] = indices.map(i => rgba(framePath(backend, variant, i)));
}
const per = (a, b) => indices.map(i => rmse(frames[a][i], frames[b][i]));
const lines = [
  `case ${CASE}, ${frameCount} frames per variant and backend, bearing ${bearing(0)} to ${bearing(frameCount - 1)} in steps of ${step}, ${width} x ${height} pixels`,
  ...['before', 'after'].map(v => `${v}: ${Object.entries(result.variants[v]).map(([repo, {branch, commit}]) => `${repo} ${branch} ${commit.slice(0, 9)}`).join(', ')}`),
  'Each figure is the min, median and max over the frames.',
  `WebGL before against WebGL after: RMSE ${summary(per('webgl-before', 'webgl-after'))}`,
  `WebGPU before against WebGPU after: RMSE ${summary(per('webgpu-before', 'webgpu-after'))}`,
  `WebGL after against WebGPU after: RMSE ${summary(per('webgl-after', 'webgpu-after'))}`,
  `WebGL before against WebGPU before: RMSE ${summary(per('webgl-before', 'webgpu-before'))}`,
  'Mirror sphere on the camera target, share of its pixels where red is brighter than green:'
];
for (const key of Object.keys(frames)) {
  const all = frames[key].map(targetSphereRedShares);
  const [first] = all;
  const shares = all.filter(s => ['radius', 'centerX', 'centerY'].every(k => Math.abs(s[k] - first[k]) <= 2));
  lines.push(
    `  ${key}: ${shares.length} of ${frameCount} frames with an unobstructed disc of radius ${first.radius} px: upper half ${summary(shares.map(s => s.upper))}, lower half ${summary(shares.map(s => s.lower))}`
  );
}
for (const i of [0, Math.floor(frameCount / 4), Math.floor(frameCount / 2), frameCount - 1]) {
  const share = key => targetSphereRedShares(frames[key][i]);
  lines.push(
    `  bearing ${bearing(i)}: ${['webgl-before', 'webgl-after'].map(key => `${key} upper ${f(share(key).upper)}, lower ${f(share(key).lower)}`).join('; ')}`
  );
}

// Two WebGL panels with a title bar each, a 12 px gap and a footer with the bearing.
const TITLE_H = 40;
const FOOTER_H = 34;
const GAP = 12;
const MARGIN = 4;
/** The graph parser strips the quotes, then the option parser splits at unescaped colons. */
const text = (string, size, font, x, y) => `drawtext=fontfile='${font}':text='${string.replace(/:/g, '\\:')}':fontsize=${size}:fontcolor=0x1a1a1a:x=${x}:y=${y}`;
const panel = (input, title, padRight) => `[${input}]pad=w=${width + padRight}:h=${height + TITLE_H}:x=0:y=${TITLE_H}:color=white,${text(title, 22, BOLD, `(${width}-text_w)/2`, 10)}[p${input}]`;
const footer = text(`WebGL, map view, bearing %{eif:${step}*n+${bearing(0)}:d} degrees. Expected: red sky on top and green ground below from every bearing.`, 16, FONT, 14, height + TITLE_H + 9);
const graph = [
  panel(0, 'Before: deck.gl master', GAP),
  panel(1, 'After: with this pull request', 0),
  `[p0][p1]hstack=inputs=2,pad=w=iw+${2 * MARGIN}:h=ih+${FOOTER_H}:x=${MARGIN}:y=0:color=white,${footer},split[s0][s1]`,
  '[s0]palettegen=max_colors=256:stats_mode=full:reserve_transparent=0[palette]',
  '[s1][palette]paletteuse=dither=none'
].join(';');
execFileSync('ffmpeg', [
  '-hide_banner', '-loglevel', 'error', '-y',
  ...['before', 'after'].flatMap(v => ['-framerate', String(FPS), '-i', join(frameDir('webgl', v), '%03d.png')]),
  '-filter_complex', graph,
  '-loop', '0',
  GIF
]);

const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'json', GIF]).toString()).streams[0];
lines.push(`${GIF.replace(ROOT + '/', '')}: ${probe.width} x ${probe.height}, ${probe.nb_read_frames} frames at ${FPS} fps, ${(probe.nb_read_frames / FPS).toFixed(1)} s, looping, ${statSync(GIF).size} bytes`);
writeFileSync(join(HERE, 'output.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
