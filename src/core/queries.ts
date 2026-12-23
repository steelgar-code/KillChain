/**
 * Small read-only helpers over a state, shared by the rules, `view` and
 * `legalActions`.
 *
 * @module
 */
import type { EnemyKind, Rules } from '../data/index.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import type { Enemy, GameState, PlayerUnit, Truck } from './state.ts';

/**
 * The nearest of `candidates` within `range` hexes of `from` (ties: lowest
 * id, DESIGN.md 5.19), or `null`.
 */
export function nearest<T extends { readonly id: number; readonly hex: HexIndex }>(
  grid: Grid,
  from: HexIndex,
  candidates: Iterable<T>,
  range: number,
): T | null {
  let best: T | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = hexDistance(grid, from, c.hex);
    if (d > range) {
      continue;
    }
    if (d < bestDist || (d === bestDist && best !== null && c.id < best.id)) {
      best = c;
      bestDist = d;
    }
  }
  return best;
}

/** The unit with this id, if it exists. */
export function findUnit(state: GameState, id: number): PlayerUnit | undefined {
  return state.units.find((u) => u.id === id);
}

/**
 * True if a unit is ready: on its hex and acting (DESIGN.md 6.6). Units that
 * are in reserve, packing, travelling or digging in are idle: no detection,
 * strikes, UAV launches, outpost combat or supply requests.
 */
export function isReady(unit: Pick<PlayerUnit, 'deploy'>): boolean {
  return unit.deploy === 'ready';
}

/**
 * True if a recon wing may get UAV orders: it is ready and has no move or
 * return order (a wing that packs up at wave start cannot launch;
 * DESIGN.md 6.6, 5.35).
 */
export function canFly(unit: Pick<PlayerUnit, 'deploy' | 'destination'>): boolean {
  return isReady(unit) && unit.destination === null;
}

/**
 * True if a unit stands on its hex (ready, packing or digging in): it holds
 * the hex and can be attacked there as usual. Units in reserve are not on the
 * map, and travelling units are on the road like trucks (DESIGN.md 6.6).
 */
export function isStanding(unit: Pick<PlayerUnit, 'deploy'>): boolean {
  return unit.deploy === 'ready' || unit.deploy === 'packing' || unit.deploy === 'diggingIn';
}

/**
 * True if a travelling unit is exposed like a truck in transit: it can be
 * hunted by enemies that hunt trucks and is overrun by any enemy entering
 * its hex. On the warehouse hex it is safe, as trucks are (DESIGN.md 6.6,
 * 5.11).
 */
export function isExposedTraveller(state: GameState, unit: PlayerUnit): boolean {
  return unit.deploy === 'travelling' && unit.hex !== state.map.warehouse;
}

/** The unit standing on a hex, if any (at most one per hex; see {@link isStanding}). */
export function unitAt(state: GameState, hex: HexIndex): PlayerUnit | undefined {
  return state.units.find((u) => u.hex === hex && isStanding(u));
}

/** The enemy with this id, if it is on the map. */
export function findEnemy(state: GameState, id: number): Enemy | undefined {
  return state.enemies.find((e) => e.id === id);
}

/**
 * True for flying enemies (scout drones): the ground rules (stacking, cover,
 * pinning, bumps, overruns, ambushes, truck routing) ignore them
 * (DESIGN.md 5.27).
 */
export function isAirborne(rules: Rules, kind: EnemyKind): boolean {
  return rules.enemies[kind].movement === 'air';
}

/** Ground (non-flying) enemies on a hex, in spawn order: they count for stacking. */
export function groundEnemiesAt(state: GameState, rules: Rules, hex: HexIndex): Enemy[] {
  return state.enemies.filter((e) => e.hex === hex && !isAirborne(rules, e.kind));
}

/**
 * True if a ground enemy of `kind` fits on `hex`: at most 2 per hex, and at
 * most one of them armor (DESIGN.md 6.26). `leaving` is an enemy that gives
 * up its place there in the same step (a swap).
 */
export function hasRoomFor(
  state: GameState,
  rules: Rules,
  hex: HexIndex,
  kind: EnemyKind,
  leaving: Enemy | null = null,
): boolean {
  const there = groundEnemiesAt(state, rules, hex).filter((e) => e !== leaving);
  if (there.length >= rules.ai.maxEnemiesPerHex) return false;
  return (
    kind !== 'armor' || there.filter((e) => e.kind === 'armor').length < rules.ai.maxArmorPerHex
  );
}

/**
 * True if a jammer (EW truck) is within its range of `hex` (original spec,
 * "FPV spot" and "Detection"). With `onlyDetected`, only jammers the player
 * can see count: that is the chance the player is shown.
 */
export function isJammed(
  state: GameState,
  rules: Rules,
  grid: Grid,
  hex: HexIndex,
  onlyDetected: boolean,
): boolean {
  for (const e of state.enemies) {
    const jammer = rules.enemies[e.kind].jammer;
    if (jammer && (!onlyDetected || e.detected) && hexDistance(grid, e.hex, hex) <= jammer.range) {
      return true;
    }
  }
  return false;
}

/**
 * True if a truck is "in transit" and can be hunted or overrun: anything but
 * idle, and not on the warehouse hex (DESIGN.md 2.7 and 5.11).
 */
export function isInTransit(state: GameState, truck: Truck): boolean {
  return truck.status !== 'idle' && truck.hex !== state.map.warehouse;
}
