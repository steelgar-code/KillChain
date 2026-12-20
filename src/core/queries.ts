/**
 * Small read-only helpers over a state, shared by the rules, `view` and
 * `legalActions`.
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import type { Enemy, GameState, PlayerUnit, Truck } from './state.ts';

/** The unit with this id, if it exists. */
export function findUnit(state: GameState, id: number): PlayerUnit | undefined {
  return state.units.find((u) => u.id === id);
}

/** The unit standing on a hex, if any (at most one per hex). */
export function unitAt(state: GameState, hex: HexIndex): PlayerUnit | undefined {
  return state.units.find((u) => u.hex === hex);
}

/** The enemy with this id, if it is on the map. */
export function findEnemy(state: GameState, id: number): Enemy | undefined {
  return state.enemies.find((e) => e.id === id);
}

/** Enemies on a hex, in spawn order. */
export function enemiesAt(state: GameState, hex: HexIndex): Enemy[] {
  return state.enemies.filter((e) => e.hex === hex);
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

/** Supply income per turn: base + every village not raided (original spec, "Supply and economy"). */
export function incomePerTurn(state: GameState, rules: Rules): number {
  let income = rules.economy.baseIncome;
  const terrain = state.map.terrain;
  for (let i = 0; i < terrain.length; i++) {
    const t = terrain[i];
    if (t !== undefined && (state.raided[i] ?? 0) === 0) {
      income += rules.terrain[t].income;
    }
  }
  return income;
}

/**
 * True if a truck is "in transit" and can be hunted or overrun: anything but
 * idle, and not on the warehouse hex (DESIGN.md 2.7; clarification 13).
 */
export function isInTransit(state: GameState, truck: Truck): boolean {
  return truck.status !== 'idle' && truck.hex !== state.map.warehouse;
}
