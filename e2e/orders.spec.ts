/**
 * The order flows through the real UI (DESIGN.md 6.2, 6.3 and 6.6; docs/UI.md
 * section 3):
 * - deployment orders: a placement is shown on its hex with its route and
 *   timing tag, its hex can be changed for free and it can be cancelled for
 *   a full refund; a new unit drives out when the wave starts and gets ready;
 * - orders during a wave (DESIGN.md 6.31): the Units button opens the Orders
 *   rail, Move is in the unit's sheet, and both begin when the turn ends;
 * - UAV missions (DESIGN.md 6.15): points are tapped while the slim bar
 *   replaces the dock, the UAV launches and flies between them by itself, and
 *   Go to spot is an order that puts the mission on hold;
 * - touch: one tap on a game unit opens its sheet and presses nothing in it;
 *   a pinch zooms the map, never the page;
 * - strikes: tapping an enemy unit opens the target panel with the best FPV
 *   spot previewed; selecting a spot shows hit-chance chips, a chip chooses
 *   the target and STRIKE confirms; a strike cannot be undone;
 * - FPV scouting (DESIGN.md 6.24): a hex is tapped, the slim bar shows both
 *   odds, SEARCH launches the drone.
 * Phone viewport for the deployment flow, desktop for the others. No console
 * or page errors are allowed.
 */
import { expect, test } from '@playwright/test';
import type { PlayerView } from '../src/core/index.ts';
import {
  DESKTOP,
  PHONE,
  clearSelection,
  endTurn,
  freshGame,
  keyed,
  mainButton,
  planMission,
  nearest,
  place,
  selectUnit,
  selection,
  sheet,
  startWave,
  targets,
  tapHex,
  trackErrors,
  untilReady,
  view,
} from './helpers.ts';

/** The first recon wing in the view. */
function wingOf(v: PlayerView): Extract<PlayerView['units'][number], { kind: 'recon' }> {
  const wing = v.units.find((u) => u.kind === 'recon');
  if (wing?.kind !== 'recon') throw new Error('no recon wing');
  return wing;
}

test('buys and moves game units during a wave', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(PHONE);
  await freshGame(page, 'e2e-wave-orders');
  await place(page, 'outpost', 5, 9);
  await startWave(page);
  await untilReady(page);
  await clearSelection(page);
  const before = await view(page);
  expect(before.phase).toBe('wave');

  // The Units button opens the Orders rail; the order is paid now.
  await keyed(page, 'units').click();
  await keyed(page, 'build-outpost').click();
  const hex = nearest(await targets(page), before.width, 3, 10);
  await tapHex(page, hex);
  await expect(page.getByTestId('rail-status')).toContainText(/Outpost 2 ordered · ready T\d+/);
  expect((await view(page)).supply).toBe(before.supply - 6);
  await keyed(page, 'sheet-close').click();

  // The first one moves: it still stands ready until the turn ends.
  const unit = before.units[0];
  if (!unit) throw new Error('no unit');
  await selectUnit(page, unit.id);
  await keyed(page, 'move-unit').click();
  await tapHex(page, nearest(await targets(page), before.width, 6, 10));
  await expect(page.locator('.notice')).toContainText(/Outpost 1 will move · ready T\d+/);
  expect((await view(page)).units.map((u) => u.deploy)).toEqual(['ready', 'reserve']);

  await endTurn(page);
  const after = await view(page);
  expect(after.units[0]?.deploy).toBe('packing');
  expect(['travelling', 'diggingIn']).toContain(after.units[1]?.deploy);
  expect(errors).toEqual([]);
});

test('a placement is an order: moved, cancelled, then driven out when the wave starts', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await page.setViewportSize(PHONE);
  await freshGame(page, 'e2e-deploy');
  const first = await place(page, 'outpost', 5, 7);
  let v = await view(page);
  const unit = v.units[0];
  if (!unit) throw new Error('no unit');
  expect(unit).toMatchObject({ deploy: 'reserve', destination: first });
  expect(unit.route?.at(-1)).toBe(first);
  expect(v.supply).toBe(30 - 6);
  // No sheet opens: the Orders rail confirms the order and stays armed.
  expect(await selection(page)).toBeNull();
  await expect(page.getByTestId('rail-status')).toContainText(
    /Outpost 1 ordered · travel \d+ · dig in 1/,
  );
  expect((await page.evaluate(() => window.__KILLCHAIN__?.mode()))?.kind).toBe('build');
  // Tapping the order selects it: its sheet and its timing badge on the map.
  await selectUnit(page, unit.id);
  await expect(sheet(page)).toContainText('placement ordered');
  await expect(page.getByTestId('map-badge')).toContainText(/travel \d+ · dig in 1/);

  // Change the hex for free; the sheet gives way to the Orders rail.
  await keyed(page, 'move-unit').click();
  const other = nearest(await targets(page), v.width, 3, 8);
  await tapHex(page, other);
  v = await view(page);
  expect(v.units[0]?.destination).toBe(other);
  expect(v.supply).toBe(30 - 6);
  expect(await selection(page)).toBeNull();
  await expect(page.getByTestId('rail-status')).toContainText('Outpost 1 ordered');

  // Cancel it for a full refund, then order it again.
  await selectUnit(page, unit.id);
  await expect(keyed(page, 'cancel-unit-order')).toContainText('+6 back');
  await keyed(page, 'cancel-unit-order').click();
  v = await view(page);
  expect(v.units).toHaveLength(0);
  expect(v.supply).toBe(30);
  const hex = await place(page, 'outpost', 5, 10);

  // The wave starts: it drives out, digs in, then is ready on its hex.
  await startWave(page);
  v = await view(page);
  expect(v.units[0]?.deploy).not.toBe('reserve');
  await untilReady(page);
  v = await view(page);
  expect(v.units[0]).toMatchObject({ deploy: 'ready', hex, destination: null });
  expect(errors).toEqual([]);
});

test('a UAV mission: planned by hand, launched, flown and steered', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(DESKTOP);
  await freshGame(page, 'e2e-orders');
  await place(page, 'recon', 5, 11);
  // A mission can be planned before the wing has driven out (DESIGN.md 6.15).
  const mission = await planMission(page, [
    [5, 7],
    [3, 9],
  ]);
  // A new wing waits for the player's launch (DESIGN.md 6.22).
  await expect(sheet(page)).toContainText('Waits for your order once the wing is ready');
  await expect(keyed(page, 'launch-hand')).toHaveAttribute('aria-checked', 'true');
  await startWave(page);
  await untilReady(page);

  // Wait for order: the UAV waits; the button above the dock opens its wing.
  await page.keyboard.press('Escape');
  await keyed(page, 'uav-waiting').click();
  await keyed(page, 'launch-mission').click();
  // Launched: the sheet closes by itself. Opened again, it shows the order.
  expect(await selection(page)).toBeNull();
  await selectUnit(page, wingOf(await view(page)).id);
  await expect(sheet(page)).toContainText('Launch ordered');
  let v = await view(page);
  expect(wingOf(v)).toMatchObject({
    uav: { status: 'ready' },
    order: { kind: 'mission', hex: mission[0] },
  });

  // Cancel it, then undo the cancel (an order has no dice roll).
  await keyed(page, 'cancel-order').click();
  expect(wingOf(await view(page)).order).toBeNull();
  await keyed(page, 'undo').click();
  expect(wingOf(await view(page)).order).toMatchObject({ kind: 'mission' });

  // End the turn: the UAV takes off, the sheet closes, then it flies on by itself.
  await selectUnit(page, wingOf(await view(page)).id);
  await endTurn(page);
  expect(await selection(page)).toBeNull();
  v = await view(page);
  expect(wingOf(v)).toMatchObject({ uav: { status: 'flying', center: mission[0] }, order: null });
  expect(wingOf(v).plan).toEqual({ kind: 'move', hex: mission[1] });

  // Go to spot: one tap, carried out at End turn, and the mission waits there.
  await selectUnit(page, wingOf(v).id);
  await keyed(page, 'retask').click();
  const retask = nearest(await targets(page), v.width, 7, 9);
  await tapHex(page, retask);
  expect(wingOf(await view(page))).toMatchObject({
    uav: { status: 'flying', center: mission[0] },
    order: { kind: 'retask', hex: retask },
  });
  // The sheet closes by itself; opened again, it shows the order.
  expect(await selection(page)).toBeNull();
  await selectUnit(page, wingOf(await view(page)).id);
  await expect(sheet(page)).toContainText('New spot ordered');
  await endTurn(page);
  v = await view(page);
  if (v.phase === 'wave' && wingOf(v).uav.status === 'flying') {
    expect(wingOf(v)).toMatchObject({ uav: { center: retask }, plan: { kind: 'paused' } });
    await keyed(page, 'resume-mission').click();
    expect(wingOf(await view(page)).plan).toEqual({ kind: 'move', hex: mission[1] });
  }
  expect(errors).toEqual([]);
});

test('unit-first strikes: choose with a chip, confirm with STRIKE', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(DESKTOP);
  await freshGame(page, 'e2e-smoke');
  await place(page, 'fpv', 5, 9);
  await place(page, 'outpost', 5, 7);
  await place(page, 'recon', 5, 11);
  await startWave(page);
  await untilReady(page);
  await planMission(page, [[5, 5]]);

  // End turns until a spotted enemy unit is in reach of the FPV spot.
  let v = await view(page);
  for (let i = 0; i < 20 && v.phase === 'wave' && !v.enemies.some((e) => e.strikers.length); i++) {
    await endTurn(page);
    v = await view(page);
  }
  expect(v.phase).toBe('wave');
  const enemy = v.enemies.find((e) => e.strikers.length > 0);
  if (!enemy) throw new Error('no enemy unit came into reach');
  const spot = v.units.find((u) => u.id === enemy.strikers[0]);
  if (spot?.kind !== 'fpv') throw new Error('no FPV spot in reach');
  const strikesBefore = v.stats.strikes;

  // End turn asks first while a spot can still strike; No goes back to the turn.
  await mainButton(page).click();
  await expect(page.getByTestId('question')).toContainText('can target enemies: FPV 1');
  await keyed(page, 'question-no').click();
  await expect(page.getByTestId('question')).toHaveCount(0);
  expect((await view(page)).turn).toBe(v.turn);

  // Tapping the enemy unit first opens the target panel with the best spot
  // previewed (DESIGN.md 6.9): spot chips and STRIKE naming that spot.
  await tapHex(page, enemy.hex);
  await expect(page.locator('.sheet')).toHaveAttribute('data-sheet', 'target');
  await expect(keyed(page, `spot-${spot.id}`)).toBeVisible();
  await expect(keyed(page, 'strike')).toContainText(/from FPV \d+/);
  await clearSelection(page);

  // Select the spot: every target in reach shows its hit chance on the map.
  await selectUnit(page, spot.id);
  const chips = page.getByTestId('chance-chip');
  await expect(chips.first()).toBeVisible();
  const box = await chips.first().boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
  // A chip chooses its target; STRIKE confirms.
  await chips.first().click();
  expect(await page.evaluate(() => window.__KILLCHAIN__?.target())).not.toBeNull();
  await expect(keyed(page, 'strike')).toContainText(/STRIKE \d+%/);
  await expect(chips.first()).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: 'e2e/artifacts/unit-first.png' });
  await keyed(page, 'strike').click();
  v = await view(page);
  expect(v.stats.strikes).toBe(strikesBefore + 1);
  const after = v.units.find((u) => u.id === spot.id);
  expect(after).toMatchObject({ launches: 1, stock: spot.stock - 1 });
  // A strike cannot be undone.
  await expect(keyed(page, 'undo')).toHaveAttribute('aria-disabled', 'true');
  expect(errors).toEqual([]);
});

test('an FPV drone searches a hex: the bar with both odds fits a phone', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 360, height: 700 });
  await freshGame(page, 'e2e-smoke');
  await place(page, 'fpv', 5, 9);
  await startWave(page);
  await untilReady(page);
  const before = await view(page);
  const spot = before.units.find((u) => u.kind === 'fpv');
  if (spot?.kind !== 'fpv') throw new Error('no FPV spot');
  await selectUnit(page, spot.id);
  await keyed(page, 'scout').click();
  await expect(page.locator('.mbtext')).toContainText('Tap a hex to search');
  await page.waitForTimeout(300);
  await tapHex(page, spot.hex - 2 * before.width);
  await expect(page.locator('.mbtext b')).toHaveText(/^Find \d+/);
  await expect(page.locator('.mbtext .then')).toHaveText(/^then hit \d+/);
  // The map draws its labels in the next frame, after the bar.
  await expect(page.getByTestId('find-chance').first()).toBeVisible();

  // The slim bar stays slim: text, cross and button beside each other.
  const bar = await page.locator('.dock.modebar').boundingBox();
  const go = await keyed(page, 'scout-go').boundingBox();
  const words = await page.locator('.mbtext').boundingBox();
  expect(bar?.height ?? 999).toBeLessThan(100);
  expect((words?.x ?? 0) + (words?.width ?? 999)).toBeLessThanOrEqual(go?.x ?? 0);

  await keyed(page, 'scout-go').click();
  const after = (await view(page)).units.find((u) => u.id === spot.id);
  expect(after).toMatchObject({ launches: 1, stock: spot.stock - 1 });
  await expect(keyed(page, 'undo')).toHaveAttribute('aria-disabled', 'true');
  expect(errors).toEqual([]);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test('one tap on a wing opens its sheet and presses nothing in it', async ({ page }) => {
    await freshGame(page, 'e2e-orders');
    const hex = await place(page, 'recon', 5, 11);
    await page.keyboard.press('Escape');
    const p = await page.evaluate((h) => window.__KILLCHAIN__?.hexToClient(h) ?? null, hex);
    if (!p) throw new Error('the wing is not on screen');
    await page.touchscreen.tap(p.x, p.y);
    await expect(sheet(page)).toContainText('Wing 1');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__KILLCHAIN__?.mode())).toEqual({ kind: 'none' });
    expect(await selection(page)).toMatchObject({ kind: 'unit' });
  });

  test('a pinch zooms the map only, not the panels and menus', async ({ page }) => {
    await freshGame(page, 'e2e-orders');
    const cdp = await page.context().newCDPSession(page);
    /** Pinches out around a point; returns the zoom of the page and of the map. */
    const pinch = async (x: number, y: number): Promise<{ page: number; map: number }> => {
      const size = () => page.evaluate(() => window.__KILLCHAIN__?.camera()?.size ?? 0);
      const before = await size();
      // Two real fingers moving apart, so the page's touch rules apply.
      const fingers = (d: number) => [
        { x: x - d, y, id: 1 },
        { x: x + d, y, id: 2 },
      ];
      const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', d = 0) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : fingers(d),
        });
      await send('touchStart', 10);
      for (let d = 15; d <= 60; d += 5) await send('touchMove', d);
      await send('touchEnd');
      await page.waitForTimeout(100);
      const zoom = await page.evaluate(() => window.visualViewport?.scale ?? 1);
      return { page: zoom, map: (await size()) / before };
    };
    const over = async (selector: string): Promise<{ page: number; map: number }> => {
      const box = await page.locator(selector).first().boundingBox();
      if (!box) throw new Error(`${selector} is not on screen`);
      return pinch(box.x + box.width / 2, box.y + box.height / 2);
    };

    const still = { page: 1, map: 1 };
    // The card a new game opens with, over the map.
    expect(await over('.over.show')).toEqual(still);
    await place(page, 'recon', 5, 11);
    await page.keyboard.press('Escape');
    const onMap = await pinch(PHONE.width / 2, PHONE.height / 3);
    expect(onMap.page).toBe(1);
    expect(onMap.map).toBeGreaterThan(1.2);
    // The dock, the top bar, then the menu.
    expect(await over('.dock')).toEqual(still);
    expect(await over('[data-key="menu"]')).toEqual(still);
    await keyed(page, 'menu').click();
    await expect(page.locator('.modalcard')).toBeVisible();
    expect(await over('.modalcard')).toEqual(still);
  });
});
