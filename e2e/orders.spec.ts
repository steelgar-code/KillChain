/**
 * The Slice 2 flows through the real UI (DESIGN.md 6.2, 6.3 and 6.6):
 * - deployment orders: a placement is shown on its hex with its route, its
 *   hex can be changed for free and it can be cancelled for a full refund;
 *   a new unit drives out when the wave starts and gets ready;
 * - UAV orders: a launch is planned (shown as planned, the UAV stays on the
 *   ground), can be changed and cancelled, and is carried out at End turn;
 * - unit-first strikes: selecting an enemy only shows it and names the FPV
 *   spots in reach; selecting a spot highlights its targets, and a tap on a
 *   target strikes it from that spot.
 * No console or page errors are allowed.
 */
import { expect, test, type Page } from '@playwright/test';
import type { PlayerView } from '../src/core/index.ts';
import {
  freshGame,
  launchUav,
  nearest,
  place,
  targets,
  tapHex,
  trackErrors,
  unitHex,
  untilReady,
  view,
} from './helpers.ts';

/** The first recon wing in the view. */
function wingOf(v: PlayerView): Extract<PlayerView['units'][number], { kind: 'recon' }> {
  const wing = v.units.find((u) => u.kind === 'recon');
  if (wing?.kind !== 'recon') throw new Error('no recon wing');
  return wing;
}

/** Taps a hex until the selection card contains `text` (stacks cycle on repeated taps). */
async function selectAt(page: Page, hex: number, text: string): Promise<void> {
  const card = page.getByLabel('Selection');
  for (let i = 0; i < 4 && !((await card.textContent()) ?? '').includes(text); i++) {
    await tapHex(page, hex);
  }
  await expect(card).toContainText(text);
}

const endTurn = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'End turn', exact: true }).click();
};

test('a placement is an order: moved, cancelled, then driven out when the wave starts', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshGame(page, 'e2e-deploy');
  const first = await place(page, /Outpost/, 5, 7);
  let v = await view(page);
  const unit = v.units[0];
  if (!unit) throw new Error('no unit');
  expect(unit).toMatchObject({ deploy: 'reserve', destination: first });
  expect(unit.route?.at(-1)).toBe(first);
  expect(v.supply).toBe(30 - 6);
  const card = page.getByLabel('Selection');
  await expect(card).toContainText('Planned: drives out when the wave starts');

  // Change the hex for free.
  await card.getByRole('button', { name: /Change hex/ }).click();
  const other = nearest(await targets(page), v.width, 3, 8);
  await tapHex(page, other);
  v = await view(page);
  expect(v.units[0]?.destination).toBe(other);
  expect(v.supply).toBe(30 - 6);

  // Cancel it for a full refund, then place it again.
  await selectAt(page, other, 'Hidden outpost');
  await card.getByRole('button', { name: /Cancel \(\+6\)/ }).click();
  v = await view(page);
  expect(v.units).toHaveLength(0);
  expect(v.supply).toBe(30);
  const hex = await place(page, /Outpost/, 5, 10);

  // The wave starts: it drives out, digs in, then is ready on its hex.
  await page.getByRole('button', { name: /Start wave/ }).click();
  v = await view(page);
  expect(v.units[0]?.deploy).not.toBe('reserve');
  await untilReady(page);
  v = await view(page);
  expect(v.units[0]).toMatchObject({ deploy: 'ready', hex, destination: null });
  expect(errors).toEqual([]);
});

test('UAV orders are planned, changed, cancelled and carried out at End turn', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshGame(page, 'e2e-orders');
  await place(page, /Recon wing/, 5, 11);
  // A new wing cannot fly before it has driven out and dug in (DESIGN.md 6.6).
  await page.getByRole('button', { name: /Start wave/ }).click();
  await untilReady(page);

  // The launch is an order: the UAV stays on the ground until End turn.
  await launchUav(page, 5, 5);
  let v = await view(page);
  expect(v.phase).toBe('wave');
  const card = page.getByLabel('Selection');
  await expect(card).toContainText('Launch: moves at End turn');
  expect(wingOf(v)).toMatchObject({ uav: { status: 'ready' }, order: { kind: 'launch' } });

  // Change it: aiming again offers every hex in range but the planned one.
  const planned = wingOf(v).order?.hex;
  await page.getByRole('button', { name: /Change launch/ }).click();
  const options = await targets(page);
  expect(options).not.toContain(planned);
  const other = nearest(options, v.width, 3, 6);
  await tapHex(page, other);
  v = await view(page);
  expect(wingOf(v).order).toEqual({ kind: 'launch', hex: other });

  // Cancel it.
  await page.getByRole('button', { name: /Cancel order/ }).click();
  v = await view(page);
  expect(wingOf(v).order).toBeNull();
  await expect(card).not.toContainText('Planned');

  // Plan again and end the turn: the UAV takes off.
  await launchUav(page, 5, 5);
  const target = wingOf(await view(page)).order?.hex;
  await endTurn(page);
  v = await view(page);
  expect(wingOf(v)).toMatchObject({ uav: { status: 'flying', center: target }, order: null });

  // During the wave a re-task is an order too: carried out at End turn.
  await selectAt(page, unitHex(wingOf(v)), 'Recon wing');
  await page.getByRole('button', { name: /Re-task UAV/ }).click();
  const retask = nearest(await targets(page), v.width, 7, 5);
  await tapHex(page, retask);
  v = await view(page);
  expect(wingOf(v)).toMatchObject({
    uav: { status: 'flying', center: target },
    order: { kind: 'retask', hex: retask },
  });
  await expect(card).toContainText('Re-task: moves at End turn');
  await endTurn(page);
  v = await view(page);
  if (v.phase === 'wave' && wingOf(v).uav.status === 'flying') {
    expect(wingOf(v)).toMatchObject({ uav: { center: retask }, order: null });
  }
  expect(errors).toEqual([]);
});

test('unit-first strikes: an enemy only shows its strikers, the selected spot strikes', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshGame(page, 'e2e-smoke');
  await place(page, /FPV spot/, 5, 9);
  await place(page, /Outpost/, 5, 7);
  await place(page, /Recon wing/, 5, 11);
  await page.getByRole('button', { name: /Start wave/ }).click();
  await untilReady(page);
  await launchUav(page, 5, 5);

  // End turns until a spotted enemy is in reach of the FPV spot.
  let v = await view(page);
  for (let i = 0; i < 20 && v.phase === 'wave' && !v.enemies.some((e) => e.strikers.length); i++) {
    await endTurn(page);
    v = await view(page);
  }
  expect(v.phase).toBe('wave');
  const enemy = v.enemies.find((e) => e.strikers.length > 0);
  if (!enemy) throw new Error('no enemy came into reach');
  const spot = v.units.find((u) => u.id === enemy.strikers[0]);
  if (spot?.kind !== 'fpv') throw new Error('no striking spot');
  const strikesBefore = v.stats.strikes;

  // Selecting the enemy alone only shows it.
  const card = page.getByLabel('Selection');
  await selectAt(page, enemy.hex, 'In reach of these FPV spots');
  await expect(card.getByRole('button', { name: /^Strike/ })).toHaveCount(0);
  expect((await view(page)).stats.strikes).toBe(strikesBefore);

  // Pick the spot from the enemy card: its card lists the strike with its odds.
  await card
    .getByRole('button', { name: /^FPV spot #\d+ · \d+%/ })
    .first()
    .click();
  await expect(card.getByRole('button', { name: /^Strike · \d+% hit/ }).first()).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: 'e2e/artifacts/unit-first.png' });

  // A tap on the enemy now strikes it from the selected spot.
  await tapHex(page, enemy.hex);
  v = await view(page);
  expect(v.stats.strikes).toBe(strikesBefore + 1);
  const after = v.units.find((u) => u.id === spot.id);
  expect(after).toMatchObject({ launches: 1, stock: spot.stock - 1 });
  await expect(page.getByRole('log')).toContainText(/FPV (hit|strike)/);
  expect(errors).toEqual([]);
});
