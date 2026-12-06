// Annotated figures from the scene stills (npm run scene:stills): panels side by side, each with a
// title bar and callouts. Layout is in issues/scene-atmosphere/figures.json, output next to it.
//   npm run scene:figures [-- <figure> ...]
// A callout is {at: [x, y], label: [x, y], text} in the panel's 960x540 space; an arrow runs from
// the label to `at`. `box: [x, y, w, h]` draws an outline instead of an arrow head target.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {ROOT} from './aliases.mjs';

const DIR = resolve(ROOT, 'scene-stills') + '/';
const OUT = resolve(ROOT, 'issues/scene-atmosphere') + '/';
mkdirSync(OUT, {recursive: true});
const [PW, PH, BAR] = [960, 540, 44];

const FIGURES = JSON.parse(readFileSync(`${OUT}figures.json`, 'utf8'));
const only = process.argv.slice(2);

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function panel(p, i) {
  const data = readFileSync(`${DIR}${p.image}.jpg`).toString('base64');
  const marks = (p.callouts ?? []).map(c => {
    const [lx, ly] = c.label;
    const lines = c.text.split('\n');
    const w = Math.max(...lines.map(l => l.length)) * 8.3 + 22;
    const h = lines.length * 20 + 12;
    const [ax, ay] = c.at;
    // The arrow leaves the label from the edge nearest its target.
    const sx = Math.min(Math.max(ax, lx), lx + w);
    const sy = ay < ly ? ly : ay > ly + h ? ly + h : ly + h / 2;
    const box = c.box ? `<rect x="${c.box[0]}" y="${c.box[1]}" width="${c.box[2]}" height="${c.box[3]}" fill="none" stroke="#ffd60a" stroke-width="3" stroke-dasharray="9 6" rx="4"/>` : '';
    return `${box}
      <line x1="${sx}" y1="${sy}" x2="${ax}" y2="${ay}" stroke="#111" stroke-width="6" stroke-linecap="round"/>
      <line x1="${sx}" y1="${sy}" x2="${ax}" y2="${ay}" stroke="#ffd60a" stroke-width="3" stroke-linecap="round" marker-end="url(#head)"/>
      <rect x="${lx}" y="${ly}" width="${w}" height="${h}" rx="6" fill="#111" fill-opacity="0.88" stroke="#ffd60a" stroke-width="2"/>
      ${lines.map((l, k) => `<text x="${lx + 11}" y="${ly + 24 + k * 20}" fill="#fff">${esc(l)}</text>`).join('')}`;
  }).join('');
  return `<div class="panel" style="left:${i * PW}px">
    <div class="bar">${esc(p.title)}</div>
    <img src="data:image/jpeg;base64,${data}" width="${PW}" height="${PH}">
    <svg width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}">
      <defs><marker id="head" markerWidth="9" markerHeight="9" refX="6.5" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="#ffd60a"/></marker></defs>
      ${marks}
    </svg>
  </div>`;
}

const browser = await puppeteer.launch({executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--force-color-profile=srgb', '--hide-scrollbars']});
for (const [name, fig] of Object.entries(FIGURES)) {
  if (only.length && !only.includes(name)) continue;
  const [w, h] = [fig.panels.length * PW, PH + BAR];
  const page = await browser.newPage();
  await page.setViewport({width: w, height: h, deviceScaleFactor: 1});
  await page.setContent(`<style>
    body{margin:0;background:#111;font:600 15px -apple-system,Helvetica,Arial,sans-serif}
    .panel{position:absolute;top:0;width:${PW}px;height:${h}px}
    .panel+.panel{box-shadow:-2px 0 0 #111}
    .bar{height:${BAR}px;line-height:${BAR}px;padding:0 14px;color:#fff;background:#1c1c1e;font-size:17px;box-sizing:border-box}
    img{display:block} svg{position:absolute;left:0;top:${BAR}px} text{font:600 14.5px -apple-system,Helvetica,Arial,sans-serif}
  </style>${fig.panels.map(panel).join('')}`);
  writeFileSync(`${OUT}${name}.png`, await page.screenshot({type: 'png'}));
  await page.close();
  console.log(name);
}
await browser.close();
