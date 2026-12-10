// Numbers from the scene stills (npm run scene:stills): the mean color of a band of rows, and the
// difference between two stills.
//   npm run scene:measure -- before-low after-low                 mean color per band, per still
//   npm run scene:measure -- --rows=280-318,322-360 before-low    which bands, as first-last rows
//   npm run scene:measure -- --compare before-low after-low       RMSE and largest difference
// Rows count from the top of the 1920x1080 still. The horizon of the low view is near row 320.
// Colors are 0 to 255. RMSE is normalized, 0 to 1, over all pixels and channels.

import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {ROOT} from './aliases.mjs';

const args = process.argv.slice(2);
const names = args.filter(a => !a.startsWith('--'));
const compare = args.includes('--compare');
const bands = (args.find(a => a.startsWith('--rows='))?.split('=')[1] ?? '200-240,280-300,300-310,310-318,322-330,400-440')
  .split(',')
  .map(band => band.split('-').map(Number));

const browser = await puppeteer.launch({executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--force-color-profile=srgb']});
const page = await browser.newPage();
/** The pixels of a still, kept in the page as `window.stills[name]`. */
async function load(name) {
  const data = readFileSync(resolve(ROOT, 'scene-stills', `${name}.jpg`)).toString('base64');
  await page.evaluate(
    async (key, url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d', {colorSpace: 'srgb'});
      context.drawImage(image, 0, 0);
      (window.stills ??= {})[key] = context.getImageData(0, 0, image.width, image.height);
    },
    name,
    `data:image/jpeg;base64,${data}`
  );
}
try {
  for (const name of names) await load(name);
  if (compare) {
    const [a, b] = names;
    const result = await page.evaluate(
      (first, second) => {
        const [p, q] = [window.stills[first].data, window.stills[second].data];
        let sum = 0;
        let count = 0;
        let largest = 0;
        for (let i = 0; i < p.length; i++) {
          if (i % 4 === 3) continue;
          const difference = Math.abs(p[i] - q[i]);
          sum += difference * difference;
          largest = Math.max(largest, difference);
          count++;
        }
        return {rmse: Math.sqrt(sum / count) / 255, largest};
      },
      a,
      b
    );
    console.log(`${a} against ${b}: RMSE ${result.rmse.toFixed(4)}, largest channel difference ${result.largest} of 255`);
  } else {
    for (const name of names) {
      const rows = await page.evaluate(
        (key, list) => {
          const {data, width} = window.stills[key];
          return list.map(([first, last]) => {
            const sum = [0, 0, 0];
            for (let y = first; y <= last; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) sum[c] += data[(y * width + x) * 4 + c];
            return sum.map(s => Math.round(s / ((last - first + 1) * width)));
          });
        },
        name,
        bands
      );
      console.log(name);
      rows.forEach((rgb, i) => console.log(`  rows ${bands[i][0]}-${bands[i][1]}: ${rgb.join(' ')}`));
    }
  }
} finally {
  await browser.close();
}
