/**
 * Scout drones (original spec, "Enemy units" and "Detection and fog of war",
 * (v1); DESIGN.md 5.27).
 *
 * A scout flies (cost 1 on every hex, river included) and never fights. Its
 * goal is a **sweep** over what the enemy knows: every FPV spot and recon
 * wing, nearest first, then the warehouse; after that it heads for the
 * nearest spawn hex and leaves the map there, so a wave can always end. It
 * never damages anything: flying over the warehouse, a unit, a truck or a
 * village does nothing.
 *
 * Every outpost within `revealer.radius` (2) hexes of a hex a scout spawns on
 * or enters is **revealed** to the enemy (the same permanent flag as firing
 * or being bumped), so armor starts hunting it and the others avoid it.
 *
 * @module
 */
import { SECTOR_IDS } from '../data/index.ts';
import type { Rules } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { releaseFollowers } from './follow.ts';
import { hexCol, hexDistance, hexRow, type Grid, type HexIndex } from './hex.ts';
import { isStanding, nearest } from './queries.ts';
import type { Enemy, GameState } from './state.ts';

/**
 * The next hex a sweeping enemy wants to fly over: the nearest standing game
 * unit of its sweep kinds (not travelling or in reserve; DESIGN.md 5.35) it
 * has not swept yet (ties: lowest id), else the warehouse
 * if not swept yet, else `null` (the sweep is done). `null` too for enemies
 * that do not sweep.
 */
export function sweepTargetHex(
  state: GameState,
  rules: Rules,
  grid: Grid,
  enemy: Enemy,
): HexIndex | null {
  const goal = rules.enemies[enemy.kind].goal;
  if (goal.kind !== 'sweep') {
    return null;
  }
  const open = state.units.filter(
    (u) =>
      (goal.targets as readonly string[]).includes(u.kind) &&
      isStanding(u) &&
      !enemy.swept.includes(u.hex),
  );
  const unit = nearest(grid, enemy.hex, open, Infinity);
  if (unit) {
    return unit.hex;
  }
  return enemy.swept.includes(state.map.warehouse) ? null : state.map.warehouse;
}

/** True if a sweeping enemy has swept everything and is leaving the map. */
export function isLeaving(state: GameState, rules: Rules, grid: Grid, enemy: Enemy): boolean {
  return (
    rules.enemies[enemy.kind].goal.kind === 'sweep' &&
    sweepTargetHex(state, rules, grid, enemy) === null
  );
}

/**
 * Where a leaving scout exits: the nearest spawn hex of any sector (ties:
 * lowest index), or the nearest map-edge hex if the map has no spawn hexes.
 */
export function exitHex(state: GameState, grid: Grid, from: HexIndex): HexIndex {
  let best = -1;
  let bestDist = Infinity;
  const consider = (h: HexIndex): void => {
    const d = hexDistance(grid, from, h);
    if (d < bestDist || (d === bestDist && h < best)) {
      best = h;
      bestDist = d;
    }
  };
  for (const id of SECTOR_IDS) {
    for (const h of state.map.sectors[id]) consider(h);
  }
  if (best < 0) {
    for (let h = 0; h < grid.size; h++) {
      const c = hexCol(grid, h);
      const r = hexRow(grid, h);
      if (c === 0 || r === 0 || c === grid.width - 1 || r === grid.height - 1) consider(h);
    }
  }
  return best;
}

/** Records that a scout flew over a sweep target (a unit of its kinds or the warehouse). */
export function markSwept(state: GameState, rules: Rules, enemy: Enemy): void {
  const goal = rules.enemies[enemy.kind].goal;
  if (goal.kind !== 'sweep' || enemy.swept.includes(enemy.hex)) {
    return;
  }
  const isTarget =
    enemy.hex === state.map.warehouse ||
    state.units.some(
      (u) =>
        u.hex === enemy.hex &&
        isStanding(u) &&
        (goal.targets as readonly string[]).includes(u.kind),
    );
  if (isTarget) {
    enemy.swept.push(enemy.hex);
  }
}

/**
 * Reveals every hidden standing outpost (not travelling; DESIGN.md 5.35)
 * within the enemy's reveal radius of its hex (in unit order), emitting
 * `outpostRevealed` with cause `scouted`. A revealed outpost cannot hold
 * fire, so Hold fire switches off (DESIGN.md 6.11).
 *
 * @returns true if any outpost was newly revealed (enemy path costs change).
 */
export function revealAround(ctx: Ctx, enemy: Enemy): boolean {
  const revealer = ctx.rules.enemies[enemy.kind].revealer;
  if (!revealer) {
    return false;
  }
  let any = false;
  for (const u of ctx.s.units) {
    if (
      u.kind === 'outpost' &&
      !u.revealed &&
      isStanding(u) &&
      hexDistance(ctx.grid, u.hex, enemy.hex) <= revealer.radius
    ) {
      u.revealed = true;
      any = true;
      emit(ctx, {
        type: 'outpostRevealed',
        unitId: u.id,
        hex: u.hex,
        cause: 'scouted',
        enemyId: enemy.id,
      });
      if (u.holdFire) {
        u.holdFire = false;
        emit(ctx, { type: 'holdFireToggled', unitId: u.id, holdFire: false });
      }
    }
  }
  return any;
}

/**
 * A leaving scout standing on an exit hex (a spawn hex; see {@link exitHex})
 * flies off the map: it is removed (not a kill: no danger memory) and
 * `enemyLeft` is emitted.
 *
 * @returns true if the enemy left.
 */
export function tryLeaveMap(ctx: Ctx, enemy: Enemy): boolean {
  const { s, rules, grid } = ctx;
  if (!isLeaving(s, rules, grid, enemy) || exitHex(s, grid, enemy.hex) !== enemy.hex) {
    return false;
  }
  s.enemies = s.enemies.filter((e) => e.id !== enemy.id);
  emit(ctx, {
    type: 'enemyLeft',
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    hex: enemy.hex,
    tracked: enemy.detected,
  });
  // Left unseen, it stays lost: a UAV that follows it finds out by searching.
  if (enemy.detected) releaseFollowers(ctx, enemy.id);
  return true;
}
