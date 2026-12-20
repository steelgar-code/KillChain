/**
 * Screenshots of a mid-wave moment at phone and desktop sizes.
 *
 * `npm run e2e` writes them to `e2e/artifacts/`; `npm run screenshots`
 * (UPDATE_SCREENSHOTS=1) refreshes `docs/screenshots/` for the README.
 */
import { expect, test, type Page } from '@playwright/test';
import { freshGame, launchUav, place, strikeAll, trackErrors, view } from './helpers.ts';

const OUT = process.env['UPDATE_SCREENSHOTS'] ? 'docs/screenshots' : 'e2e/artifacts';
const SEED = 'ridge-42';

/** Sets up a game and plays into the middle of wave 1. */
async function midWave(page: Page): Promise<void> {
  await freshGame(page, SEED);
  await place(page, /Outpost/, 5, 7);
  await place(page, /FPV spot/, 4, 9);
  await place(page, /Outpost/, 2, 7);
  await place(page, /Recon wing/, 6, 11);
  await page.getByRole('button', { name: /Start wave/ }).click();
  await launchUav(page, 5, 4);
  for (let turn = 0; turn < 4; turn++) {
    await strikeAll(page);
    await page.getByRole('button', { name: 'End turn' }).click();
  }
  const v = await view(page);
  const enemy = v.enemies[0];
  if (enemy) {
    const p = await page.evaluate((h) => window.__KILLCHAIN__?.hexToClient(h) ?? null, enemy.hex);
    if (p) await page.mouse.click(p.x, p.y);
  }
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1600);
}

test('desktop screenshot', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await midWave(page);
  await page.screenshot({ path: `${OUT}/desktop.png` });
  expect(errors).toEqual([]);
});

test('phone screenshot', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await midWave(page);
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.screenshot({ path: `${OUT}/phone.png` });
  expect(errors).toEqual([]);
});
