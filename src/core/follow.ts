/**
 * Following an enemy unit with a UAV (DESIGN.md 6.27).
 *
 * A UAV that follows flies to where its target stands at every End turn, so
 * the target is in its area again when detection is rolled after the enemy
 * units moved. The target comes from an order of the player, or the UAV picks
 * one by itself on its mission (`mission.ts`). If the target gets out of
 * sight, the UAV searches the last seen spot for one more turn, then it goes
 * back to its mission.
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import type { GameEvent } from './events.ts';
import { hexDistance, hexesWithin, type Grid, type HexIndex } from './hex.ts';
import type { Enemy, GameState, ReconWing } from './state.ts';

/**
 * Where a wing's UAV circles to follow a unit on `hex`: right over it, or at
 * the edge of the wing's range as long as its area still covers the unit.
 * `null` if the unit is out of reach.
 */
export function followCenter(
  rules: Rules,
  grid: Grid,
  wing: Pick<ReconWing, 'hex'>,
  hex: HexIndex,
): HexIndex | null {
  const { uavRange, loiterRadius } = rules.units.recon;
  if (hexDistance(grid, wing.hex, hex) <= uavRange) return hex;
  let best: HexIndex | null = null;
  let nearest = loiterRadius + 1;
  for (const h of hexesWithin(grid, hex, loiterRadius)) {
    const d = hexDistance(grid, h, hex);
    if (d < nearest && hexDistance(grid, wing.hex, h) <= uavRange) {
      best = h;
      nearest = d;
    }
  }
  return best;
}

/** The detected enemy units in the area of a UAV over `center`, in spawn order. */
export function contactsAt(state: GameState, rules: Rules, grid: Grid, center: HexIndex): Enemy[] {
  const radius = rules.units.recon.loiterRadius;
  return state.enemies.filter((e) => e.detected && hexDistance(grid, center, e.hex) <= radius);
}

/**
 * The unit a UAV picks to follow out of `candidates`. Never an AA team: only
 * the player sends a UAV after one. Of the others, fighting units before
 * support units, then the one from above which it keeps the most enemy units
 * in sight, then the one closest to the warehouse, then spawn order. `null`
 * if none is within the wing's reach.
 */
export function pickTarget(
  state: GameState,
  rules: Rules,
  grid: Grid,
  wing: ReconWing,
  candidates: readonly Enemy[],
): { readonly enemy: Enemy; readonly center: HexIndex } | null {
  let best: { enemy: Enemy; center: HexIndex; rank: readonly number[] } | null = null;
  for (const enemy of candidates) {
    if (rules.enemies[enemy.kind].antiAir !== null) continue;
    const center = followCenter(rules, grid, wing, enemy.hex);
    if (center === null) continue;
    const rank = [
      rules.enemies[enemy.kind].support ? 1 : 0,
      -contactsAt(state, rules, grid, center).length,
      hexDistance(grid, enemy.hex, state.map.warehouse),
    ];
    if (best === null || isLess(rank, best.rank)) best = { enemy, center, rank };
  }
  return best;
}

/** True if `a` comes before `b`, compared number by number. */
function isLess(a: readonly number[], b: readonly number[]): boolean {
  for (const [i, x] of a.entries()) {
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** Why a UAV stopped following its target. */
export type FollowEnd = Extract<GameEvent, { type: 'uavFollowEnded' }>['cause'];

/** The UAV gives up its target and tells the player. */
export function endFollow(ctx: Ctx, wing: ReconWing, cause: FollowEnd): void {
  const target = wing.follow;
  if (target === null) return;
  wing.follow = null;
  emit(ctx, {
    type: 'uavFollowEnded',
    unitId: wing.id,
    enemyKind: target.enemyKind,
    cause,
    mission: wing.mission.length > 0,
  });
}

/**
 * An enemy unit is gone and the player knows it (destroyed, at the warehouse,
 * or seen leaving): orders to follow it are dropped, UAVs following it stop.
 */
export function releaseFollowers(ctx: Ctx, enemyId: number): void {
  for (const wing of ctx.s.units) {
    if (wing.kind !== 'recon') continue;
    if (wing.order?.kind === 'follow' && wing.order.enemyId === enemyId) wing.order = null;
    if (wing.follow?.enemyId === enemyId) endFollow(ctx, wing, 'gone');
  }
}
