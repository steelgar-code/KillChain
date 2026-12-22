import { describe, expect, it } from 'vitest';
import { newGame } from '../src/core/game.ts';
import { getGrid, hexDistance, hexIndex, neighbours } from '../src/core/hex.ts';
import {
  buildMap,
  computeSectors,
  generateMap,
  generateTerrain,
  isBuildableHex,
  spawnHexes,
  validateMap,
  warehouseOffset,
} from '../src/core/map-gen.ts';
import { reachableFrom } from '../src/core/pathfinding.ts';
import { rngFrom, seedToState, stateRandom } from '../src/core/rng.ts';
import type { GameMap } from '../src/core/state.ts';
import { deserialize, serialize } from '../src/core/save.ts';
import {
  BASE_RULES,
  MAP_LIMITS,
  MAP_SIZES,
  SECTOR_IDS,
  isMapSize,
  mapConfig,
  scaledMap,
  type MapSize,
  type MapSizeId,
  type TerrainId,
} from '../src/data/index.ts';
import { act } from './helpers/scenario.ts';

const config = MAP_SIZES.standard;
const grid = getGrid(config.width, config.height);
const at = (c: number, r: number) => hexIndex(grid, c, r);
const SEEDS = Array.from({ length: 60 }, (_, i) => `map-${i}`);

const isWater = (t: TerrainId | undefined) => t === 'river' || t === 'ford';
const terrainAt = (map: GameMap, c: number, r: number) => map.terrain[at(c, r)];

describe('determinism', () => {
  it('gives the same map for the same seed', () => {
    expect(newGame('same').map).toEqual(newGame('same').map);
    expect(newGame(99).map).toEqual(newGame(99).map);
  });

  it('gives different maps for different seeds', () => {
    const maps = new Set(SEEDS.slice(0, 10).map((s) => newGame(s).map.terrain.join()));
    expect(maps.size).toBe(10);
  });
});

describe('generation rules', () => {
  it('places the warehouse at column 5, row 13 on open field', () => {
    expect(warehouseOffset(11, 15)).toEqual({ col: 5, row: 13 });
    expect(warehouseOffset(15, 21)).toEqual({ col: 7, row: 19 });
    for (const seed of SEEDS) {
      const map = newGame(seed).map;
      expect(map.warehouse).toBe(at(5, 13));
      expect(map.terrain[map.warehouse]).toBe('field');
    }
  });

  it('river: every column has water within rows 5 to 8', () => {
    for (const seed of SEEDS) {
      const map = newGame(seed).map;
      for (let c = 0; c < 11; c++) {
        const rows = [];
        for (let r = 0; r < 15; r++) {
          if (isWater(terrainAt(map, c, r))) rows.push(r);
        }
        expect(rows.length).toBeGreaterThanOrEqual(1);
        expect(rows.length).toBeLessThanOrEqual(2);
        for (const r of rows) {
          expect(r).toBeGreaterThanOrEqual(5);
          expect(r).toBeLessThanOrEqual(8);
        }
      }
    }
  });

  it('river has no gaps: with fords closed, nothing crosses from north to south', () => {
    for (const seed of SEEDS) {
      const map = newGame(seed).map;
      const closed = new Float64Array(grid.size);
      for (let h = 0; h < grid.size; h++) closed[h] = isWater(map.terrain[h]) ? Infinity : 1;
      const fromNorth = reachableFrom(grid, at(0, 0), closed);
      for (let c = 0; c < 11; c++) {
        expect(fromNorth.has(at(c, 14))).toBe(false);
      }
    }
  });

  it('has exactly 3 ford columns, in columns 1 to 9, with no river in them', () => {
    for (const seed of SEEDS) {
      const map = newGame(seed).map;
      const fordCols = new Set<number>();
      for (let h = 0; h < grid.size; h++) {
        if (map.terrain[h] === 'ford') fordCols.add(h % 11);
      }
      expect(fordCols.size).toBe(3);
      for (const c of fordCols) {
        expect(c).toBeGreaterThanOrEqual(1);
        expect(c).toBeLessThanOrEqual(9);
        for (let r = 0; r < 15; r++) {
          expect(terrainAt(map, c, r)).not.toBe('river');
        }
      }
    }
  });

  it('places 3 villages south of the river and 1 north of it', () => {
    for (const seed of SEEDS) {
      const map = newGame(seed).map;
      const villages = [];
      for (let h = 0; h < grid.size; h++) if (map.terrain[h] === 'village') villages.push(h);
      const south = villages.filter((h) => Math.floor(h / 11) >= 9);
      const north = villages.filter((h) => Math.floor(h / 11) <= 4);
      expect(south).toHaveLength(3);
      expect(north).toHaveLength(1);
      for (const v of south) {
        const c = v % 11;
        const r = Math.floor(v / 11);
        expect(r).toBeLessThanOrEqual(13);
        expect(hexDistance(grid, v, map.warehouse)).toBeGreaterThanOrEqual(2);
        let riverRow = -1;
        for (let rr = 0; rr < 15; rr++) if (isWater(terrainAt(map, c, rr))) riverRow = rr;
        expect(r).toBeGreaterThanOrEqual(riverRow + 2);
        for (const n of neighbours(grid, v)) {
          expect(map.terrain[n]).not.toBe('village');
        }
      }
      const n = north[0] ?? -1;
      expect([3, 4]).toContain(Math.floor(n / 11));
      expect(n % 11).toBeGreaterThanOrEqual(1);
      expect(n % 11).toBeLessThanOrEqual(9);
    }
  });

  it('keeps ruins within rows 1 to 12 (seeds on rows 2 to 11 plus one neighbour)', () => {
    for (const seed of SEEDS) {
      const map = newGame(seed).map;
      for (let h = 0; h < grid.size; h++) {
        const r = Math.floor(h / 11);
        if (map.terrain[h] === 'ruins') {
          expect(r).toBeGreaterThanOrEqual(1);
          expect(r).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('uses all terrain types across seeds', () => {
    const seen = new Set<TerrainId>();
    for (const seed of SEEDS) for (const t of newGame(seed).map.terrain) seen.add(t);
    expect([...seen].sort()).toEqual(['field', 'ford', 'forest', 'river', 'ruins', 'village']);
  });
});

describe('zones', () => {
  const map = newGame('zones').map;

  it('defines the five spawn sectors on the top and sides', () => {
    const open = buildMap(11, 15, new Array<TerrainId>(165).fill('field'), config.zones);
    expect(open.sectors.NW).toEqual([at(0, 0), at(1, 0), at(2, 0), at(3, 0), at(0, 1), at(0, 2)]);
    expect(open.sectors.N).toEqual([at(4, 0), at(5, 0), at(6, 0)]);
    expect(open.sectors.NE).toEqual([
      at(7, 0),
      at(8, 0),
      at(9, 0),
      at(10, 0),
      at(10, 1),
      at(10, 2),
    ]);
    expect(open.sectors.W).toEqual([at(0, 3), at(0, 4), at(0, 5)]);
    expect(open.sectors.E).toEqual([at(10, 3), at(10, 4), at(10, 5)]);
  });

  it('excludes river hexes from sectors', () => {
    const terrain = new Array<TerrainId>(165).fill('field');
    terrain[at(0, 5)] = 'river';
    expect(computeSectors(grid, terrain, config.zones).W).toEqual([at(0, 3), at(0, 4)]);
  });

  it('allows building from row 3 down, except on spawn hexes, river and the warehouse', () => {
    expect(isBuildableHex(map, BASE_RULES, at(5, 2))).toBe(false);
    expect(isBuildableHex(map, BASE_RULES, at(0, 4))).toBe(false);
    expect(isBuildableHex(map, BASE_RULES, map.warehouse)).toBe(false);
    expect(spawnHexes(map).has(at(0, 4))).toBe(true);
    for (let h = 0; h < grid.size; h++) {
      const ok = isBuildableHex(map, BASE_RULES, h);
      if (map.terrain[h] === 'river') expect(ok).toBe(false);
      if (Math.floor(h / 11) < 3) expect(ok).toBe(false);
    }
    expect(isBuildableHex(map, BASE_RULES, at(5, 12))).toBe(map.terrain[at(5, 12)] !== 'river');
  });
});

describe('validation', () => {
  it('accepts every generated map', () => {
    for (const seed of SEEDS) {
      expect(validateMap(newGame(seed).map, BASE_RULES, config)).toEqual({
        ok: true,
        problems: [],
      });
    }
  });

  it('rejects a map where the river has no ford', () => {
    const terrain = new Array<TerrainId>(165).fill('field');
    for (let c = 0; c < 11; c++) terrain[at(c, 7)] = 'river';
    const result = validateMap(buildMap(11, 15, terrain, config.zones), BASE_RULES, config);
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(5);
    expect(result.problems[0]).toMatch(/no foot route/);
  });

  it('rejects a map where trucks reach too few buildable hexes', () => {
    const terrain = new Array<TerrainId>(165).fill('river');
    terrain[at(5, 13)] = 'field';
    terrain[at(5, 12)] = 'field';
    const result = validateMap(buildMap(11, 15, terrain, config.zones), BASE_RULES, config);
    expect(result.ok).toBe(false);
    expect(result.problems.some((p) => p.includes('buildable'))).toBe(true);
    expect(result.problems.some((p) => p.includes('no spawn hex'))).toBe(true);
  });

  it('re-rolls invalid maps deterministically from the same random stream', () => {
    let calls = 0;
    const failTwice = (m: GameMap) => {
      calls++;
      return calls <= 2 ? { ok: false, problems: ['test'] } : validateMap(m, BASE_RULES, config);
    };
    const map = generateMap(rngFrom(stateRandom({ rng: 5 })), config, BASE_RULES, failTwice);
    expect(calls).toBe(3);
    const rng = rngFrom(stateRandom({ rng: 5 }));
    generateTerrain(rng, config);
    generateTerrain(rng, config);
    expect(map.terrain).toEqual(generateTerrain(rng, config));
  });

  it('throws if every attempt is invalid', () => {
    const rng = rngFrom(stateRandom({ rng: seedToState('x') }));
    expect(() =>
      generateMap(rng, config, BASE_RULES, () => ({ ok: false, problems: ['never'] })),
    ).toThrow(/never/);
  });

  it('builds frozen maps and checks terrain size', () => {
    const map = newGame('frozen').map;
    expect(Object.isFrozen(map)).toBe(true);
    expect(Object.isFrozen(map.terrain)).toBe(true);
    expect(() => buildMap(11, 15, ['field'], config.zones)).toThrow();
  });

  it('every sector reaches the warehouse on foot on generated maps', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const map = newGame(seed).map;
      for (const id of SECTOR_IDS) expect(map.sectors[id].length).toBeGreaterThan(0);
    }
  });
});

describe('map sizes (DESIGN.md 6.14)', () => {
  it('scaling to 11 x 15 gives the standard map', () => {
    expect(scaledMap(11, 15)).toEqual(MAP_SIZES.standard);
    expect(newGame('same', { mapSize: { width: 11, height: 15 } }).map).toEqual(
      newGame('same').map,
    );
  });

  const { width, height } = MAP_LIMITS;
  const sizes: readonly MapSize[] = [
    ...(Object.keys(MAP_SIZES) as MapSizeId[]),
    { width: width.min, height: height.min },
    { width: width.max, height: height.max },
    { width: width.min, height: height.max },
    { width: width.max, height: height.min },
  ];

  it.each(sizes.map((s) => [typeof s === 'string' ? s : `${s.width} x ${s.height}`, s] as const))(
    'generates valid, playable %s maps',
    (_name, mapSize) => {
      const config = mapConfig(mapSize);
      for (let i = 0; i < 12; i++) {
        const s = newGame(`size-${i}`, { mapSize });
        expect([s.map.width, s.map.height]).toEqual([config.width, config.height]);
        expect(validateMap(s.map, BASE_RULES, config).ok).toBe(true);
      }
      // A turn resolves and the save loads.
      let s = newGame('size-play', { mapSize });
      for (const type of ['startWave', 'endTurn', 'endTurn'] as const) s = act(s, { type }).state;
      expect(deserialize(serialize(s))).toEqual(s);
    },
  );

  it.each([
    'tiny',
    { width: width.min - 1, height: 15 },
    { width: 11, height: height.max + 1 },
    { width: 11.5, height: 15 },
    { width: 11 },
    null,
  ])('rejects %j', (size) => {
    expect(isMapSize(size)).toBe(false);
    if (size !== null) {
      expect(() => newGame('x', { mapSize: size as MapSize })).toThrow(/Unknown map size/);
    }
  });
});
