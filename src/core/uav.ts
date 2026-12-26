/**
 * Standing UAV orders of recon wings (DESIGN.md 6.3).
 *
 * Launching, re-tasking and recalling a UAV are *orders*: the player plans
 * them during their turn (or in planning) and may replace or cancel them
 * until End turn. Each wing holds at most one order. Orders are carried out
 * by {@link executeUavOrders}:
 * - at the very start of `endTurn`, before AA fire, so moving a UAV away from
 *   a detected AA team protects it; the new loiter area is first seen in the
 *   detection step, i.e. on the next turn;
 * - at `startWave` for orders given in planning, before turn 1's detection.
 *
 * Flight time counts from arrival: a UAV launched at the start of `endTurn`
 * does not lose battery at that turn's upkeep, so it watches its area on
 * `flightTurns` turns, like a UAV launched when the wave starts.
 *
 * A wing without an order flies its mission, if it has one (`mission.ts`,
 * DESIGN.md 6.15).
 *
 * @module
 */
import { emit, type Ctx } from './context.ts';
import { rankOf } from './experience.ts';
import { followCenter } from './follow.ts';
import type { HexIndex } from './hex.ts';
import { endFlight, followOf, missionPlans, setAutoLaunch, setTarget } from './mission.ts';
import { findEnemy } from './queries.ts';
import type { ReconDef } from '../data/index.ts';
import type { Enemy, ReconWing, UavOrder, UavState } from './state.ts';

/**
 * Gives a wing a standing order, replacing any pending one. The caller has
 * validated it (`checkAction`).
 */
export function placeUavOrder(ctx: Ctx, wing: ReconWing, order: UavOrder): void {
  const replaced = wing.order;
  wing.order = order;
  emit(ctx, { type: 'uavOrderPlaced', unitId: wing.id, order, replaced });
  if (restoresAuto(replaced)) setAutoLaunch(ctx, wing, true, 'recall');
}

/**
 * Orders a wing's UAV to follow a spotted enemy unit (DESIGN.md 6.27). One UAV
 * per enemy unit: another wing's pending order to follow it is dropped.
 */
export function orderFollow(ctx: Ctx, wing: ReconWing, enemy: Enemy): void {
  const hex = followCenter(ctx.rules, ctx.grid, wing, enemy.hex);
  if (hex === null) return;
  for (const u of ctx.s.units) {
    if (u.kind !== 'recon' || u === wing || u.order?.kind !== 'follow') continue;
    if (u.order.enemyId === enemy.id) cancelUavOrder(ctx, u);
  }
  placeUavOrder(ctx, wing, {
    kind: 'follow',
    hex,
    enemyId: enemy.id,
    enemyKind: enemy.kind,
  });
}

/**
 * Orders a recall. A recalled UAV waits for the player's order to launch
 * again (DESIGN.md 6.15), so Auto-launch goes off at once: the player sees it
 * and may switch it back on.
 */
export function orderRecall(ctx: Ctx, wing: ReconWing): void {
  const order: UavOrder = { kind: 'recall', hex: null };
  placeUavOrder(ctx, wing, wing.autoLaunch ? { ...order, wasAuto: true } : order);
  setAutoLaunch(ctx, wing, false, 'recall');
}

/** True if dropping this order brings back the Auto-launch a recall switched off. */
function restoresAuto(order: UavOrder | null): boolean {
  return order?.kind === 'recall' && order.wasAuto === true;
}

/** Cancels a wing's pending order (no-op without one). */
export function cancelUavOrder(ctx: Ctx, wing: ReconWing): void {
  const order = wing.order;
  if (order === null) return;
  wing.order = null;
  emit(ctx, { type: 'uavOrderCancelled', unitId: wing.id, order });
  if (restoresAuto(order)) setAutoLaunch(ctx, wing, true, 'recall');
}

/**
 * Orders a replacement for a wing's lost UAV: a truck request now exists
 * (DESIGN.md 2.3). `auto` marks an order that places itself at End turn
 * ({@link placeAutoOrders}).
 */
export function orderReplacementUav(ctx: Ctx, wing: ReconWing, auto: boolean): void {
  wing.uav = { status: 'lost', ordered: true };
  emit(ctx, { type: 'uavOrdered', unitId: wing.id, auto });
}

/**
 * Orders the replacement of every lost UAV that has none on the way yet
 * (DESIGN.md 6.10, 6.15). Runs when the player ends the turn or starts the
 * wave.
 */
export function placeAutoOrders(ctx: Ctx): void {
  for (const u of ctx.s.units) {
    if (u.kind === 'recon' && u.uav.status === 'lost' && !u.uav.ordered) {
      orderReplacementUav(ctx, u, true);
    }
  }
}

/**
 * True on a flying UAV's last turn of flight: it lands at the next upkeep, so
 * it can no longer be re-tasked or recalled (DESIGN.md 6.11).
 */
export function isLastFlightTurn(uav: UavState): boolean {
  return uav.status === 'flying' && uav.turnsLeft <= 1;
}

/** Brings a wing's flying UAV back: it recharges for less than after a full flight. */
export function recallUav(ctx: Ctx, wing: ReconWing): void {
  if (wing.uav.status !== 'flying') return;
  const turns = recallRechargeTurns(ctx.rules.units.recon, wing.uav.turnsLeft);
  comeDown(ctx, wing, 'uavRecalled', turns);
}

/** The battery is empty: the UAV lands and recharges. */
export function landUav(ctx: Ctx, wing: ReconWing): void {
  comeDown(ctx, wing, 'uavLanded', ctx.rules.units.recon.rechargeTurns);
}

/**
 * The UAV comes down and recharges. The UAV of an inexperienced wing may be
 * lost in an accident instead (DESIGN.md 6.32), like one that is shot down.
 */
function comeDown(
  ctx: Ctx,
  wing: ReconWing,
  type: 'uavLanded' | 'uavRecalled',
  rechargeTurns: number,
): void {
  if (wing.uav.status !== 'flying') return;
  const { center } = wing.uav;
  const { accident } = ctx.rules.experience.ranks[rankOf(ctx.rules, wing)];
  endFlight(wing);
  // Without a risk there is no roll.
  if (accident > 0 && ctx.rng.chance(accident)) {
    wing.uav = { status: 'lost', ordered: false };
    emit(ctx, { type: 'uavCrashed', unitId: wing.id, hex: wing.hex, center });
    return;
  }
  wing.uav = { status: 'recharging', turnsLeft: rechargeTurns };
  emit(ctx, { type, unitId: wing.id, rechargeTurns });
}

/** Recharge turns after a recall with `turnsLeft` of battery (original spec, "Recon wing"). */
export function recallRechargeTurns(
  recon: Pick<ReconDef, 'recallRecharge'>,
  turnsLeft: number,
): number {
  const r = recon.recallRecharge;
  return Math.max(r.min, r.base - Math.floor(turnsLeft / r.divisor));
}

/**
 * Carries out every pending UAV order, in unit order, and clears it; wings
 * without one do what their mission plans (DESIGN.md 6.15). An order
 * that no longer fits the UAV's status, or whose wing is not ready, is
 * dropped silently (cannot happen in normal play: nothing changes a UAV
 * between the order and its execution, and UAV orders are refused for wings
 * that are not ready or have a move order; DESIGN.md 6.6).
 *
 * @returns ids of the wings whose UAV was launched now; their flight time
 *   starts counting at the next upkeep, not this one.
 */
export function executeUavOrders(ctx: Ctx): Set<number> {
  const launched = new Set<number>();
  const recon = ctx.rules.units.recon;
  const plans = missionPlans(ctx.s, ctx.rules, ctx.grid);
  const launch = (u: ReconWing, center: HexIndex): void => {
    u.uav = { status: 'flying', center, turnsLeft: recon.flightTurns };
    launched.add(u.id);
    emit(ctx, { type: 'uavLaunched', unitId: u.id, center });
  };
  for (const u of ctx.s.units) {
    if (u.kind !== 'recon') continue;
    const order = u.order;
    if (order === null) {
      const plan = plans.get(u.id);
      if (plan?.kind === 'launch') {
        launch(u, plan.hex);
        u.lastPoint = plan.hex;
      } else if (u.uav.status === 'flying') {
        // The mission goes on after its last point once the target is gone.
        if (plan?.kind === 'follow') setTarget(ctx, u, followOf(plan));
        else u.follow = null;
        if (plan?.kind === 'move') u.lastPoint = plan.hex;
        if ((plan?.kind === 'move' || plan?.kind === 'follow') && plan.hex !== u.uav.center) {
          u.uav = { ...u.uav, center: plan.hex };
          emit(ctx, { type: 'uavRetasked', unitId: u.id, center: plan.hex, mission: true });
        }
      }
      continue;
    }
    u.order = null;
    // A wing that is not ready does not fly (DESIGN.md 6.6); orders are
    // refused for it, so this only guards against odd states.
    if (u.deploy !== 'ready') continue;
    const uav = u.uav;
    switch (order.kind) {
      case 'launch':
      case 'mission':
        if (uav.status !== 'ready') break;
        launch(u, order.hex);
        // Sent elsewhere by hand: the mission waits for Resume mission.
        if (order.kind === 'mission') u.lastPoint = order.hex;
        else u.paused = u.mission.length > 0;
        break;
      case 'retask':
        if (uav.status !== 'flying') break;
        u.uav = { ...uav, center: order.hex };
        u.paused = u.mission.length > 0;
        u.follow = null;
        emit(ctx, { type: 'uavRetasked', unitId: u.id, center: order.hex, mission: false });
        break;
      case 'follow': {
        if (uav.status === 'ready') {
          launch(u, order.hex);
        } else if (uav.status === 'flying') {
          if (uav.center !== order.hex) {
            u.uav = { ...uav, center: order.hex };
            emit(ctx, { type: 'uavRetasked', unitId: u.id, center: order.hex, mission: true });
          }
        } else {
          break;
        }
        // The mission goes on by itself after this.
        u.paused = false;
        const { enemyId, enemyKind } = order;
        const at = findEnemy(ctx.s, enemyId)?.hex ?? order.hex;
        setTarget(ctx, u, { enemyId, enemyKind, hex: at, lost: false });
        break;
      }
      case 'recall':
        recallUav(ctx, u);
        break;
    }
  }
  return launched;
}

/**
 * The wave was cleared: drops every pending UAV order without events
 * (DESIGN.md 5.33) and sets every wing to Wait for order, so that each UAV
 * starts the new wave by the player's hand (DESIGN.md 6.22).
 */
export function resetUavOrders(ctx: Ctx): void {
  for (const u of ctx.s.units) {
    if (u.kind !== 'recon') continue;
    u.order = null;
    u.autoLaunch = false;
  }
}
