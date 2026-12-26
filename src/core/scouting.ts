/**
 * FPV scouting (DESIGN.md 6.24): an FPV spot sends a drone to a hex in its
 * range. The drone searches that hex and the hexes next to it for hidden
 * enemy units and strikes one it finds. The last resort when no UAV watches.
 *
 * Two separate rolls: one to find each hidden enemy unit, lower than a UAV's
 * on the same terrain; then the usual hit roll on the one struck.
 *
 * @module
 */
import type { EnemyKind, Rules, TerrainId, UnitRank } from '../data/index.ts';
import { finishLaunch, launchDrone, strikeWith } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import { roundOdds } from './cover.ts';
import { markDetected } from './detection.ts';
import { ownChance, rankOf } from './experience.ts';
import { hexDistance, hexesWithin, type HexIndex } from './hex.ts';
import { lastSeenAge } from './knowledge.ts';
import { isJammed } from './queries.ts';
import type { Enemy, FpvSpot } from './state.ts';

/**
 * Chance that a scouting drone finds one hidden enemy unit of `kind` on
 * `terrain`. `marked`: a last-seen marker of that unit is in the searched area.
 * `rank`: of the FPV spot (DESIGN.md 6.32).
 */
export function findChance(
  rules: Pick<Rules, 'terrain' | 'enemies' | 'sensors' | 'experience'>,
  kind: EnemyKind,
  terrain: TerrainId,
  marked: boolean,
  jammed: boolean,
  rank: UnitRank,
): number {
  const def = rules.enemies[kind];
  const chances = rules.terrain[def.movement === 'air' ? 'field' : terrain].spot[def.signature];
  const chance = marked ? chances.scoutMarked : chances.scout;
  const factor = jammed ? rules.sensors.jammedDetectionMultiplier : 1;
  return ownChance(rules, rank, roundOdds(chance * factor));
}

/**
 * Sends a drone from `spot` to search around `hex`. It uses one drone and the
 * spot's launch for this turn, also when it finds nothing. The searched area is
 * out of the fog until the turn ends. Every enemy unit
 * found is spotted; the one nearest to `hex` is struck (ties: spawn order).
 */
export function scoutWithDrone(ctx: Ctx, spot: FpvSpot, hex: HexIndex): void {
  const { s, rules, grid } = ctx;
  const area = new Set(hexesWithin(grid, hex, rules.units.fpv.scoutRadius));
  launchDrone(spot);
  spot.searched = hex;
  const rank = rankOf(rules, spot);
  const found: Enemy[] = [];
  for (const e of s.enemies) {
    if (e.detected || !area.has(e.hex)) continue;
    const marked =
      e.lastSeenHex !== null && area.has(e.lastSeenHex) && lastSeenAge(s, rules, e) !== null;
    const terrain = s.map.terrain[e.hex] ?? 'field';
    const jammed = isJammed(s, rules, grid, e.hex, false);
    if (ctx.rng.chance(findChance(rules, e.kind, terrain, marked, jammed, rank))) found.push(e);
  }
  emit(ctx, {
    type: 'fpvScouted',
    unitId: spot.id,
    from: spot.hex,
    hex,
    found: found.length,
  });
  for (const e of found) markDetected(ctx, e, 'scout');
  let target: Enemy | null = null;
  for (const e of found) {
    if (!target || hexDistance(grid, e.hex, hex) < hexDistance(grid, target.hex, hex)) target = e;
  }
  if (target) strikeWith(ctx, spot, target, hex);
  finishLaunch(ctx, spot);
}
