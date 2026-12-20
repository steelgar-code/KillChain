/**
 * Seeded map generation (original spec, "Map and terrain": generation rules,
 * zones, and the v1 seed validation).
 *
 * The generator follows the spec's six steps (fill, forest blobs, ruins,
 * river with fords, villages, warehouse clearing) using the parameters of a
 * {@link MapGenConfig}. Each attempt is validated; an invalid map is re-rolled
 * from the same random stream, so the result is still a pure function of the
 * seed.
 *
 * @module
 */
import { SECTOR_IDS } from '../data/index.ts';
import type { MapGenConfig, Rules, SectorId, TerrainId } from '../data/index.ts';
import {
  getGrid,
  hexDistance,
  hexIndex,
  neighbours,
  type Grid,
  type HexIndex,
  type OffsetCoord,
} from './hex.ts';
import { reachableFrom, terrainCostField } from './pathfinding.ts';
import type { Rng } from './rng.ts';
import type { GameMap } from './state.ts';

/**
 * Warehouse position for a grid size: the middle column, second-to-last row
 * (column 5, row 13 on the 11 x 15 map).
 */
export function warehouseOffset(width: number, height: number): OffsetCoord {
  return { col: Math.floor(width / 2), row: Math.max(0, height - 2) };
}

/**
 * Spawn sectors (original spec, "Zones"): north-west, north and north-east
 * split row 0 (plus the top of each side column for the corners); west and
 * east are side-column rows. River hexes are excluded.
 */
export function computeSectors(
  grid: Grid,
  terrain: readonly TerrainId[],
  zones: MapGenConfig['zones'],
): Record<SectorId, HexIndex[]> {
  const { width, height } = grid;
  const sectors: Record<SectorId, HexIndex[]> = { NW: [], N: [], NE: [], W: [], E: [] };
  const northWidth = Math.min(zones.northSectorWidth, width);
  const nwEnd = Math.floor((width - northWidth) / 2);
  const add = (sector: SectorId, col: number, row: number): void => {
    if (row < 0 || row >= height || col < 0 || col >= width) {
      return;
    }
    const h = hexIndex(grid, col, row);
    if (terrain[h] !== 'river' && !Object.values(sectors).some((list) => list.includes(h))) {
      sectors[sector].push(h);
    }
  };
  for (let c = 0; c < width; c++) {
    add(c < nwEnd ? 'NW' : c < nwEnd + northWidth ? 'N' : 'NE', c, 0);
  }
  for (let r = zones.cornerRows.min; r <= zones.cornerRows.max; r++) {
    add('NW', 0, r);
    add('NE', width - 1, r);
  }
  for (let r = zones.sideRows.min; r <= zones.sideRows.max; r++) {
    add('W', 0, r);
    add('E', width - 1, r);
  }
  return sectors;
}

const spawnSetCache = new WeakMap<GameMap, ReadonlySet<HexIndex>>();

/** All spawn hexes of a map (cached per map instance). */
export function spawnHexes(map: GameMap): ReadonlySet<HexIndex> {
  let set = spawnSetCache.get(map);
  if (!set) {
    set = new Set(SECTOR_IDS.flatMap((s) => map.sectors[s]));
    spawnSetCache.set(map, set);
  }
  return set;
}

/**
 * True if the player may build on this hex, ignoring units already there
 * (original spec, "Zones"): rows from `buildMinRow` down, buildable terrain
 * (not river; fords are buildable, DESIGN.md 5.17), not a spawn hex and not
 * the warehouse.
 */
export function isBuildableHex(map: GameMap, rules: Rules, hex: HexIndex): boolean {
  const t = map.terrain[hex];
  return (
    t !== undefined &&
    rules.terrain[t].buildable &&
    Math.floor(hex / map.width) >= map.buildMinRow &&
    hex !== map.warehouse &&
    !spawnHexes(map).has(hex)
  );
}

/** Generates the terrain of one attempt (spec generation steps 1 to 6). */
export function generateTerrain(rng: Rng, config: MapGenConfig): TerrainId[] {
  const { width, height } = config;
  const grid = getGrid(width, height);
  const t = new Array<TerrainId>(grid.size).fill('field');
  const randomRow = (min: number, max: number): number => rng.intBetween(min, max);

  // 2. Forest blobs: a seed hex, its neighbours at p, theirs at p * factor.
  const { forest } = config;
  for (let k = 0; k < forest.blobs; k++) {
    const seed = hexIndex(grid, rng.int(width), randomRow(forest.rows.min, forest.rows.max));
    t[seed] = 'forest';
    for (const n of neighbours(grid, seed)) {
      if (rng.chance(forest.spreadChance)) {
        t[n] = 'forest';
        for (const m of neighbours(grid, n)) {
          if (rng.chance(forest.spreadChance * forest.secondRingFactor)) {
            t[m] = 'forest';
          }
        }
      }
    }
  }

  // 3. Ruins, each with a chance of one extra neighbour.
  const { ruins } = config;
  for (let k = 0; k < ruins.count; k++) {
    const h = hexIndex(grid, rng.int(width), randomRow(ruins.rows.min, ruins.rows.max));
    t[h] = 'ruins';
    const extra = rng.pick(neighbours(grid, h));
    if (rng.chance(ruins.extraChance)) {
      t[extra] = 'ruins';
    }
  }

  // 4. River: crosses left to right, shifting rows; on a shift both rows of
  //    the column are water, so the barrier has no gaps. Some columns are fords.
  const { river } = config;
  const fordCols = new Set<number>();
  const fordSpan = width - 2 * river.fordColumnMargin;
  const fordCount = Math.min(river.fords, Math.max(0, fordSpan));
  while (fordCols.size < fordCount) {
    fordCols.add(river.fordColumnMargin + rng.int(fordSpan));
  }
  let rr = rng.pick(river.startRows);
  for (let c = 0; c < width; c++) {
    const prev = rr;
    if (c > 0 && rng.chance(river.shiftChance)) {
      const step = rng.chance(0.5) ? -1 : 1;
      rr = Math.max(river.rows.min, Math.min(river.rows.max, rr + step));
    }
    const water: TerrainId = fordCols.has(c) ? 'ford' : 'river';
    t[hexIndex(grid, c, rr)] = water;
    if (prev !== rr) {
      t[hexIndex(grid, c, prev)] = water;
    }
  }
  const riverRow = (c: number): number => {
    for (let r = height - 1; r >= 0; r--) {
      const v = t[hexIndex(grid, c, r)];
      if (v === 'river' || v === 'ford') {
        return r;
      }
    }
    return river.rows.max;
  };

  // 5. Villages: south of the river (away from the warehouse, not adjacent to
  //    each other), then north of it.
  const wh = warehouseOffset(width, height);
  const warehouse = hexIndex(grid, wh.col, wh.row);
  const south = config.villages.south;
  for (let placed = 0, tries = 0; placed < south.count && tries < south.attempts; tries++) {
    const c = rng.int(width);
    const r = randomRow(south.rows.min, south.rows.max);
    const h = hexIndex(grid, c, r);
    if (
      r < riverRow(c) + south.minRowsBelowRiver ||
      hexDistance(grid, h, warehouse) < south.minWarehouseDistance ||
      t[h] === 'village' ||
      neighbours(grid, h).some((n) => t[n] === 'village')
    ) {
      continue;
    }
    t[h] = 'village';
    placed++;
  }
  const north = config.villages.north;
  for (let placed = 0, tries = 0; placed < north.count && tries < north.attempts; tries++) {
    const c = north.columnMargin + rng.int(Math.max(1, width - 2 * north.columnMargin));
    const h = hexIndex(grid, c, randomRow(north.rows.min, north.rows.max));
    if (t[h] === 'river' || t[h] === 'ford' || t[h] === 'village') {
      continue;
    }
    t[h] = 'village';
    placed++;
  }

  // 6. The warehouse hex is always open field.
  t[warehouse] = 'field';
  return t;
}

/** Builds a frozen {@link GameMap} from terrain. */
export function buildMap(
  width: number,
  height: number,
  terrain: readonly TerrainId[],
  zones: MapGenConfig['zones'],
  warehouse?: HexIndex,
): GameMap {
  const grid = getGrid(width, height);
  if (terrain.length !== grid.size) {
    throw new Error(`Terrain has ${terrain.length} hexes, expected ${grid.size}`);
  }
  const wh = warehouseOffset(width, height);
  const sectors = computeSectors(grid, terrain, zones);
  for (const id of SECTOR_IDS) {
    Object.freeze(sectors[id]);
  }
  return Object.freeze({
    width,
    height,
    terrain: Object.freeze([...terrain]),
    warehouse: warehouse ?? hexIndex(grid, wh.col, wh.row),
    sectors: Object.freeze(sectors),
    buildMinRow: zones.buildMinRow,
  });
}

/** Result of {@link validateMap}. */
export interface MapValidation {
  readonly ok: boolean;
  /** Human-readable problems; empty when ok. */
  readonly problems: readonly string[];
}

/**
 * Seed validation (original spec, v1 note under "Zones"; adapted to trucks):
 * every spawn sector has a foot route to the warehouse, and trucks can reach
 * at least `minTruckReachableBuildable` buildable hexes from the warehouse.
 */
export function validateMap(map: GameMap, rules: Rules, config: MapGenConfig): MapValidation {
  const grid = getGrid(map.width, map.height);
  const problems: string[] = [];
  const foot = reachableFrom(grid, map.warehouse, terrainCostField(map.terrain, rules, 'foot'));
  for (const id of SECTOR_IDS) {
    const hexes = map.sectors[id];
    if (hexes.length === 0) {
      problems.push(`Sector ${id} has no spawn hex`);
    } else if (!hexes.some((h) => foot.has(h))) {
      problems.push(`Sector ${id} has no foot route to the warehouse`);
    }
  }
  const truck = reachableFrom(grid, map.warehouse, terrainCostField(map.terrain, rules, 'vehicle'));
  let buildable = 0;
  for (const h of truck) {
    if (isBuildableHex(map, rules, h)) {
      buildable++;
    }
  }
  const min = config.validation.minTruckReachableBuildable;
  if (buildable < min) {
    problems.push(`Only ${buildable} buildable hexes reachable by truck (need ${min})`);
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Generates a valid map. Invalid attempts are re-rolled from the same random
 * stream (deterministic). Throws only if `validation.maxAttempts` attempts in
 * a row fail, which the standard parameters never produce.
 *
 * @param validate - the validator; tests may inject one.
 */
export function generateMap(
  rng: Rng,
  config: MapGenConfig,
  rules: Rules,
  validate: (map: GameMap, rules: Rules, config: MapGenConfig) => MapValidation = validateMap,
): GameMap {
  let last: MapValidation = { ok: false, problems: [] };
  for (let attempt = 0; attempt < config.validation.maxAttempts; attempt++) {
    const terrain = generateTerrain(rng, config);
    const map = buildMap(config.width, config.height, terrain, config.zones);
    last = validate(map, rules, config);
    if (last.ok) {
      return map;
    }
  }
  throw new Error(`Map generation failed: ${last.problems.join('; ')}`);
}
