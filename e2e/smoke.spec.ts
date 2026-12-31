/**
 * Smoke tests of the one-screen game UI (docs/UI.md) on a phone (390 x 844)
 * and a desktop (1440 x 900):
 * - a real game through the UI: orders game units, starts the wave, waits
 *   until the new units have driven out and dug in (DESIGN.md 6.6), orders
 *   a UAV launch (it flies at End turn), then strikes what it can (unit
 *   first: select, choose, STRIKE) and ends turns until the game is over or
 *   40 turns have passed; the autosave resumes after a reload;
 * - the layout: no page scrolling, the chrome inside the screen, touch
 *   targets of at least 36 px, the wave intel brief on a new game, one
 *   sheet at a time;
 * - the map: drag pans, the wheel zooms, Fit shows the whole map;
 * - keyboard: Escape closes the brief, leaves build mode and clears the
 *   selection; Ctrl+Z undoes an order.
 * No console or page errors are allowed.
 */
import { expect, test, type Page } from '@playwright/test';
import { GameController } from '../src/client/controller.ts';
import { MemoryStore, SAVE_KEY } from '../src/client/save.ts';
import { scenario } from '../tests/helpers/scenario.ts';
import {
  DESKTOP,
  LANDSCAPE,
  PHONE,
  autoStrike,
  endTurn,
  freshGame,
  keyed,
  loadSave,
  planMission,
  mainButton,
  panel,
  place,
  selection,
  sheet,
  startWave,
  strikeAll,
  tapHex,
  trackErrors,
  untilReady,
  view,
} from './helpers.ts';

/** Every visible button is inside the screen and at least 36 px tall. */
async function checkTargets(page: Page, size: { width: number; height: number }): Promise<void> {
  const boxes = await page
    .locator('button:visible')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes.length).toBeGreaterThan(5);
  for (const b of boxes) {
    expect(b.height).toBeGreaterThanOrEqual(36);
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeLessThanOrEqual(size.width + 0.5);
    expect(b.bottom).toBeLessThanOrEqual(size.height + 0.5);
  }
}

function camera(page: Page): Promise<{ size: number; x: number; y: number } | null> {
  return page.evaluate(() => window.__KILLCHAIN__?.camera() ?? null);
}

/** The camera once it stands still. */
async function restingCamera(page: Page): ReturnType<typeof camera> {
  let last = await camera(page);
  for (let same = 0; same < 3;) {
    await page.waitForTimeout(100);
    const now = await camera(page);
    same = JSON.stringify(now) === JSON.stringify(last) ? same + 1 : 0;
    last = now;
  }
  return last;
}

for (const [name, size] of [
  ['phone', PHONE],
  ['landscape', LANDSCAPE],
  ['desktop', DESKTOP],
] as const) {
  test(`plays a game through the UI without errors (${name})`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize(size);
    await freshGame(page, 'e2e-smoke');

    await place(page, 'fpv', 5, 9);
    await place(page, 'outpost', 5, 7);
    await place(page, 'recon', 5, 11);
    let v = await view(page);
    expect(v.units.map((u) => u.kind).sort()).toEqual(['fpv', 'outpost', 'recon']);
    expect(v.supply).toBe(30 - 8 - 6 - 10);
    // Placements are orders: the units wait at the warehouse until the wave starts.
    expect(v.units.every((u) => u.deploy === 'reserve')).toBe(true);
    await expect(mainButton(page)).toContainText('3 orders set off');

    await startWave(page);
    v = await view(page);
    expect(v.units.some((u) => u.deploy !== 'ready')).toBe(true);
    await untilReady(page);
    v = await view(page);
    expect(v.units.every((u) => u.deploy === 'ready')).toBe(true);
    const mission = await planMission(page, [
      [5, 5],
      [3, 7],
    ]);
    await keyed(page, 'launch-auto').click();
    v = await view(page);
    expect(v.phase).toBe('wave');
    // The UAV stays on the ground until End turn, then flies the mission by itself.
    expect(v.units.find((u) => u.kind === 'recon')).toMatchObject({
      mission,
      plan: { kind: 'launch', hex: mission[0] },
    });
    expect(v.units.some((u) => u.kind === 'recon' && u.uav.status === 'flying')).toBe(false);
    await endTurn(page);
    v = await view(page);
    expect(v.units.some((u) => u.kind === 'recon' && u.uav.status === 'flying')).toBe(true);

    let turns = 0;
    let strikes = 0;
    let autos = 0;
    while (turns < 40) {
      v = await view(page);
      if (v.phase === 'over') break;
      if (v.phase === 'planning') {
        await startWave(page);
        continue;
      }
      // Every other turn auto-strike plays it (DESIGN.md 6.22).
      if (turns % 2 === 1) await page.keyboard.press('Escape');
      if (turns % 2 === 1 && (await keyed(page, 'auto-strike').isVisible())) {
        autos++;
        turns++;
        const ended = await autoStrike(page);
        if (ended) continue;
      }
      strikes += await strikeAll(page);
      v = await view(page);
      if (v.phase !== 'wave') continue;
      await endTurn(page);
      turns++;
    }
    v = await view(page);
    expect(turns + strikes).toBeGreaterThan(0);
    expect(autos).toBeGreaterThan(0);
    if (v.phase === 'over') {
      await expect(page.getByRole('dialog')).toBeVisible();
    }
    // The event feed shows the latest events; tapping it opens the field log.
    await expect(page.getByRole('region', { name: 'Latest events' })).not.toBeEmpty();
    await page.screenshot({ path: `e2e/artifacts/smoke-${name}.png` });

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

  test(`one screen, no scrolling, large touch targets (${name})`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize(size);
    await freshGame(page, 'e2e-layout');
    const scroll = await page.evaluate(() => ({
      w: document.documentElement.scrollWidth,
      h: document.documentElement.scrollHeight,
    }));
    expect(scroll.w).toBeLessThanOrEqual(size.width);
    expect(scroll.h).toBeLessThanOrEqual(size.height);
    const canvas = await page.locator('canvas.map').boundingBox();
    expect(canvas).toMatchObject({ x: 0, y: 0, width: size.width, height: size.height });
    // A new game opens on the briefing; "Deploy forces" shows the
    // Orders rail. Both times every visible button is inside the screen and
    // at least 36 px tall (the top bar pills are 38 px, as in the mockups).
    const card = page.getByTestId('brief-card');
    await expect(card).toContainText('Defend your land!');
    await expect(card).toContainText('Main enemies');
    await checkTargets(page, size);
    await keyed(page, 'plan-wave').click();
    await expect(card).toHaveCount(0);
    await expect(sheet(page)).toContainText('FPV spot');
    await checkTargets(page, size);
    // One sheet at a time: the trucks overview replaces the Orders rail.
    await keyed(page, 'trucks').click();
    await expect(sheet(page)).toContainText('Trucks');
    await expect(sheet(page)).not.toContainText('Recon wing');
    await keyed(page, 'trucks').click();
    await expect(sheet(page)).toContainText('Recon wing');
    expect(errors).toEqual([]);
  });
}

test.describe('in Ukrainian', () => {
  test.use({ locale: 'uk-UA', viewport: PHONE });

  test('starts in the browser language, fits the screen, and keeps a switch', async ({ page }) => {
    const errors = trackErrors(page);
    await freshGame(page, 'e2e-layout');
    const card = page.getByTestId('brief-card');
    await expect(card).toContainText('Захисти свою землю!');
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('uk');
    await checkTargets(page, PHONE);
    await keyed(page, 'plan-wave').click();
    // The longest labels of the top bar, on common and on narrow phones.
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: PHONE.height });
      await checkTargets(page, { width, height: PHONE.height });
      const right = await page.locator('.wavepill b').evaluate((b) => {
        const before = b.textContent;
        b.textContent = 'Хв 10/10 · Хід 16';
        const bar = b.closest('.topbar')?.lastElementChild?.getBoundingClientRect().right ?? 0;
        b.textContent = before;
        return bar;
      });
      expect(right).toBeLessThanOrEqual(width);
    }
    // The same held sideways: the bar ends before the panel, nothing is pushed out of it.
    for (const [width, height] of [
      [800, 360],
      [701, 330],
      [667, 330],
      [640, 320],
    ] as const) {
      await page.setViewportSize({ width, height });
      await restingCamera(page);
      await checkTargets(page, { width, height });
      const [bar, panel] = await page.locator('.wavepill b').evaluate((b) => {
        const before = b.textContent;
        b.textContent = 'Хв 10/10 · Хід 16';
        const end = b.closest('.topbar')?.lastElementChild?.getBoundingClientRect().right ?? 0;
        b.textContent = before;
        return [end, document.querySelector('.dock')?.getBoundingClientRect().left ?? 0] as const;
      });
      expect(bar).toBeLessThanOrEqual(panel);
      const cut = await page
        .locator('.bbtn .lbl')
        .evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).length);
      expect(cut).toBe(0);
    }
    await page.setViewportSize(PHONE);
    for (const key of ['trucks', 'wave']) {
      await keyed(page, key).click();
      await checkTargets(page, PHONE);
      await keyed(page, key).click();
    }
    // The bundled font has the Ukrainian letters.
    expect(
      await page.evaluate(async () => {
        const font = getComputedStyle(document.body).fontFamily;
        const faces = await document.fonts.load(`500 14px ${font}`, 'їєґ');
        return faces.length;
      }),
    ).toBeGreaterThan(0);
    await keyed(page, 'menu').click();
    await keyed(page, 'lang-en').click();
    await expect(keyed(page, 'main')).toContainText('START WAVE 1');
    await page.reload();
    await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
    await expect(keyed(page, 'main')).toContainText('START WAVE 1');
    expect(errors).toEqual([]);
  });
});

test('the map pans, zooms and fits', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(PHONE);
  await freshGame(page, 'e2e-camera');
  // The briefing covers the map until it is closed.
  await keyed(page, 'plan-wave').click();
  const start = await restingCamera(page);
  if (!start) throw new Error('no camera');
  // Drag pans (and does not select anything).
  await page.mouse.move(200, 400);
  await page.mouse.down();
  await page.mouse.move(150, 330, { steps: 6 });
  await page.mouse.up();
  const panned = await camera(page);
  expect(panned?.size).toBeCloseTo(start.size);
  expect(Math.hypot((panned?.x ?? 0) - start.x, (panned?.y ?? 0) - start.y)).toBeGreaterThan(5);
  expect(await selection(page)).toBeNull();
  // The wheel zooms in around the pointer.
  await page.mouse.move(195, 400);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(100);
  const zoomed = await camera(page);
  expect(zoomed?.size ?? 0).toBeGreaterThan(start.size);
  // Fit (in the Map popover) shows the whole map.
  await keyed(page, 'minimap').click();
  await expect(page.locator('canvas.minimap')).toBeVisible();
  await keyed(page, 'fit').click();
  await page.waitForTimeout(400);
  const fit = await camera(page);
  expect(fit?.size ?? 99).toBeLessThan(zoomed?.size ?? 0);
  const v = await view(page);
  for (const hex of [0, v.width - 1, v.width * v.height - 1]) {
    const p = await page.evaluate((h) => window.__KILLCHAIN__?.hexToClient(h), hex);
    expect(p?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect(p?.x ?? 1e9).toBeLessThanOrEqual(PHONE.width);
  }
  expect(errors).toEqual([]);
});

test('planning opens with the warehouse in view', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(PHONE);
  // The next End turn clears the wave.
  const seed = 'e2e-planning';
  const spec = { wave: 2, turn: 4, trucks: [], enemies: [], queue: [] };
  const store = new MemoryStore();
  const c = new GameController({ store, initialState: { ...scenario(spec), seed } });
  c.dispatch({ type: 'toggleHoldConvoy' });
  await loadSave(page, seed, SAVE_KEY, store.getItem(SAVE_KEY) ?? '');
  // Far away from the warehouse, zoomed in.
  await page.mouse.move(195, 200);
  await page.mouse.wheel(0, -900);
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(195, 200);
    await page.mouse.down();
    await page.mouse.move(195, 560, { steps: 4 });
    await page.mouse.up();
  }
  const { warehouse } = await view(page);
  const at = (): Promise<number> =>
    page.evaluate((h) => window.__KILLCHAIN__?.hexToClient(h)?.y ?? -1, warehouse);
  expect(await at()).toBeGreaterThan(PHONE.height);
  await expect(keyed(page, 'trucks')).toHaveClass(/none/);
  await endTurn(page);
  await keyed(page, 'plan-wave').click();
  const top = async (): Promise<number> => (await sheet(page).boundingBox())?.y ?? 0;
  await expect.poll(async () => (await at()) < (await top())).toBe(true);
  expect(await at()).toBeGreaterThan(60);
  expect(errors).toEqual([]);
});

test('Start wave asks about unused supply; a press and the new wave are seen', async ({ page }) => {
  const errors = trackErrors(page);
  const phone = { width: 393, height: 760 };
  await page.setViewportSize(phone);
  await freshGame(page, 'e2e-question');
  await keyed(page, 'plan-wave').click();
  const start = mainButton(page);
  const box = await start.boundingBox();
  if (!box) throw new Error('no main button');
  // The button goes down under the finger, and the question opens on release.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(start).toHaveClass(/down/);
  await page.mouse.up();
  const question = page.getByTestId('question');
  await expect(question).toContainText('30 supply');
  expect((await view(page)).phase).toBe('planning');
  await checkTargets(page, phone);
  // No is the default answer, on the right: Enter goes back to planning.
  const yes = await keyed(page, 'question-yes').boundingBox();
  const no = await keyed(page, 'question-no').boundingBox();
  expect(no?.x).toBeGreaterThan(yes?.x ?? Infinity);
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  expect((await view(page)).phase).toBe('planning');
  await start.click();
  await keyed(page, 'question-yes').click();
  await expect(question).toHaveCount(0);
  expect((await view(page)).phase).toBe('wave');
  await expect(page.locator('.turntag')).toContainText('Wave 1');
  await expect(page.locator('.turntag p')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the menu cards cover the game: nothing under them reacts, and they fit', async ({ page }) => {
  const errors = trackErrors(page);
  const small = { width: 360, height: 640 };
  await page.setViewportSize(small);
  await freshGame(page, 'e2e-modal');
  await keyed(page, 'plan-wave').click();
  const start = await restingCamera(page);
  await keyed(page, 'menu').click();
  const card = page.locator('.modalcard');
  await expect(card).toHaveAttribute('data-modal', 'menu');
  const fits = () => page.locator('.m-body').evaluate((e) => e.scrollHeight <= e.clientHeight + 1);
  expect(await fits()).toBe(true);
  await checkTargets(page, small);
  // The wheel over the dimmed map, map keys and Enter do nothing.
  await page.mouse.move(180, 10);
  await page.mouse.wheel(0, -400);
  for (const k of ['+', 'f', 'm', 't', 'Enter']) await page.keyboard.press(k);
  await page.waitForTimeout(300);
  expect(await camera(page)).toEqual(start);
  expect((await view(page)).phase).toBe('planning');
  expect(await panel(page)).toBe('menu');
  // New game with its sliders fits too, and starts from its own button only.
  await keyed(page, 'new-game').click();
  await keyed(page, 'mode-survival').click(); // the one with the longest text
  await keyed(page, 'size-custom').click();
  expect(await fits()).toBe(true);
  await checkTargets(page, small);
  await keyed(page, 'size-small').click();
  await keyed(page, 'mode-hard').click();
  await expect(page.getByTestId('mode-info')).toContainText('15 waves');
  await keyed(page, 'start-new-game').click();
  expect(await view(page)).toMatchObject({ width: 9, mode: 'hard', supply: 25 });
  // The second game opens on the short briefing; the full one is a tap away.
  await expect(page.getByTestId('brief-card')).not.toContainText('Main enemies');
  await keyed(page, 'brief-full').click();
  await expect(page.getByTestId('intro-card')).toContainText('Main enemies');
  await page.keyboard.press('Escape');
  expect(await panel(page)).toBe('brief');
  expect(errors).toEqual([]);
});

test('Escape leaves build mode and clears the selection; Ctrl+Z undoes an order', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await page.setViewportSize(DESKTOP);
  await freshGame(page, 'e2e-escape');
  // Escape closes the briefing a new game opens on.
  expect(await panel(page)).toBe('brief');
  await page.keyboard.press('Escape');
  expect(await panel(page)).toBe('none');
  await keyed(page, 'build-fpv').click();
  expect((await page.evaluate(() => window.__KILLCHAIN__?.mode()))?.kind).toBe('build');
  await page.keyboard.press('Escape');
  expect((await page.evaluate(() => window.__KILLCHAIN__?.mode()))?.kind).toBe('none');
  const v = await view(page);
  await tapHex(page, v.warehouse);
  expect((await selection(page))?.kind).toBe('warehouse');
  await expect(sheet(page)).toContainText('Warehouse');
  await page.keyboard.press('Escape');
  expect(await selection(page)).toBeNull();

  await place(page, 'outpost', 5, 7);
  expect((await view(page)).units).toHaveLength(1);
  await page.keyboard.press('Control+z');
  const after = await view(page);
  expect(after.units).toHaveLength(0);
  expect(after.supply).toBe(30);
  expect(errors).toEqual([]);
});
