/**
 * Map analysis shared by the heuristic bots: distances to the warehouse,
 * truck-travel distances and "approach heat", an estimate of where enemies of
 * a given sector walk. Everything is computed from a {@link PlayerView}
 * (terrain, warehouse, sectors, terrain costs), i.e. from public information.
 *
 * @module
 */
import {
  getGrid,
  hexDistance,
  hexesWithin,
  SECTOR_IDS,
  type Grid,
  type HexIndex,
  type PlayerView,
  type SectorId,
} from '../../core/index.ts';

/** Reads `arr[i]` with a default (the project uses `noUncheckedIndexedAccess`). */
export function at<T>(arr: ArrayLike<T>, i: number, fallback: T): T {
  return i >= 0 && i < arr.length ? (arr[i] ?? fallback) : fallback;
}

/** One spawn hex's walk to the warehouse. */
export interface SectorPath {
  readonly hexes: readonly HexIndex[];
  /** Foot cost already walked when standing on `hexes[i]`. */
  readonly walked: readonly number[];
}

/** Static facts about one game's map, computed once per game. */
export interface MapInfo {
  readonly grid: Grid;
  readonly warehouse: HexIndex;
  /** Hex distance to the warehouse. */
  readonly dw: readonly number[];
  /** Foot travel cost from the warehouse (infinity if unreachable). */
  readonly footCost: readonly number[];
  /** Vehicle (truck) travel cost from the warehouse (infinity if unreachable). */
  readonly truckCost: readonly number[];
  /** Per sector: how often enemies spawning there would walk over each hex. */
  readonly sectorHeat: Readonly<Record<SectorId, readonly number[]>>;
  /** Per sector: the walked path of each spawn hex, with foot cost walked so far. */
  readonly sectorPaths: Readonly<Record<SectorId, readonly SectorPath[]>>;
  /** Hexes within radius r of each hex, by r in 1..6 (index = hex). */
  within(hex: HexIndex, radius: number): readonly HexIndex[];
}

/** Dijkstra from `source` over hexes, entering a hex costs `cost[hex]` (null = blocked). */
function dijkstra(grid: Grid, source: HexIndex, cost: readonly (number | null)[]): number[] {
  const dist = new Array<number>(grid.size).fill(Infinity);
  const done = new Array<boolean>(grid.size).fill(false);
  dist[source] = 0;
  for (;;) {
    let best = -1;
    let bestD = Infinity;
    for (let h = 0; h < grid.size; h++) {
      const d = at(dist, h, Infinity);
      if (!at(done, h, true) && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best < 0) break;
    done[best] = true;
    for (const n of grid.neighbours[best] ?? []) {
      const c = at(cost, n, null);
      if (c !== null && bestD + c < at(dist, n, Infinity)) {
        dist[n] = bestD + c;
      }
    }
  }
  return dist;
}

/** Analyses a map. Pure; call once per game and cache. */
export function analyseMap(v: PlayerView): MapInfo {
  const grid = getGrid(v.width, v.height);
  const footCosts = v.terrain.map((t) => v.rules.terrain[t].moveCost.foot);
  const vehCosts = v.terrain.map((t) => v.rules.terrain[t].moveCost.vehicle);
  const footCost = dijkstra(grid, v.warehouse, footCosts);
  const truckCost = dijkstra(grid, v.warehouse, vehCosts);
  const dw = Array.from({ length: grid.size }, (_, h) => hexDistance(grid, h, v.warehouse));

  const sectorHeat = {} as Record<SectorId, number[]>;
  const sectorPaths = {} as Record<SectorId, SectorPath[]>;
  for (const id of SECTOR_IDS) {
    const heat = new Array<number>(grid.size).fill(0);
    const spawns = v.sectors[id];
    const paths: SectorPath[] = [];
    sectorPaths[id] = paths;
    for (const spawn of spawns) {
      let cur = spawn;
      const hexes: HexIndex[] = [];
      const walked: number[] = [];
      let total = 0;
      for (let guard = 0; guard < grid.size && cur !== v.warehouse; guard++) {
        heat[cur] = at(heat, cur, 0) + 1 / spawns.length;
        hexes.push(cur);
        walked.push(total);
        let next = cur;
        let nextCost = at(footCost, cur, Infinity);
        for (const n of grid.neighbours[cur] ?? []) {
          const c = at(footCost, n, Infinity);
          if (c < nextCost) {
            next = n;
            nextCost = c;
          }
        }
        if (next === cur) break;
        total += at(footCosts, next, null) ?? 1;
        cur = next;
      }
      paths.push({ hexes, walked });
    }
    // Enemies spread around the shortest line: add a share to the neighbours.
    sectorHeat[id] = heat.map((x, h) => {
      let around = 0;
      for (const n of grid.neighbours[h] ?? []) around += at(heat, n, 0);
      return x + 0.35 * around;
    });
  }

  const cache = new Map<number, readonly HexIndex[]>();
  return {
    grid,
    warehouse: v.warehouse,
    dw,
    footCost,
    truckCost,
    sectorHeat,
    sectorPaths,
    within: (hex, radius) => {
      const key = hex * 16 + radius;
      let r = cache.get(key);
      if (!r) {
        r = hexesWithin(grid, hex, radius);
        cache.set(key, r);
      }
      return r;
    },
  };
}

/**
 * Approach heat for the coming wave: sectors named by the intel count fully,
 * the others a little (the intel may include a false sector and a wave may
 * come from two sectors), plus a share of the enemy memory overlay.
 */
export function approachHeat(info: MapInfo, v: PlayerView): number[] {
  const heat = new Array<number>(info.grid.size).fill(0);
  const likely = new Set(v.intel.sectors);
  for (const id of SECTOR_IDS) {
    const w = likely.has(id) ? 1 : 0.2;
    const sh = info.sectorHeat[id];
    for (let h = 0; h < heat.length; h++) heat[h] = at(heat, h, 0) + w * at(sh, h, 0);
  }
  let maxDanger = 0;
  for (const d of v.danger) maxDanger = Math.max(maxDanger, d);
  if (maxDanger > 0) {
    for (let h = 0; h < heat.length; h++) {
      heat[h] = at(heat, h, 0) + (0.3 * at(v.danger, h, 0)) / maxDanger;
    }
  }
  return heat;
}

/**
 * Where enemies are expected on wave turn `turn` (default: the current one):
 * like {@link approachHeat} but only the stretch of each path an enemy that
 * spawned a few turns ago would have reached by then (infantry speed with the
 * move bank, spawns spread over the first turns), plus a faint static share.
 * Used to aim UAVs, whose orders take effect on the next turn.
 */
export function frontHeat(info: MapInfo, v: PlayerView, turn: number = v.turn): number[] {
  const heat = approachHeat(info, v).map((x) => 0.15 * x);
  const likely = new Set(v.intel.sectors);
  const speed = 1.0;
  for (const id of SECTOR_IDS) {
    const w = likely.has(id) ? 1 : 0.2;
    const paths = info.sectorPaths[id];
    for (const p of paths) {
      for (let i = 0; i < p.hexes.length; i++) {
        let k = 0;
        for (let delay = 0; delay <= 3; delay++) {
          const off = at(p.walked, i, 0) - speed * (turn - delay);
          k += Math.exp(-(off * off) / 4.5);
        }
        const h = at(p.hexes, i, 0);
        heat[h] = at(heat, h, 0) + ((w * k) / (4 * Math.max(1, paths.length))) * 3;
      }
    }
  }
  return heat;
}
