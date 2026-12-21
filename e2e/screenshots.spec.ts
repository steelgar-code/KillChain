/**
 * Screenshots of a mid-wave moment at phone and desktop sizes, and of a late
 * wave with a scout drone, a sapper and revealed mines (desktop).
 *
 * `npm run e2e` writes them to `e2e/artifacts/`; `npm run screenshots`
 * (UPDATE_SCREENSHOTS=1) refreshes `docs/screenshots/` for the README.
 */
import { expect, test, type Page } from '@playwright/test';
import { MemoryStore, SAVE_KEY, SaveSlot } from '../src/client/save.ts';
import {
  apply,
  legalActions,
  newGame,
  view as engineView,
  visibleEvents,
  type GameEvent,
  type GameState,
} from '../src/core/index.ts';
import { BOTS } from '../src/sim/bots/index.ts';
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

const OUT = process.env['UPDATE_SCREENSHOTS'] ? 'docs/screenshots' : 'e2e/artifacts';
const SEED = 'ridge-42';

/**
 * Sets up a game and plays into the middle of wave 1 (waiting for the new
 * units to get ready, planning a UAV launch, striking unit first), leaving
 * an FPV spot with targets selected.
 */
async function midWave(page: Page): Promise<void> {
  await freshGame(page, SEED);
  await place(page, /Outpost/, 5, 7);
  await place(page, /FPV spot/, 4, 9);
  await place(page, /Outpost/, 2, 7);
  await place(page, /Recon wing/, 6, 11);
  await page.getByRole('button', { name: /Start wave/ }).click();
  // New units drive out and dig in first (DESIGN.md 6.6).
  await untilReady(page);
  await launchUav(page, 5, 4);
  for (let turn = 0; turn < 3; turn++) {
    await strikeAll(page);
    await page.getByRole('button', { name: 'End turn', exact: true }).click();
  }
  // Unit first: show an FPV spot with its targets and hit chances if one can
  // strike, else an enemy's card.
  const v = await view(page);
  const target = v.enemies.find((e) => e.strikers.length > 0);
  const spot = v.units.find((u) => u.id === target?.strikers[0]);
  const enemy = v.enemies[0];
  const card = page.getByLabel('Selection');
  if (spot) {
    // A tap on the selected spot cycles past it: tap until its card is up.
    for (let i = 0; i < 3 && !((await card.textContent()) ?? '').includes('Strike'); i++) {
      await tapHex(page, spot.hex);
    }
  } else if (enemy) {
    await tapHex(page, enemy.hex);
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

/** Seed whose balanced-bot game shows a scout, a sapper and revealed mines in wave 9. */
const LATE_SEED = 'scene-7';

/**
 * Plays `LATE_SEED` with the simulator's balanced bot until a wave-7+ turn
 * shows a scout drone, a sapper and a revealed mine, and returns that state
 * as an autosave (the browser resumes it like any saved game).
 */
function lateWaveSave(): string {
  let state: GameState = newGame(LATE_SEED);
  const factory = BOTS['balanced'];
  if (!factory) throw new Error('no balanced bot');
  const bot = factory(LATE_SEED);
  let events: readonly GameEvent[] = [];
  for (let n = 0; n < 6000 && state.phase !== 'over'; n++) {
    const v = engineView(state);
    const has = (kind: string): boolean => v.enemies.some((e) => e.kind === kind);
    if (v.phase === 'wave' && v.wave >= 7 && has('scout') && has('sapper') && v.mines.length > 0) {
      const store = new MemoryStore();
      new SaveSlot(store).save(state, [], { showMemory: false });
      const text = store.getItem(SAVE_KEY);
      if (text === null) throw new Error('save failed');
      return text;
    }
    const r = apply(state, bot.decide({ view: v, legal: legalActions(state), events }));
    if (!r.ok) throw new Error(`bot action rejected: ${r.reason}`);
    state = r.state;
    events = visibleEvents(r.events, state);
  }
  throw new Error('no late-wave scene found');
}

test('desktop screenshot of scouts, sappers and mines', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const save = lateWaveSave();
  await page.goto(`/?seed=${LATE_SEED}`);
  await page.evaluate(
    ([key, text]) => {
      localStorage.clear();
      localStorage.setItem(key, text);
    },
    [SAVE_KEY, save] as const,
  );
  await page.goto(`/?seed=${LATE_SEED}`);
  await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
  const v = await view(page);
  expect(v.phase).toBe('wave');
  expect(v.totalWaves).toBe(10);
  const scout = v.enemies.find((e) => e.kind === 'scout');
  if (!scout) throw new Error('no scout in view');
  await page.getByRole('button', { name: 'Sapper risk' }).click();
  await tapHex(page, scout.hex);
  const card = page.getByLabel('Selection');
  for (let i = 0; i < 3 && !((await card.textContent()) ?? '').includes('Scout drone'); i++) {
    await tapHex(page, scout.hex);
  }
  await expect(card).toContainText('Airborne');
  await expect(page.locator('.stats')).toContainText(/Wave\s*\d+\/10/);
  // Show the mine card in the screenshot: tap a revealed mine until it is selected.
  const mine = v.mines[0];
  if (!mine) throw new Error('no mine in view');
  for (let i = 0; i < 4 && !((await card.textContent()) ?? '').includes('Clear chance'); i++) {
    await tapHex(page, mine.hex);
  }
  await expect(card).toContainText('Clear chance');
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/new-enemies.png` });
  expect(errors).toEqual([]);
});
