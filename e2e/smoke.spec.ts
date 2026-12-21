/**
 * Smoke test: plays a real game through the UI. Places an FPV spot, an
 * outpost and a recon wing, starts the wave, waits until the new units have
 * driven out and dug in (DESIGN.md 6.6), plans a UAV launch (it flies at End
 * turn), then strikes what it can (unit first) and ends turns until the game
 * is over or 40 turns have passed. No console or page errors are allowed.
 */
import { expect, test } from '@playwright/test';
import {
  freshGame,
  launchUav,
  place,
  strikeAll,
  tapHex,
  trackErrors,
  untilReady,
  view,
} from './helpers.ts';

test('plays a game through the UI without errors', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshGame(page, 'e2e-smoke');

  await place(page, /FPV spot/, 5, 9);
  await place(page, /Outpost/, 5, 7);
  await place(page, /Recon wing/, 5, 11);
  let v = await view(page);
  expect(v.units.map((u) => u.kind).sort()).toEqual(['fpv', 'outpost', 'recon']);
  expect(v.supply).toBe(30 - 8 - 6 - 10);
  // Placements are orders: the units wait at the warehouse until the wave starts.
  expect(v.units.every((u) => u.deploy === 'reserve')).toBe(true);

  await page.getByRole('button', { name: /Start wave/ }).click();
  v = await view(page);
  expect(v.units.some((u) => u.deploy !== 'ready')).toBe(true);
  await untilReady(page);
  v = await view(page);
  expect(v.units.every((u) => u.deploy === 'ready')).toBe(true);
  await launchUav(page, 5, 5);
  v = await view(page);
  expect(v.phase).toBe('wave');
  // The launch is an order: the UAV stays on the ground until End turn.
  expect(v.units.some((u) => u.kind === 'recon' && u.order?.kind === 'launch')).toBe(true);
  expect(v.units.some((u) => u.kind === 'recon' && u.uav.status === 'flying')).toBe(false);
  await page.getByRole('button', { name: 'End turn', exact: true }).click();
  v = await view(page);
  expect(v.units.some((u) => u.kind === 'recon' && u.uav.status === 'flying')).toBe(true);

  let turns = 0;
  let strikes = 0;
  while (turns < 40) {
    v = await view(page);
    if (v.phase === 'over') break;
    if (v.phase === 'planning') {
      await page.getByRole('button', { name: /Start wave/ }).click();
      continue;
    }
    strikes += await strikeAll(page);
    v = await view(page);
    if (v.phase !== 'wave') continue;
    await page.getByRole('button', { name: 'End turn', exact: true }).click();
    turns++;
  }
  v = await view(page);
  expect(turns + strikes).toBeGreaterThan(0);
  if (v.phase === 'over') {
    await expect(page.getByRole('dialog')).toBeVisible();
  }
  await expect(page.getByRole('log')).not.toBeEmpty();
  await page.screenshot({ path: 'e2e/artifacts/smoke.png' });

  // Autosave: a reload resumes the same game.
  const before = await view(page);
  await page.reload();
  await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
  const after = await view(page);
  expect(after.seed).toBe(before.seed);
  expect(after.wave).toBe(before.wave);
  expect(after.turn).toBe(before.turn);
  expect(after.stats).toEqual(before.stats);

  expect(errors).toEqual([]);
});

test('Escape cancels build mode and taps select hexes', async ({ page }) => {
  const errors = trackErrors(page);
  await freshGame(page, 'e2e-escape');
  await page.getByRole('button', { name: /FPV spot/ }).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  const v = await view(page);
  await tapHex(page, v.warehouse);
  await expect(page.getByRole('heading', { name: 'Warehouse' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone layout: map fits and buttons are at least 44 px tall', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await freshGame(page, 'e2e-phone');
  const canvas = await page.locator('canvas.map').boundingBox();
  expect(canvas).not.toBeNull();
  expect((canvas?.x ?? -1) >= 0 && (canvas?.x ?? 0) + (canvas?.width ?? 0) <= 390).toBe(true);
  const heights = await page
    .locator('button:visible')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(3);
  for (const hgt of heights) expect(hgt).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: 'e2e/artifacts/phone-planning.png', fullPage: true });
  expect(errors).toEqual([]);
});
