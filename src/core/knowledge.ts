/**
 * What the player knows: detected enemies, last-seen markers and sensor
 * coverage. Truck routing (DESIGN.md 2.4) is built only from this knowledge,
 * so a truck never "knows" where an undetected enemy is.
 *
 * @module
 */
import type { EnemyKind, Rules } from '../data/index.ts';
import { hexDistance, neighbours, type Grid, type HexIndex } from './hex.ts';
import { dijkstra, type CostField, type ShortestPaths } from './pathfinding.ts';
import { isAirborne, isReady } from './queries.ts';
import { moveCost } from './rules.ts';
import { groundSight } from './sight.ts';
import type { Enemy, GameState } from './state.ts';

/** A "?" marker where an enemy was last seen (original spec, "Last seen"). */
export interface LastSeenMarker {
  readonly hex: HexIndex;
  readonly enemyKind: EnemyKind;
  /** Turns since the sighting: 1 or 2 (the marker fades with age). */
  readonly age: number;
}

/**
 * Turns since a hidden enemy was seen, while its last-seen marker is on the
 * map (1 to `sensors.lastSeenTurns`), else `null`.
 */
export function lastSeenAge(
  state: Pick<GameState, 'turn'>,
  rules: Pick<Rules, 'sensors'>,
  enemy: Pick<Enemy, 'detected' | 'lastSeenHex' | 'lastSeenTurn'>,
): number | null {
  if (enemy.detected || enemy.lastSeenHex === null || enemy.lastSeenTurn === null) return null;
  const age = state.turn - enemy.lastSeenTurn;
  return age >= 1 && age <= rules.sensors.lastSeenTurns ? age : null;
}

/**
 * Last-seen markers: enemies not detected now that were seen within the last
 * `sensors.lastSeenTurns` turns, at the hex where they were seen.
 */
export function lastSeenMarkers(state: GameState, rules: Rules): LastSeenMarker[] {
  const out: LastSeenMarker[] = [];
  for (const e of state.enemies) {
    const age = lastSeenAge(state, rules, e);
    if (age !== null && e.lastSeenHex !== null) {
      out.push({ hex: e.lastSeenHex, enemyKind: e.kind, age });
    }
  }
  return out;
}

/**
 * Truck route cost per hex (DESIGN.md 2.4), from player knowledge only:
 * - vehicle terrain cost (river impassable);
 * - hexes holding a detected enemy or a revealed mine are impassable
 *   (hidden mines are not known; DESIGN.md 5.28);
 * - +`enemyAdjacentPenalty` (3) for a hex adjacent to any detected enemy;
 * - +`lastSeenPenalty` (1.5) for a hex holding a last-seen marker.
 *
 * Each penalty counts once per hex (DESIGN.md 5.10). Flying enemies (scout
 * drones) and their markers are ignored: they cannot harm a truck
 * (DESIGN.md 5.27).
 */
export function truckCostField(state: GameState, rules: Rules, grid: Grid): CostField {
  const field = new Float64Array(grid.size);
  const terrain = state.map.terrain;
  for (let h = 0; h < grid.size; h++) {
    field[h] = moveCost(rules, 'vehicle', terrain[h] ?? 'river');
  }
  const blocked = new Set<HexIndex>();
  const adjacent = new Set<HexIndex>();
  for (const e of state.enemies) {
    if (e.detected && !isAirborne(rules, e.kind)) {
      blocked.add(e.hex);
      for (const n of neighbours(grid, e.hex)) {
        adjacent.add(n);
      }
    }
  }
  for (const h of adjacent) {
    field[h] = (field[h] ?? 0) + rules.logistics.enemyAdjacentPenalty;
  }
  const marked = new Set(
    lastSeenMarkers(state, rules)
      .filter((m) => !isAirborne(rules, m.enemyKind))
      .map((m) => m.hex),
  );
  for (const h of marked) {
    field[h] = (field[h] ?? 0) + rules.logistics.lastSeenPenalty;
  }
  for (const m of state.mines) {
    if (m.revealed) {
      blocked.add(m.hex);
    }
  }
  for (const h of blocked) {
    field[h] = Infinity;
  }
  return field;
}

/** Truck routes from the warehouse under current knowledge. */
export function truckRoutesFromWarehouse(
  state: GameState,
  rules: Rules,
  grid: Grid,
): ShortestPaths {
  return dijkstra(grid, state.map.warehouse, truckCostField(state, rules, grid));
}

/** Sensor coverage of a hex as shown on the map. */
export type Coverage = 0 | 1 | 2 | 3;

/**
 * Observed coverage per hex (original spec, "Coverage shading"): 2 = within a
 * flying UAV's loiter radius, 1 = in the view of a ready outpost (DESIGN.md
 * 6.6) or the warehouse (forest blocks it, 6.23), 3 = searched by an FPV drone
 * this turn and seen by nothing else (6.24), 0 = unobserved.
 */
export function coverage(state: GameState, rules: Rules, grid: Grid): Coverage[] {
  const out = new Array<Coverage>(grid.size).fill(0);
  const ground: HexIndex[] = [state.map.warehouse];
  const uavs: HexIndex[] = [];
  const searches: HexIndex[] = [];
  for (const u of state.units) {
    if (u.kind === 'outpost' && isReady(u)) {
      ground.push(u.hex);
    } else if (u.kind === 'recon' && u.uav.status === 'flying') {
      uavs.push(u.uav.center);
    } else if (u.kind === 'fpv' && u.searched !== null) {
      searches.push(u.searched);
    }
  }
  const seen = new Set(ground.flatMap((g) => groundSight(rules, grid, state.map.terrain, g)));
  const radius = rules.units.recon.loiterRadius;
  for (let h = 0; h < grid.size; h++) {
    if (uavs.some((c) => hexDistance(grid, c, h) <= radius)) {
      out[h] = 2;
    } else if (seen.has(h)) {
      out[h] = 1;
    } else if (searches.some((c) => hexDistance(grid, c, h) <= rules.units.fpv.scoutRadius)) {
      out[h] = 3;
    }
  }
  return out;
}
