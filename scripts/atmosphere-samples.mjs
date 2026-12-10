// A CPU copy of luma.gl's atmosphere_getSkyColor, to compare sample spacings against a dense
// reference without a browser. It backs patches/luma.gl/luma-atmosphere-density-samples.patch.
//   npm run atmosphere:samples
//   npm run atmosphere:samples -- --detail
// Prints, for each spacing, the largest and the mean difference in display color from the
// reference over a grid of suns, cameras and view angles, and how many rays differ by more than
// 0.03 of the display range. Exposure is 3, as in the scene. The rows are:
//   module  the even spacing luma.gl had before #4262 (12 view, 4 sun)
//   merged  the spacing luma.gl #4262 merged: 12 view samples with quadratic bounds that crowd
//           toward the start of the path, or toward its end when the middle of the path is still
//           descending, and 4 sun samples with quadratic bounds from the sample point. A second
//           merged row takes 6 sun samples, to separate the view rule from the sun count.
//   patch   our spacing: 12 view samples that crowd toward the ground when the ray ends there,
//           toward the closest approach when the camera is above the shell, else toward the camera.
// --detail adds the merged rule and the patch side by side for each sun, camera height and view
// elevation, and counts the rays where one is more than 0.01 closer to the reference.
// Everything is in double precision; the shader's float32 arithmetic is not modeled.

const R = 6371000, SHELL = 100000;
const U = {sunIntensity: 20, haze: 1, rayleigh: 1, exposure: 3, groundColor: [0.18, 0.17, 0.14]};
const add = (a, b) => a.map((x, i) => x + b[i]), mul = (a, s) => a.map(x => x * s), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.sqrt(dot(a, a)), norm = a => mul(a, 1 / len(a));
function sphere(o, d, r) { const p = dot(o, d); const disc = p * p - (o[0] * o[0] + o[1] * o[1] + (o[2] - r) * (o[2] + r)); if (disc < 0) return [-1, -1]; const s = Math.sqrt(disc); return [-p - s, -p + s]; }
const density = p => { const h = Math.max(len(p) - R, 0); return [Math.exp(-h / 8000), Math.exp(-h / 1200)]; };
const RAY = [5.8e-6, 13.5e-6, 33.1e-6], MIE = 21e-6;
// scheme: function(start,end,n) -> array of {t, dt}
const uniform = (s, e, n) => Array.from({length: n}, (_, i) => ({t: s + (i + 0.5) * (e - s) / n, dt: (e - s) / n}));
const power = k => (s, e, n) => Array.from({length: n}, (_, i) => { const a = Math.pow(i / n, k), b = Math.pow((i + 1) / n, k); return {t: s + (e - s) * (a + b) / 2, dt: (e - s) * (b - a)}; });
function scattering(cameraZ, dir, sun, limit, scheme, n = 12, ns = 4, sunScheme = uniform) {
  const origin = [0, 0, R + Math.max(cameraZ, 1)];
  const shell = sphere(origin, dir, R + SHELL); let start = Math.max(shell[0], 0), end = Math.min(shell[1], limit);
  const g = sphere(origin, dir, R); if (g[0] > 0) end = Math.min(end, g[0]);
  const cos = dot(dir, sun), rp = 0.0596831 * (1 + cos * cos), gA = 0.76;
  const mp = (1 - gA * gA) / (12.566371 * Math.pow(Math.max(1 + gA * gA - 2 * gA * cos, 0.001), 1.5));
  let od = [0, 0], rad = [0, 0, 0];
  for (const {t, dt} of scheme(start, end, n)) {
    const pos = add(origin, mul(dir, t)); const d = density(pos);
    const cd = [od[0] + d[0] * dt / 2, od[1] + d[1] * dt / 2]; od = [od[0] + d[0] * dt, od[1] + d[1] * dt];
    if (sphere(pos, sun, R)[0] > 0) continue;
    const sd = Math.max(sphere(pos, sun, R + SHELL)[1], 0); let sod = [0, 0];
    for (const {t: st, dt: sdt} of sunScheme(0, sd, ns)) { const dd = density(add(pos, mul(sun, st))); sod = [sod[0] + dd[0] * sdt, sod[1] + dd[1] * sdt]; }
    for (let c = 0; c < 3; c++) { const att = Math.exp(-RAY[c] * (cd[0] + sod[0]) - MIE * (cd[1] + sod[1])); rad[c] += att * (RAY[c] * d[0] * rp + MIE * d[1] * mp) * dt; }
  }
  return {radiance: mul(rad, U.sunIntensity), transmittance: RAY.map(r => Math.exp(-r * od[0] - MIE * od[1])), hitGround: g[0] > 0, groundDistance: g[0]};
}
function sky(cameraZ, dir, sun, scheme, n, ns, sunScheme, exposure = U.exposure) {
  const s = scattering(cameraZ, dir, sun, 1e6, scheme, n, ns, sunScheme); let rad = s.radiance;
  if (s.hitGround && sun[2] > 0) { const el = Math.max(sun[2], 0.02); rad = rad.map((x, c) => x + U.groundColor[c] * U.sunIntensity * sun[2] / Math.PI * Math.exp(-(RAY[c] * 8000 + MIE * 1200) / el) * s.transmittance[c]); }
  return {display: rad.map(x => 1 - Math.exp(-x * exposure)), ...s, rad};
}
const deg = Math.PI / 180;
/** Sample cells from a monotonic map of 0..1 onto start..end, each sampled at its middle. */
const cells = T => (s, e, n) => Array.from({length: n}, (_, i) => { const a = T(i / n, s, e), b = T((i + 1) / n, s, e); return {t: (a + b) / 2, dt: b - a}; });
/** Bounds crowd toward `low` (clamped to the segment) by the power `k` of their offset. */
const split = (k, low) => (u, s, e) => { const L = Math.max(e - s, 1e-6), lo = Math.min(Math.max(low, s), e), f = (lo - s) / L; return u < f ? lo - (lo - s) * Math.pow((f - u) / f, k) : lo + (e - lo) * Math.pow((u - f) / Math.max(1 - f, 1e-9), k); };
/** The patch: the ground when the ray ends there, closest approach from above the shell, else the camera. */
const patchView = c => cells(split(2, c.z > SHELL ? c.per : c.hit ? 1e12 : -1e12));
/** luma.gl #4262: quadratic bounds from the start, mirrored when the middle of the path is before the closest approach. */
const mergedView = c => cells((u, s, e) => s + (e - s) * (-c.per + (s + e) * 0.5 < 0 ? u * (2 - u) : u * u));
const fromStart = k => cells(split(k, -1e12));
const rows = {
  'module: 12 even view, 4 even sun': c => [uniform, 12, 4, uniform],
  'merged #4262: 12 view, 4 sun': c => [mergedView(c), 12, 4, fromStart(2)],
  'merged #4262 view, 6 sun': c => [mergedView(c), 12, 6, fromStart(2)],
  'patch: 12 view, 4 sun': c => [patchView(c), 12, 4, fromStart(2)],
  'patch: 12 view, 6 sun (as patched)': c => [patchView(c), 12, 6, fromStart(2)],
  'patch: 12 view, 8 sun': c => [patchView(c), 12, 8, fromStart(2)],
  'patch: 12 view, 40 sun': c => [patchView(c), 12, 40, fromStart(3)]
};
const MERGED = 'merged #4262: 12 view, 4 sun', PATCH = 'patch: 12 view, 6 sun (as patched)';
const detail = process.argv.includes('--detail');
const stat = {}, rays = [];
const SUNS = [60, 30, 12, 5, 1, -3], HEIGHTS = [2, 35, 285, 1000, 2000, 5000, 12000, 30000, 90000, 150000, 400000];
const FIXED = [-90, -45, -20, -10, -5, -2, -1, -0.5, -0.3, -0.1, 0, 0.1, 0.25, 0.5, 1, 2, 3, 5, 8, 12, 20, 45, 90];
/** Elevations relative to the dip of the horizon, which depends on the camera height. */
const AT_DIP = {'dip-2': d => d - 2, 'dip-0.05': d => d - 0.05, 'dip+0.05': d => d + 0.05, 'dip+0.5': d => d + 0.5, 'dip/2': d => d * 0.5};
for (const sunAlt of SUNS) for (const az of [0, 90, 180]) for (const z of HEIGHTS) {
  const sun = [0, Math.cos(sunAlt * deg), Math.sin(sunAlt * deg)];
  const dip = -Math.acos(R / (R + z)) / deg;
  const elevations = [...FIXED.map(el => [String(el), el]), ...Object.entries(AT_DIP).map(([label, at]) => [label, at(dip)])];
  for (const [label, el] of elevations) {
    const dir = [Math.sin(az * deg) * Math.cos(el * deg), Math.cos(az * deg) * Math.cos(el * deg), Math.sin(el * deg)];
    const c = {per: -(R + Math.max(z, 1)) * dir[2], z};
    const ref = sky(z, dir, sun, cells(split(3, c.per)), 600, 40, fromStart(3));
    // The patch reads the ground as the end of the path only when the path reaches it within the sky's 1000 km limit.
    c.hit = ref.hitGround && ref.groundDistance <= 1e6;
    const ray = {sunAlt, az, z, label, hit: ref.hitGround, err: {}};
    rays.push(ray);
    for (const [name, make] of Object.entries(rows)) {
      const [scheme, n, ns, sunScheme] = make(c);
      const err = Math.max(...sky(z, dir, sun, scheme, n, ns, sunScheme).display.map((v, i) => Math.abs(v - ref.display[i])));
      ray.err[name] = err;
      const w = (stat[name] ??= {worst: 0, at: '', sum: 0, n: 0, over: 0});
      w.sum += err; w.n++;
      if (err > 0.03) w.over++;
      if (err > w.worst) { w.worst = err; w.at = `sun ${sunAlt}, ${az} degrees from the sun, camera ${z} m, elevation ${el.toFixed(2)}`; }
    }
  }
}
for (const [name, w] of Object.entries(stat)) console.log(name.padEnd(36), `largest ${w.worst.toFixed(3)}  mean ${(w.sum / w.n).toFixed(4)}  over 0.03: ${w.over} of ${w.n}  (largest at ${w.at})`);

if (detail) {
  /** Largest and mean error and the count over 0.03 of one row over some rays. */
  const summary = (list, name) => { const e = list.map(r => r.err[name]); return `${Math.max(...e).toFixed(3)} ${(e.reduce((a, b) => a + b, 0) / e.length).toFixed(4)} ${String(e.filter(x => x > 0.03).length).padStart(3)}/${e.length}`; };
  const group = (title, keys, key) => {
    console.log(`\n${title}: largest, mean, over 0.03    merged | merged view 6 sun | patch`);
    for (const k of keys) { const list = rays.filter(r => key(r) === k); if (list.length) console.log(String(k).padEnd(10), summary(list, MERGED), '|', summary(list, 'merged #4262 view, 6 sun'), '|', summary(list, PATCH)); }
  };
  group('by sun elevation', SUNS, r => r.sunAlt);
  group('by camera height (m)', HEIGHTS, r => r.z);
  const labels = [...FIXED.map(String), ...Object.keys(AT_DIP)];
  group('by view elevation', labels, r => r.label);
  group('ray ends at the ground', [true, false], r => r.hit);
  console.log('\nlargest error over the 18 suns, merged/patch, by camera height (rows) and view elevation (columns)');
  console.log(''.padEnd(8) + labels.map(l => l.padStart(10)).join(''));
  for (const z of HEIGHTS) console.log(String(z).padEnd(8) + labels.map(l => { const list = rays.filter(r => r.z === z && r.label === l); const worst = n => Math.max(...list.map(r => r.err[n])).toFixed(2).slice(1); return `${worst(MERGED)}/${worst(PATCH)}`.padStart(10); }).join(''));
  console.log('\nlargest error over view elevations and azimuths, merged/patch, by camera height (rows) and sun elevation (columns)');
  console.log(''.padEnd(8) + SUNS.map(s => String(s).padStart(12)).join(''));
  for (const z of HEIGHTS) console.log(String(z).padEnd(8) + SUNS.map(s => { const list = rays.filter(r => r.z === z && r.sunAlt === s); const worst = n => Math.max(...list.map(r => r.err[n])).toFixed(3); return `${worst(MERGED)}/${worst(PATCH)}`.padStart(12); }).join(''));
  console.log('\nrays where the merged view rule and the patch view rule, both with 6 sun samples, differ by more than 0.005');
  for (const r of rays) { const m = r.err['merged #4262 view, 6 sun'], q = r.err[PATCH]; if (Math.abs(m - q) > 0.005) console.log(`  sun ${r.sunAlt}, ${r.az} from the sun, camera ${r.z} m, elevation ${r.label}, ${r.hit ? 'ground' : 'sky'}: merged view ${m.toFixed(3)}, patch ${q.toFixed(3)}`); }
  const closer = (a, b) => rays.filter(r => r.err[a] < r.err[b] - 0.01);
  for (const [a, b] of [[MERGED, PATCH], [PATCH, MERGED]]) {
    const list = closer(a, b);
    console.log(`\n${a} is more than 0.01 closer than ${b}: ${list.length} of ${rays.length} rays`);
    for (const z of HEIGHTS) { const n = list.filter(r => r.z === z); if (n.length) console.log(`  camera ${z} m: ${n.length} rays, largest gain ${Math.max(...n.map(r => r.err[b] - r.err[a])).toFixed(3)}, elevations ${[...new Set(n.map(r => r.label))].join(' ')}`); }
  }
}
