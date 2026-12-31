/**
 * Shared helpers for the end-to-end tests. They drive the real UI (buttons
 * and canvas taps) and read the player's view through the read-only
 * `window.__KILLCHAIN__` handle to find hexes to tap. The map can be larger
 * than the screen, so a tap first pans the hex into view.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import type { PlayerView } from '../src/core/index.ts';

/** Phone portrait, phone landscape and desktop viewports (docs/UI.md sections 1 and 2). */
export const PHONE = { width: 390, height: 844 } as const;
export const LANDSCAPE = { width: 800, height: 360 } as const;
export const DESKTOP = { width: 1440, height: 900 } as const;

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
  expect(await page.evaluate(() => window.__KILLCHAIN__?.seed())).toBe(seed);
}

/** Opens a saved game (an autosave text) at a seed's URL. */
export async function loadSave(page: Page, seed: string, key: string, text: string): Promise<void> {
  await page.goto(`/?seed=${encodeURIComponent(seed)}`);
  await page.evaluate(
    ([k, t]) => {
      localStorage.clear();
      localStorage.setItem(k, t);
    },
    [key, text] as const,
  );
  await page.goto(`/?seed=${encodeURIComponent(seed)}`);
  await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
}

/** The player's view. */
export function view(page: Page): Promise<PlayerView> {
  return page.evaluate(() => {
    const handle = window.__KILLCHAIN__;
    if (!handle) throw new Error('no debug handle');
    return handle.view();
  });
}

/** What is selected (as the controller holds it). */
export function selection(page: Page): Promise<{ kind: string; id?: number; hex?: number } | null> {
  return page.evaluate(() => window.__KILLCHAIN__?.selection() ?? null);
}

/** Hexes a tap acts on in the current mode. */
export function targets(page: Page): Promise<number[]> {
  return page.evaluate(() => window.__KILLCHAIN__?.targets() ?? []);
}

/** The bottom sheet. */
export function sheet(page: Page): Locator {
  return page.getByRole('region', { name: 'Details' });
}

/** A button by its stable `data-key`. */
export function keyed(page: Page, key: string): Locator {
  return page.locator(`[data-key="${key}"]`);
}

/**
 * Taps Auto-strike and waits until it is done, then closes any notice popup.
 *
 * @returns true if the turn or the wave ended; false if it left the turn open
 *   because an enemy unit can reach the warehouse.
 */
export async function autoStrike(page: Page): Promise<boolean> {
  const { wave, turn } = await view(page);
  await keyed(page, 'auto-strike').click();
  await expect(keyed(page, 'auto-stop')).toHaveCount(0, { timeout: 15_000 });
  await dismissAlerts(page);
  const v = await view(page);
  return v.phase !== 'wave' || v.wave !== wave || v.turn !== turn;
}

/** The dock's main button (START WAVE / END TURN / NEW GAME). */
export function mainButton(page: Page): Locator {
  return keyed(page, 'main');
}

/** Viewport position of a hex centre. */
function hexPoint(page: Page, hex: number): Promise<{ x: number; y: number } | null> {
  return page.evaluate((h) => window.__KILLCHAIN__?.hexToClient(h) ?? null, hex);
}

/**
 * Pans a hex clear of the chrome, waits for the map to settle and taps its
 * centre on the canvas.
 */
export async function tapHex(page: Page, hex: number): Promise<void> {
  await page.evaluate((h) => {
    window.__KILLCHAIN__?.reveal(h);
  }, hex);
  let p = await hexPoint(page, hex);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(40);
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

/** Closes the sheet and clears the selection (Escape, as often as needed). */
export async function clearSelection(page: Page): Promise<void> {
  for (let i = 0; i < 6 && !(await isClear(page)); i++) {
    await page.keyboard.press('Escape');
  }
}

/** Nothing selected, no mode and no panel open (the sheet shows the build bar). */
function isClear(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const h = window.__KILLCHAIN__;
    return !h || (h.selection() === null && h.mode().kind === 'none' && h.panel() === 'none');
  });
}

/** The panel open in the sheet ('none' if closed). */
export function panel(page: Page): Promise<string> {
  return page.evaluate(() => window.__KILLCHAIN__?.panel() ?? 'none');
}

/**
 * Orders a game unit through the UI near (col, row): the build bar button
 * (shown in planning with nothing selected), then a canvas tap.
 */
export async function place(
  page: Page,
  kind: 'fpv' | 'recon' | 'outpost',
  col: number,
  row: number,
): Promise<number> {
  await clearSelection(page);
  await keyed(page, `build-${kind}`).click();
  const v = await view(page);
  const hex = nearest(await targets(page), v.width, col, row);
  await tapHex(page, hex);
  return hex;
}

/**
 * The hex a game unit is drawn on: a unit still in reserve at the warehouse
 * is shown on its planned hex (DESIGN.md 6.6).
 */
export function unitHex(u: PlayerView['units'][number]): number {
  return u.deploy === 'reserve' && u.destination !== null ? u.destination : u.hex;
}

/** Taps a hex until `pick` is selected (stacks cycle on repeated taps). */
export async function selectOn(
  page: Page,
  hex: number,
  pick: { kind: string; id?: number },
): Promise<void> {
  const same = (s: { kind: string; id?: number } | null): boolean =>
    s?.kind === pick.kind && (pick.id === undefined || s.id === pick.id);
  for (let i = 0; i < 4 && !same(await selection(page)); i++) {
    await tapHex(page, hex);
  }
  expect(same(await selection(page))).toBe(true);
}

/** Selects a game unit by tapping its hex. */
export async function selectUnit(page: Page, id: number): Promise<void> {
  const u = (await view(page)).units.find((x) => x.id === id);
  if (!u) throw new Error(`no unit ${id}`);
  await selectOn(page, unitHex(u), { kind: 'unit', id });
}

/**
 * Closes every open notice popup (losses, supply waits) with Enter; while the
 * turn still plays on the map, Enter first shows the popup that waits for it.
 */
export async function dismissAlerts(page: Page): Promise<void> {
  const layer = page.locator('.alertover:not([hidden])');
  for (let i = 0; i < 12 && (await layer.count()) > 0; i++) {
    await page.keyboard.press('Enter');
  }
}

/** Presses the main button and answers Yes if it asks first (DESIGN.md 6.19). */
async function goOn(page: Page): Promise<void> {
  await mainButton(page).click();
  const yes = keyed(page, 'question-yes');
  if ((await yes.count()) > 0) await yes.click();
}

/** Starts the wave (the dock's START WAVE), then closes any notice popup. */
export async function startWave(page: Page): Promise<void> {
  // After a cleared wave the Area cleared card covers the dock (DESIGN.md 6.11).
  if ((await page.evaluate(() => window.__KILLCHAIN__?.panel())) === 'brief') {
    await keyed(page, 'plan-wave').click();
  }
  await expect(mainButton(page)).toContainText('START WAVE');
  await goOn(page);
  await dismissAlerts(page);
}

/** Ends the turn (the dock's END TURN), then closes any notice popup. */
export async function endTurn(page: Page): Promise<void> {
  await expect(mainButton(page)).toContainText('END TURN');
  await goOn(page);
  await dismissAlerts(page);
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
    await endTurn(page);
  }
}

/**
 * Plans the first recon wing's UAV mission through the UI: Plan mission, one
 * tap per point (the hex in range nearest to each `[col, row]`), Done.
 *
 * @returns the points chosen.
 */
export async function planMission(
  page: Page,
  points: readonly (readonly [number, number])[],
): Promise<number[]> {
  const v = await view(page);
  const wing = v.units.find((u) => u.kind === 'recon');
  if (!wing) throw new Error('no recon wing');
  await selectUnit(page, wing.id);
  await keyed(page, 'plan-mission').click();
  const chosen: number[] = [];
  for (const [col, row] of points) {
    const hex = nearest(await targets(page), v.width, col, row);
    await tapHex(page, hex);
    chosen.push(hex);
  }
  await keyed(page, 'plan-done').click();
  return chosen;
}

/**
 * Strikes every enemy unit an FPV spot can hit, through the UI, unit first:
 * select the spot, tap the target to choose it, confirm with STRIKE.
 * Returns strikes made.
 */
export async function strikeAll(page: Page): Promise<number> {
  let made = 0;
  for (let guard = 0; guard < 10; guard++) {
    const v = await view(page);
    if (v.phase !== 'wave') break;
    const target = v.enemies.find((e) => e.strikers.length > 0);
    const spotId = target?.strikers[0];
    if (!target || spotId === undefined) break;
    await selectUnit(page, spotId);
    await tapHex(page, target.hex);
    const chosen = await page.evaluate(() => window.__KILLCHAIN__?.target() ?? null);
    if (chosen?.kind !== 'enemy' || chosen.id !== target.id) {
      // Another chip or token was under the tap: choose by its number key.
      const order = v.enemies.filter((e) => e.strikers.includes(spotId));
      await page.keyboard.press(String(order.findIndex((e) => e.id === target.id) + 1));
    }
    const before = v.stats.strikes;
    await keyed(page, 'strike').click();
    if ((await view(page)).stats.strikes === before) break;
    made++;
  }
  await clearSelection(page);
  return made;
}
