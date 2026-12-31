/**
 * Screenshots of the one-screen game UI at phone (390 x 844) and desktop
 * (1440 x 900) sizes:
 * - `phone.png`, `desktop.png`: mid-wave, an FPV spot selected with a
 *   target chosen (hit-chance chips, action line, STRIKE);
 * - `planning-*.png`: planning with deployment orders and the Orders rail
 *   confirming the last one;
 * - `brief-phone.png`: the wave intel brief with NEW enemy kinds;
 * - `menu-phone.png`, `glossary-phone.png`: the menu and the glossary's terrain;
 * - `trucks-phone.png`: the trucks overview;
 * - `log-phone.png`: the field log;
 * - `new-enemies.png`: a late wave with a scout drone (desktop).
 *
 * The scenes are played by the simulator's balanced bot through a real
 * {@link GameController} (so the field log and unit numbers are filled in)
 * and loaded as an autosave. `npm run e2e` writes them to `e2e/artifacts/`;
 * `npm run screenshots` (UPDATE_SCREENSHOTS=1) refreshes `docs/screenshots/`.
 */
import { expect, test, type Page } from '@playwright/test';
import { GameController } from '../src/client/controller.ts';
import { MemoryStore, SAVE_KEY } from '../src/client/save.ts';
import type { GameEvent, PlayerView } from '../src/core/index.ts';
import { BOTS } from '../src/sim/bots/index.ts';
import {
  DESKTOP,
  LANDSCAPE,
  PHONE,
  keyed,
  loadSave,
  place,
  selectUnit,
  sheet,
  tapHex,
  trackErrors,
  view,
} from './helpers.ts';

const OUT = process.env['UPDATE_SCREENSHOTS'] ? 'docs/screenshots' : 'e2e/artifacts';
/** First seeds of the scenes; the next ones are tried if a rules change moved a scene away. */
const SEED = ['ridge', 127] as const;
const LATE_SEED = ['late-e', 33] as const;

/** Seeds tried for one scene; a game takes the bot well under a second. */
const TRIES = 25;

interface Scene {
  readonly seed: string;
  /** The controller's autosave text. */
  readonly save: string;
}

/** The first game from `prefix-first` on in which the balanced bot reaches `stop`. */
function findScene([prefix, first]: readonly [string, number], stop: Stop): Scene {
  for (let i = first; i < first + TRIES; i++) {
    const seed = `${prefix}-${i}`;
    const save = botSave(seed, stop);
    if (save !== null) return { seed, save };
  }
  throw new Error('scene not found');
}

type Stop = (v: PlayerView) => boolean;

/** Plays `seed` with the balanced bot until `stop` holds; `null` if it never does. */
function botSave(seed: string, stop: Stop): string | null {
  const store = new MemoryStore();
  const c = new GameController({ store, seed });
  const factory = BOTS['balanced'];
  if (!factory) throw new Error('no balanced bot');
  const bot = factory(seed);
  let events: readonly GameEvent[] = [];
  c.onEvents((evs) => {
    events = evs;
  });
  for (let n = 0; n < 8000 && c.view.phase !== 'over'; n++) {
    if (stop(c.view)) {
      const text = store.getItem(SAVE_KEY);
      if (text === null) throw new Error('save failed');
      return text;
    }
    const action = bot.decide({ view: c.view, legal: c.legalActions(), events });
    if (!c.dispatch(action)) throw new Error(`bot action rejected: ${action.type}`);
  }
  return null;
}

async function openScene(page: Page, first: readonly [string, number], stop: Stop): Promise<void> {
  const { seed, save } = findScene(first, stop);
  await loadSave(page, seed, SAVE_KEY, save);
}

/** Mid-wave with spotted enemy units, one of them in reach of an FPV spot. */
const midWave = (v: PlayerView): boolean =>
  v.phase === 'wave' &&
  v.wave >= 3 &&
  v.turn >= 3 &&
  v.enemies.length >= 3 &&
  v.enemies.some((e) => e.strikers.length > 0);

/** A planning phase with game units already on the map. */
const planning = (v: PlayerView): boolean => v.phase === 'planning' && v.wave >= 2;

/** Selects an FPV spot with a target and chooses that target (the STRIKE sheet). */
async function chooseTarget(page: Page): Promise<void> {
  const v = await view(page);
  const target = v.enemies.find((e) => e.strikers.length > 0);
  const spot = target?.strikers[0];
  if (!target || spot === undefined) throw new Error('no target in reach');
  await selectUnit(page, spot);
  await tapHex(page, target.hex);
  if ((await page.evaluate(() => window.__KILLCHAIN__?.target())) === null) {
    await page.getByTestId('chance-chip').first().click();
  }
  await expect(keyed(page, 'strike')).toBeVisible();
}

async function settle(page: Page): Promise<void> {
  await page.mouse.move(1, 1);
  await page.waitForTimeout(700);
}

for (const [name, size] of [
  ['phone', PHONE],
  ['desktop', DESKTOP],
] as const) {
  test(`${name}: mid-wave${name === 'phone' ? ', trucks and field log' : ''}`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize(size);
    await openScene(page, SEED, midWave);
    await chooseTarget(page);
    await settle(page);
    await page.screenshot({ path: `${OUT}/${name}.png` });
    if (name === 'phone') {
      await keyed(page, 'trucks').click();
      await expect(sheet(page)).toContainText('Trucks');
      await settle(page);
      await page.screenshot({ path: `${OUT}/trucks-phone.png` });

      await page.locator('.feedlines').click();
      await expect(sheet(page)).toContainText('Wave');
      await settle(page);
      await page.screenshot({ path: `${OUT}/log-phone.png` });
    }
    expect(errors).toEqual([]);
  });

  test(`${name}: planning with orders`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize(size);
    await openScene(page, SEED, planning);
    if (name === 'phone') {
      await keyed(page, 'wave').click();
      await expect(sheet(page)).toContainText('intel');
      await settle(page);
      await page.screenshot({ path: `${OUT}/brief-phone.png` });
      await page.keyboard.press('Escape');
      await keyed(page, 'menu').click();
      await settle(page);
      await page.screenshot({ path: `${OUT}/menu-phone.png` });
      await keyed(page, 'glossary').click();
      await keyed(page, 'tab-terrain').click();
      await settle(page);
      await page.screenshot({ path: `${OUT}/glossary-phone.png` });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
    const v = await view(page);
    const col = v.warehouse % v.width;
    const row = Math.floor(v.warehouse / v.width);
    await place(page, 'outpost', col + 2, row - 4);
    await place(page, 'fpv', col - 1, row - 5);
    // The Orders rail confirms the last order with its timing.
    await expect(page.getByTestId('rail-status')).toContainText(/ordered · travel \d+ · dig in 1/);
    await settle(page);
    await page.screenshot({ path: `${OUT}/planning-${name}.png` });
    expect(errors).toEqual([]);
  });
}

test('landscape phone: the target and its panel side by side', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(LANDSCAPE);
  await openScene(page, SEED, midWave);
  await chooseTarget(page);
  await settle(page);
  const panel = await sheet(page).boundingBox();
  const target = await page.evaluate(() => {
    const k = window.__KILLCHAIN__;
    const chosen = k?.target();
    if (!k || chosen?.kind !== 'enemy') return null;
    const hex = k.view().enemies.find((e) => e.id === chosen.id)?.hex;
    return hex === undefined ? null : k.hexToClient(hex);
  });
  if (!panel || !target) throw new Error('no panel or no target');
  // The panel stands beside the map: whole, and off the chosen target.
  expect(panel.x).toBeGreaterThan(LANDSCAPE.width / 2);
  expect(panel.y).toBeGreaterThanOrEqual(0);
  expect(target.x).toBeLessThan(panel.x);
  expect(target.y).toBeGreaterThan(0);
  expect(target.y).toBeLessThan(LANDSCAPE.height);
  await page.screenshot({ path: `${OUT}/landscape.png` });
  // Nothing but the map lies on the target.
  const over = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('.feed, .topbar, .col')?.className,
    target,
  );
  expect(over).toBeUndefined();
  // A long explanation takes the place of the panel and scrolls.
  await keyed(page, 'info').click();
  const pop = await page.locator('.pop').boundingBox();
  expect(pop?.y).toBeGreaterThanOrEqual(0);
  await expect(keyed(page, 'pop-close')).toBeInViewport();
  expect(errors).toEqual([]);
});

test('desktop: a late wave with a scout drone', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(DESKTOP);
  const late = (v: PlayerView): boolean =>
    v.phase === 'wave' &&
    v.wave >= 7 &&
    v.enemies.length >= 4 &&
    v.enemies.some((e) => e.kind === 'scout');
  await openScene(page, LATE_SEED, late);
  const v = await view(page);
  expect(v.totalWaves).toBe(10);
  const scout = v.enemies.find((e) => e.kind === 'scout');
  if (!scout) throw new Error('no scout in view');
  await tapHex(page, scout.hex);
  await settle(page);
  await page.screenshot({ path: `${OUT}/new-enemies.png` });
  expect(errors).toEqual([]);
});
