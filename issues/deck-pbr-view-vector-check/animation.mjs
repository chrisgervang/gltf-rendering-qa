// Measures and composes the before and after animation of the PBR view vector on WebGL with a
// moving camera, for deck.gl pull request 11419. It reads the frames that the case
// deck-pbr-view-vector-moving-camera recorded, so run that case first:
//
//   npm run qa -- --case deck-pbr-view-vector-moving-camera
//   node issues/deck-pbr-view-vector-check/animation.mjs
//
// It writes animation-before-after.gif and output.txt next to this file. The GIF shows WebGL and
// plays the camera swing forward, then back. The measurements use the recorded PNG frames, not the
// GIF. WebGPU frames are the expected look, because its WGSL path already reads the origin-relative
// camera. So each WebGL frame is also compared with the WebGPU frame of the same view. RMSE is the
// root-mean-square difference of the 8-bit RGBA values, alpha 255 everywhere, normalized to
// 0..1, as `magick compare -metric RMSE` reports it in result.json.

import {execFileSync} from 'node:child_process';
import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CASE = 'deck-pbr-view-vector-moving-camera';
const FPS = 20;
const GIF = join(HERE, 'animation-before-after.gif');
const FONT = '/System/Library/Fonts/Supplemental/Arial.ttf';
const BOLD = '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
/** The top row of mirror spheres at every angle of the swing, and none of the row below. */
const MIRROR_ROW = [0, 0, 440, 132];
/** A channel that moved by more than this many 8-bit levels counts the pixel as changed. */
const CHANGED_LEVELS = 8;

const c = JSON.parse(readFileSync(join(ROOT, 'cases', `${CASE}.json`), 'utf8'));
const result = JSON.parse(readFileSync(join(ROOT, 'results', CASE, 'result.json'), 'utf8'));
const [width, height] = c.size;
const frameCount = result.backends.webgl.before.info.recordedFrames.kept;
const step = c.cameraStep.rotationOrbit;
/** Frame i is drawn after i + 1 camera steps. */
const angle = i => c.camera.rotationOrbit + step * (i + 1);
for (const backend of ['webgl', 'webgpu']) {
  for (const variant of ['before', 'after']) {
    const {kept} = result.backends[backend][variant].info.recordedFrames;
    if (kept !== frameCount) throw new Error(`${backend} ${variant}: ${kept} frames, expected ${frameCount}`);
  }
}

const frameDir = (backend, variant) => join(ROOT, 'results', CASE, 'frames', `${backend}-${variant}`);
const framePath = (backend, variant, i) => join(frameDir(backend, variant), `${String(i).padStart(3, '0')}.png`);
const rgba = (png, [x, y, w, h]) => execFileSync('magick', [png, '-crop', `${w}x${h}+${x}+${y}`, '+repage', '-depth', '8', 'rgba:-'], {maxBuffer: 1 << 26});
const BACKGROUND = [0xd9, 0xd9, 0xd9];

/** RMSE over the pixels that `mask` keeps, or over every pixel without a mask. */
function rmse(a, b, mask) {
  let sum = 0;
  let n = 0;
  for (let p = 0; p < a.length / 4; p++) {
    if (mask && !mask[p]) continue;
    for (let k = 0; k < 4; k++) sum += (a[4 * p + k] - b[4 * p + k]) ** 2;
    n += 4;
  }
  return Math.sqrt(sum / n) / 255;
}

function changedPixels(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > CHANGED_LEVELS) n++;
  }
  return n;
}

/** The pixels of a frame that are not the case background: the spheres. */
function sphereMask(frame) {
  const mask = new Uint8Array(frame.length / 4);
  for (let p = 0; p < mask.length; p++) {
    mask[p] = Math.abs(frame[4 * p] - BACKGROUND[0]) + Math.abs(frame[4 * p + 1] - BACKGROUND[1]) + Math.abs(frame[4 * p + 2] - BACKGROUND[2]) > 6 ? 1 : 0;
  }
  return mask;
}

const summary = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const f = x => (Number.isInteger(x) ? String(x) : x < 1e-4 ? x.toExponential(1) : x.toFixed(4));
  return `min ${f(sorted[0])}, median ${f(median)}, max ${f(sorted.at(-1))}`;
};

const indices = Array.from({length: frameCount}, (_, i) => i);
const lines = [
  `case ${CASE}, ${frameCount} frames per variant and backend, rotationOrbit ${angle(0)} to ${angle(frameCount - 1)} in steps of ${step}`,
  ...['before', 'after'].map(v => `${v}: ${Object.entries(result.variants[v]).map(([repo, {branch, commit}]) => `${repo} ${branch} ${commit.slice(0, 9)}`).join(', ')}`),
  `changed pixel: a channel moved by more than ${CHANGED_LEVELS} of 255. Each figure is the min, median and max over the ${frameCount} frames`
];
const regions = {'mirror sphere row': MIRROR_ROW, 'whole frame': [0, 0, width, height]};
for (const [name, rect] of Object.entries(regions)) {
  const frames = {};
  for (const backend of ['webgl', 'webgpu']) {
    for (const variant of ['before', 'after']) frames[`${backend}-${variant}`] = indices.map(i => rgba(framePath(backend, variant, i), rect));
  }
  const expected = frames['webgpu-after'];
  const masks = expected.map(sphereMask);
  const pixels = rect[2] * rect[3];
  const per = (a, b, mask) => indices.map(i => rmse(frames[a][i], frames[b][i], mask && masks[i]));
  lines.push(
    `${name} [${rect.join(', ')}], ${pixels} pixels, of which spheres ${summary(masks.map(m => m.reduce((s, x) => s + x, 0)))}:`,
    `  WebGL before against WebGL after: RMSE ${summary(per('webgl-before', 'webgl-after'))}, on the sphere pixels ${summary(per('webgl-before', 'webgl-after', true))}, changed pixels ${summary(indices.map(i => changedPixels(frames['webgl-before'][i], frames['webgl-after'][i])))}`,
    `  WebGL before against WebGPU: RMSE ${summary(per('webgl-before', 'webgpu-after'))}, on the sphere pixels ${summary(per('webgl-before', 'webgpu-after', true))}`,
    `  WebGL after against WebGPU: RMSE ${summary(per('webgl-after', 'webgpu-after'))}, on the sphere pixels ${summary(per('webgl-after', 'webgpu-after', true))}`,
    `  WebGPU before against WebGPU after: RMSE ${summary(per('webgpu-before', 'webgpu-after'))}`
  );
}

// Two WebGL panels with a title bar each, a 12 px gap and a footer with the camera angle. The swing
// plays forward, then back without repeating its two end frames, so the loop has no jump.
const TITLE_H = 40;
const FOOTER_H = 34;
const GAP = 12;
const MARGIN = 4;
/** The graph parser strips the quotes, then the option parser splits at unescaped colons. */
const text = (string, size, font, x, y) => `drawtext=fontfile='${font}':text='${string.replace(/:/g, '\\:')}':fontsize=${size}:fontcolor=0x1a1a1a:x=${x}:y=${y}`;
const panel = (input, title, padRight) => `[${input}]pad=w=${width + padRight}:h=${height + TITLE_H}:x=0:y=${TITLE_H}:color=white,${text(title, 22, BOLD, `(${width}-text_w)/2`, 10)}[p${input}]`;
const footer = text(`WebGL. Camera orbit %{eif:${step}*n+${angle(0)}:d} degrees. Expected on the mirror spheres: a level horizon from every angle.`, 16, FONT, 14, height + TITLE_H + 9);
const graph = [
  panel(0, 'Before: deck.gl master', GAP),
  panel(1, 'After: with this pull request', 0),
  `[p0][p1]hstack=inputs=2,pad=w=iw+${2 * MARGIN}:h=ih+${FOOTER_H}:x=${MARGIN}:y=0:color=white,${footer},split[forward][back]`,
  `[back]reverse,trim=start_frame=1:end_frame=${frameCount - 1},setpts=PTS-STARTPTS[backward]`,
  '[forward][backward]concat=n=2:v=1,split[s0][s1]',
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
