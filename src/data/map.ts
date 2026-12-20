/**
 * Map generation parameters (original spec, "Map and terrain", generation
 * rules and zones). Row numbers are for the given map size; v1 adds more sizes
 * by adding entries to {@link MAP_SIZES}.
 *
 * @module
 */

/** Map size presets. M1 has only the prototype's 11 x 15 map. */
export type MapSizeId = 'standard';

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

/** Generator parameters per map size. */
export const MAP_SIZES: Readonly<Record<MapSizeId, MapGenConfig>> = {
  standard: {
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
  },
};
