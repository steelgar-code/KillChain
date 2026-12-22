/**
 * Map generation parameters (original spec, "Map and terrain", generation
 * rules and zones). Row numbers are for the given map size; v1 adds more sizes
 * by adding entries to {@link MAP_SIZES}. Every size but `standard` is the
 * standard map scaled ({@link scaledMap}), and none of them is balanced yet
 * (DESIGN.md 6.14).
 *
 * @module
 */

/** Map size presets. M1 has only the prototype's 11 x 15 map. */
export type MapSizeId = 'small' | 'standard' | 'large' | 'veryLarge' | 'huge';

/** A map size chosen freely by the player, in hexes. */
export interface CustomMapSize {
  readonly width: number;
  readonly height: number;
}

/** The map size of a game: a preset or a custom size (DESIGN.md 6.14). */
export type MapSize = MapSizeId | CustomMapSize;

/** Limits of a custom map size, in hexes. */
export const MAP_LIMITS = {
  width: { min: 7, max: 31 },
  height: { min: 9, max: 41 },
} as const;

/** Enemy spawn sectors (original spec, "Zones"). */
export type SectorId = 'NW' | 'N' | 'NE' | 'W' | 'E';

/** Sectors in a fixed order (intel lists them in this order). */
export const SECTOR_IDS: readonly SectorId[] = ['NW', 'N', 'NE', 'W', 'E'];

/** Player-facing sector names. */
export const SECTOR_NAMES: Readonly<Record<SectorId, string>> = {
  NW: 'north-west',
  N: 'north',
  NE: 'north-east',
  W: 'west',
  E: 'east',
};

/** An inclusive row range. */
export interface RowRange {
  readonly min: number;
  readonly max: number;
}

/** All parameters of the map generator for one map size. */
export interface MapGenConfig {
  readonly width: number;
  readonly height: number;
  /** Forest blobs: a seed hex, each neighbour at `spreadChance`, theirs at `spreadChance * secondRingFactor`. */
  readonly forest: {
    readonly blobs: number;
    readonly rows: RowRange;
    readonly spreadChance: number;
    readonly secondRingFactor: number;
  };
  /** Ruin hexes, each with a chance of one extra neighbour. */
  readonly ruins: { readonly count: number; readonly rows: RowRange; readonly extraChance: number };
  /** The river crosses left to right and shifts rows; fords are the only crossings. */
  readonly river: {
    readonly startRows: readonly number[];
    readonly shiftChance: number;
    readonly rows: RowRange;
    readonly fords: number;
    /** Fords are never placed in this many columns at each map edge. */
    readonly fordColumnMargin: number;
  };
  readonly villages: {
    /** Villages south of the river. */
    readonly south: {
      readonly count: number;
      readonly rows: RowRange;
      readonly minWarehouseDistance: number;
      /** A village must be at least this many rows below the river in its column. */
      readonly minRowsBelowRiver: number;
      readonly attempts: number;
    };
    /** Villages north of the river. */
    readonly north: {
      readonly count: number;
      readonly rows: RowRange;
      readonly columnMargin: number;
      readonly attempts: number;
    };
  };
  readonly zones: {
    /** The player builds only on rows >= this. */
    readonly buildMinRow: number;
    /** Width of the north sector on row 0 (centred). */
    readonly northSectorWidth: number;
    /** Side-column rows that belong to the NW / NE corner sectors. */
    readonly cornerRows: RowRange;
    /** Side-column rows of the W / E sectors. */
    readonly sideRows: RowRange;
  };
  /** Seed validation (original spec, v1 note under "Zones"). */
  readonly validation: {
    readonly minTruckReachableBuildable: number;
    readonly maxAttempts: number;
  };
}

/** Generator parameters of the standard map. */
const STANDARD_MAP: MapGenConfig = {
  width: 11,
  height: 15,
  forest: { blobs: 7, rows: { min: 1, max: 12 }, spreadChance: 0.55, secondRingFactor: 0.4 },
  ruins: { count: 4, rows: { min: 2, max: 11 }, extraChance: 0.6 },
  river: {
    startRows: [6, 7],
    shiftChance: 0.35,
    rows: { min: 5, max: 8 },
    fords: 3,
    fordColumnMargin: 1,
  },
  villages: {
    south: {
      count: 3,
      rows: { min: 9, max: 13 },
      minWarehouseDistance: 2,
      minRowsBelowRiver: 2,
      attempts: 300,
    },
    north: { count: 1, rows: { min: 3, max: 4 }, columnMargin: 1, attempts: 300 },
  },
  zones: {
    buildMinRow: 3,
    northSectorWidth: 3,
    cornerRows: { min: 1, max: 2 },
    sideRows: { min: 3, max: 5 },
  },
  validation: { minTruckReachableBuildable: 8, maxAttempts: 25 },
};

/**
 * Generator parameters of a map of any size: the standard map with its row
 * bands stretched to the height, its feature counts scaled by area and its
 * fords and north sector by width. `scaledMap(11, 15)` is the standard map.
 */
export function scaledMap(width: number, height: number): MapGenConfig {
  const std = STANDARD_MAP;
  const row = (r: number): number => Math.round((r * (height - 1)) / (std.height - 1));
  const rows = (r: RowRange): RowRange => ({ min: row(r.min), max: row(r.max) });
  const area = (width * height) / (std.width * std.height);
  const byArea = (n: number): number => Math.max(1, Math.round(n * area));
  const byWidth = (n: number): number => Math.round((n * width) / std.width);
  const { south, north } = std.villages;
  // No gap between the corner and the side rows, whatever the rounding.
  const sideMin = row(std.zones.sideRows.min);
  return {
    width,
    height,
    forest: { ...std.forest, blobs: byArea(std.forest.blobs), rows: rows(std.forest.rows) },
    ruins: { ...std.ruins, count: byArea(std.ruins.count), rows: rows(std.ruins.rows) },
    river: {
      ...std.river,
      startRows: std.river.startRows.map(row),
      rows: rows(std.river.rows),
      fords: Math.max(2, byWidth(std.river.fords)),
    },
    villages: {
      south: { ...south, count: byArea(south.count), rows: rows(south.rows) },
      north: { ...north, count: byArea(north.count), rows: rows(north.rows) },
    },
    zones: {
      buildMinRow: row(std.zones.buildMinRow),
      northSectorWidth: Math.max(3, byWidth(std.zones.northSectorWidth)),
      cornerRows: { min: 1, max: Math.max(1, sideMin - 1) },
      sideRows: { min: sideMin, max: row(std.zones.sideRows.max) },
    },
    validation: std.validation,
  };
}

/** Generator parameters per preset, smallest first. */
export const MAP_SIZES: Readonly<Record<MapSizeId, MapGenConfig>> = {
  small: scaledMap(9, 12),
  standard: STANDARD_MAP,
  large: scaledMap(15, 20),
  veryLarge: scaledMap(19, 26),
  huge: scaledMap(25, 34),
};

/** True for a preset id, or a custom size of whole hexes within {@link MAP_LIMITS}. */
export function isMapSize(size: unknown): size is MapSize {
  if (typeof size === 'string') return Object.hasOwn(MAP_SIZES, size);
  if (typeof size !== 'object' || size === null) return false;
  const { width, height } = size as Partial<Record<'width' | 'height', unknown>>;
  const within = (n: unknown, r: RowRange): boolean =>
    Number.isInteger(n) && (n as number) >= r.min && (n as number) <= r.max;
  return within(width, MAP_LIMITS.width) && within(height, MAP_LIMITS.height);
}

/** Generator parameters of a preset or custom size. */
export function mapConfig(size: MapSize): MapGenConfig {
  return typeof size === 'string' ? MAP_SIZES[size] : scaledMap(size.width, size.height);
}
