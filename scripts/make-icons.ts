/**
 * Draws the app icons in `public/icons` (npm run icons): a hex of the map with
 * the mark of an enemy unit in a reticle.
 *
 * Runs directly in Node; it needs a Chromium, like the browser tests
 * (`PW_CHROMIUM_PATH`).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

/** Corners of a pointy-top hex around the centre of a 512 px picture. */
const hex = (r: number): string =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(256 + r * Math.cos(a)).toFixed(1)},${(256 + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');

/**
 * @param scale Size of the drawing; a maskable icon keeps it inside the
 *   middle 80%, because the device cuts its own shape out of the picture.
 * @param corner Radius of the corners of the background.
 */
function svg(scale: number, corner: number): string {
  const ticks = [0, 90, 180, 270]
    .map((a) => `<path d="M256 92v62" transform="rotate(${a} 256 256)"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cy="0.35"><stop offset="0" stop-color="#2c392d"/><stop offset="1" stop-color="#141a15"/></radialGradient>
    <linearGradient id="land" x2="0" y2="1"><stop offset="0" stop-color="#93a356"/><stop offset="1" stop-color="#5d7038"/></linearGradient>
    <linearGradient id="red" x2="0" y2="1"><stop offset="0" stop-color="#e2574e"/><stop offset="1" stop-color="#b33a34"/></linearGradient>
  </defs>
  <rect width="512" height="512" rx="${corner}" fill="url(#bg)"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <polygon points="${hex(226)}" fill="url(#land)" stroke="#d4a039" stroke-width="18" stroke-linejoin="round"/>
    <g fill="none" stroke="#141a15" stroke-opacity="0.35" stroke-width="30" stroke-linecap="round"><circle cx="256" cy="256" r="118"/>${ticks}</g>
    <g fill="none" stroke="#f4f1e8" stroke-width="17" stroke-linecap="round"><circle cx="256" cy="256" r="118"/>${ticks}</g>
    <path d="M256 186l70 70-70 70-70-70z" fill="url(#red)" stroke="#f4f1e8" stroke-width="12" stroke-linejoin="round"/>
  </g>
</svg>`;
}

const ICONS = [
  { name: 'icon-192', size: 192, svg: svg(1, 96) },
  { name: 'icon-512', size: 512, svg: svg(1, 96) },
  { name: 'maskable-512', size: 512, svg: svg(0.8, 0) },
  { name: 'apple-touch-icon', size: 180, svg: svg(0.9, 0) },
];

const out = new URL('../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });
const executablePath = process.env['PW_CHROMIUM_PATH'];
const browser = await chromium.launch(executablePath ? { executablePath } : {});
for (const icon of ICONS) {
  const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${icon.svg}`);
  const png = await page.screenshot({ omitBackground: true });
  writeFileSync(new URL(`${icon.name}.png`, out), png);
  await page.close();
}
await browser.close();
