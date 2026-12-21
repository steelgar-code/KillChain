/**
 * The order flows through the real UI (DESIGN.md 6.2, 6.3 and 6.6; docs/UI.md
 * section 3):
 * - deployment orders: a placement is shown on its hex with its route and
 *   timing tag, its hex can be changed for free and it can be cancelled for
 *   a full refund; a new unit drives out when the wave starts and gets ready;
 * - UAV orders: a launch is ordered (the UAV stays on the ground), its area
 *   can be changed and the order cancelled, and it is carried out at End
 *   turn; a new area during the wave is an order too;
 * - strikes: tapping an enemy unit opens the target panel with the best FPV
 *   spot previewed; selecting a spot shows hit-chance chips, a chip chooses
 *   the target and STRIKE confirms; a strike cannot be undone.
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
  launchUav,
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

test('UAV orders are ordered, changed, cancelled and carried out at End turn', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize(DESKTOP);
  await freshGame(page, 'e2e-orders');
  await place(page, 'recon', 5, 11);
  // A new wing cannot fly before it has driven out and dug in (DESIGN.md 6.6).
  await startWave(page);
  await untilReady(page);

  // The launch is an order: the UAV stays on the ground until End turn.
  await launchUav(page, 5, 5);
  let v = await view(page);
  expect(v.phase).toBe('wave');
  await expect(sheet(page)).toContainText('Launch ordered: carried out next turn');
  expect(wingOf(v)).toMatchObject({ uav: { status: 'ready' }, order: { kind: 'launch' } });

  // Change the area: aiming again offers every hex in range but the planned one.
  const planned = wingOf(v).order?.hex;
  await keyed(page, 'launch').click();
  const options = await targets(page);
  expect(options).not.toContain(planned);
  const other = nearest(options, v.width, 3, 6);
  await tapHex(page, other);
  v = await view(page);
  expect(wingOf(v).order).toEqual({ kind: 'launch', hex: other });

  // Cancel it, then undo the cancel (an order has no dice roll).
  await keyed(page, 'cancel-order').click();
  v = await view(page);
  expect(wingOf(v).order).toBeNull();
  await keyed(page, 'undo').click();
  v = await view(page);
  expect(wingOf(v).order).toEqual({ kind: 'launch', hex: other });

  // End the turn: the UAV takes off.
  await endTurn(page);
  v = await view(page);
  expect(wingOf(v)).toMatchObject({ uav: { status: 'flying', center: other }, order: null });

  // During the wave a new area is an order too: carried out at End turn.
  await selectUnit(page, wingOf(v).id);
  await keyed(page, 'retask').click();
  const retask = nearest(await targets(page), v.width, 7, 5);
  await tapHex(page, retask);
  v = await view(page);
  expect(wingOf(v)).toMatchObject({
    uav: { status: 'flying', center: other },
    order: { kind: 'retask', hex: retask },
  });
  await expect(sheet(page)).toContainText('New area ordered: carried out next turn');
  await endTurn(page);
  v = await view(page);
  if (v.phase === 'wave' && wingOf(v).uav.status === 'flying') {
    expect(wingOf(v)).toMatchObject({ uav: { center: retask }, order: null });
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
  await launchUav(page, 5, 5);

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
