/**
 * Timing of deployment orders in the player's view (DESIGN.md 6.6, 6.31):
 * how many turns a game unit or a truck needs for its route, and the line
 * that confirms an order. Used by the controller, the sheets and the map.
 *
 * @module
 */
import { travelTurns, type HexIndex, type PlayerView, type UnitView } from '../core/index.ts';
import { txt } from './i18n/index.ts';
import { moveTimingText, readyBadgeText } from './text.ts';

/** Move points a unit of this kind travels per turn (DESIGN.md 6.6). */
function travelPoints(v: PlayerView, kind: string): number {
  const def = (
    v.rules.units as unknown as Record<string, { travelMovePoints?: number } | undefined>
  )[kind];
  return def?.travelMovePoints ?? v.rules.logistics.truckMovePoints;
}

function routeTurns(
  v: PlayerView,
  points: number,
  route: readonly HexIndex[] | null,
): number | null {
  if (route === null) return null;
  const n = travelTurns(v.rules, v.terrain, points, route);
  return Number.isFinite(n) ? n : null;
}

/** Wave turns a unit needs for a route (`null`: no route). */
export function unitTravelTurns(
  v: PlayerView,
  kind: string,
  route: readonly HexIndex[] | null,
): number | null {
  return routeTurns(v, travelPoints(v, kind), route);
}

/** Wave turns a truck needs for its route (`null`: no route). */
export function truckTravelTurns(v: PlayerView, route: readonly HexIndex[] | null): number | null {
  return routeTurns(v, v.rules.logistics.truckMovePoints, route);
}

/** During a wave: when a unit that waits, packs up or travels is ready (`ready T18`). */
export function unitBadgeText(v: PlayerView, u: UnitView): string | null {
  const turns = u.deploy === 'diggingIn' ? 0 : unitTravelTurns(v, u.kind, u.route);
  return readyBadgeText(u, v.turn, turns, v.warehouse);
}

/**
 * Confirms a placement or move order: in planning with its steps (`Outpost 1
 * ordered · travel 1 · dig in 1`), during a wave with the turn the unit is
 * ready (`Outpost 1 ordered · ready T9`). `null` without such an order.
 */
export function orderText(v: PlayerView, u: UnitView, name: string): string | null {
  if (u.destination === null || u.destination === v.warehouse) return null;
  const placed = u.deploy === 'reserve';
  const timing =
    v.phase === 'planning'
      ? moveTimingText(unitTravelTurns(v, u.kind, u.route), !placed)
      : (unitBadgeText(v, u) ?? '');
  return placed ? txt.plan.ordered(name, timing) : txt.plan.moves(name, timing);
}
