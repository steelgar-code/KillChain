/**
 * Shared helpers for the end-to-end tests. They drive the real UI (buttons
 * and canvas taps) and read the player's view through the read-only
 * `window.__KILLCHAIN__` handle to find hexes to tap.
 */
import { expect, type Page } from '@playwright/test';
import type { PlayerView } from '../src/core/index.ts';

/** Collects console errors and page errors of a page. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    errors.push(`page: ${e.message}`);
  });
  return errors;
}

/** Opens a fresh game (no autosave) with a fixed seed. */
export async function freshGame(page: Page, seed: string): Promise<void> {
  await page.goto(`/?seed=${encodeURIComponent(seed)}`);
  await page.evaluate(() => {
    localStorage.clear();
  });
  await page.goto(`/?seed=${encodeURIComponent(seed)}`);
  await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
  await expect(page.getByTestId('seed')).toHaveText(seed);
}

/** The player's view. */
export function view(page: Page): Promise<PlayerView> {
  return page.evaluate(() => {
    const handle = window.__KILLCHAIN__;
    if (!handle) throw new Error('no debug handle');
    return handle.view();
  });
}

/** Hexes a tap acts on in the current mode. */
export function targets(page: Page): Promise<number[]> {
  return page.evaluate(() => window.__KILLCHAIN__?.targets() ?? []);
}

/** Viewport position of a hex centre. */
function hexPoint(page: Page, hex: number): Promise<{ x: number; y: number } | null> {
  return page.evaluate((h) => window.__KILLCHAIN__?.hexToClient(h) ?? null, hex);
}

/**
 * Taps the centre of a hex on the canvas, after any scrolling has settled
 * (entering a map mode scrolls the map into view).
 */
export async function tapHex(page: Page, hex: number): Promise<void> {
  let p = await hexPoint(page, hex);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(50);
    const q = await hexPoint(page, hex);
    if (p && q && Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5) break;
    p = q;
  }
  if (!p) throw new Error(`hex ${hex} has no position`);
  await page.mouse.click(p.x, p.y);
}

/** Of the given hexes, the one nearest to (col, row) in a simple offset metric. */
export function nearest(hexes: readonly number[], width: number, col: number, row: number): number {
  let best = hexes[0];
  let bestD = Infinity;
  for (const h of hexes) {
    const d = Math.hypot((h % width) - col, Math.floor(h / width) - row);
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  if (best === undefined) throw new Error('no hexes to choose from');
  return best;
}

/** Places a unit through the UI near (col, row): build button, then a canvas tap. */
export async function place(page: Page, button: RegExp, col: number, row: number): Promise<number> {
  await page.getByRole('button', { name: button }).first().click();
  const v = await view(page);
  const hex = nearest(await targets(page), v.width, col, row);
  await tapHex(page, hex);
  return hex;
}

/**
 * The hex a unit is drawn on: a unit still in reserve at the warehouse is
 * shown on its planned hex (DESIGN.md 6.6).
 */
export function unitHex(u: PlayerView['units'][number]): number {
  return u.deploy === 'reserve' && u.destination !== null ? u.destination : u.hex;
}

/**
 * Ends turns until every game unit is ready (new units drive out and dig in
 * first; DESIGN.md 6.6), striking what it can on the way. Stops after `max`
 * turns or when the wave ends.
 */
export async function untilReady(page: Page, max = 6): Promise<void> {
  for (let i = 0; i < max; i++) {
    const v = await view(page);
    if (v.phase !== 'wave' || v.units.every((u) => u.deploy === 'ready')) return;
    await strikeAll(page);
    if ((await view(page)).phase !== 'wave') return;
    await page.getByRole('button', { name: 'End turn', exact: true }).click();
  }
}

/** Launches the first recon wing's UAV towards (col, row) through the UI. */
export async function launchUav(page: Page, col: number, row: number): Promise<void> {
  const v = await view(page);
  const wing = v.units.find((u) => u.kind === 'recon');
  if (!wing) throw new Error('no recon wing');
  // A tap on a selected unit cycles past it: tap until its card is up.
  const launch = page.getByRole('button', { name: /Launch UAV/ });
  for (let i = 0; i < 3 && !(await launch.isVisible()); i++) {
    await tapHex(page, unitHex(wing));
  }
  await launch.click();
  const hex = nearest(await targets(page), v.width, col, row);
  await tapHex(page, hex);
}

/**
 * Strikes every enemy an FPV spot can hit, through the UI, unit first: tap
 * the spot to select it, then tap the enemy. Returns strikes made.
 */
export async function strikeAll(page: Page): Promise<number> {
  let made = 0;
  const strikeButton = page.getByRole('button', { name: /^Strike/ }).first();
  for (let guard = 0; guard < 10; guard++) {
    const v = await view(page);
    if (v.phase !== 'wave') break;
    const target = v.enemies.find((e) => e.strikers.length > 0);
    const spot = v.units.find((u) => u.id === target?.strikers[0]);
    if (!target || !spot) break;
    // A tap on the selected spot cycles past it, so tap again if its card is not up.
    await tapHex(page, spot.hex);
    if (!(await strikeButton.isVisible())) await tapHex(page, spot.hex);
    if (!(await strikeButton.isVisible())) break;
    const before = JSON.stringify(spot);
    await tapHex(page, target.hex);
    const after = (await view(page)).units.find((u) => u.id === spot.id);
    if (JSON.stringify(after) === before) break;
    made++;
  }
  return made;
}
