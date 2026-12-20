/**
 * Hex grid math (original spec, "Map and terrain").
 *
 * The map is a pointy-top hex grid in **odd-row offset** coordinates: odd rows
 * are shifted half a hex to the right. Hexes are addressed by a single
 * integer {@link HexIndex} `= row * width + col`; use {@link hexToOffset} and
 * {@link hexIndex} to convert. Distances use cube coordinates:
 * `q = col - (row - (row & 1)) / 2`, `r = row`, `s = -q - r`, and the distance
 * is the largest of the three cube deltas.
 *
 * Grid dimensions are parameters. {@link getGrid} caches per-size lookup
 * tables (neighbours, cube coordinates), so the helpers are cheap to call.
 *
 * @module
 */

/** A hex addressed as `row * width + col`. */
export type HexIndex = number;

/** Offset coordinates (column, row). */
export interface OffsetCoord {
  readonly col: number;
  readonly row: number;
}

/** Cube coordinates; `q + r + s === 0`. */
export interface CubeCoord {
  readonly q: number;
  readonly r: number;
  readonly s: number;
}

/** Cached lookup tables for one grid size. */
export interface Grid {
  readonly width: number;
  readonly height: number;
  /** Number of hexes (`width * height`). */
  readonly size: number;
  /** Neighbours of each hex in direction order E, NE, NW, W, SW, SE (in bounds only). */
  readonly neighbours: readonly (readonly HexIndex[])[];
  readonly cubeQ: Int32Array;
  readonly cubeR: Int32Array;
}

/** Neighbour offsets for even rows, in order E, NE, NW, W, SW, SE. */
const EVEN_ROW_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

/** Neighbour offsets for odd rows, in order E, NE, NW, W, SW, SE. */
const ODD_ROW_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 1],
];

const gridCache = new Map<string, Grid>();

/** Converts offset coordinates to cube coordinates. */
export function offsetToCube(col: number, row: number): CubeCoord {
  const q = col - (row - (row & 1)) / 2;
  return { q, r: row, s: -q - row };
}

/** Converts cube coordinates to offset coordinates. */
export function cubeToOffset(cube: CubeCoord): OffsetCoord {
  return { col: cube.q + (cube.r - (cube.r & 1)) / 2, row: cube.r };
}

/** Cube distance between two hexes given in offset coordinates. */
export function offsetDistance(a: OffsetCoord, b: OffsetCoord): number {
  const x = offsetToCube(a.col, a.row);
  const y = offsetToCube(b.col, b.row);
  return Math.max(Math.abs(x.q - y.q), Math.abs(x.r - y.r), Math.abs(x.s - y.s));
}

/** Returns the (cached) lookup tables for a `width x height` grid. */
export function getGrid(width: number, height: number): Grid {
  const key = `${width}x${height}`;
  const cached = gridCache.get(key);
  if (cached) {
    return cached;
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`Invalid grid size ${key}`);
  }
  const size = width * height;
  const cubeQ = new Int32Array(size);
  const cubeR = new Int32Array(size);
  const neighbours: HexIndex[][] = [];
  for (let i = 0; i < size; i++) {
    const col = i % width;
    const row = Math.floor(i / width);
    const cube = offsetToCube(col, row);
    cubeQ[i] = cube.q;
    cubeR[i] = cube.r;
    const dirs = (row & 1) === 1 ? ODD_ROW_DIRS : EVEN_ROW_DIRS;
    const list: HexIndex[] = [];
    for (const [dc, dr] of dirs) {
      const c = col + dc;
      const r = row + dr;
      if (c >= 0 && c < width && r >= 0 && r < height) {
        list.push(r * width + c);
      }
    }
    neighbours.push(list);
  }
  const grid: Grid = { width, height, size, neighbours, cubeQ, cubeR };
  gridCache.set(key, grid);
  return grid;
}

/** True if (col, row) lies on the grid. */
export function inBounds(grid: Grid, col: number, row: number): boolean {
  return (
    Number.isInteger(col) &&
    Number.isInteger(row) &&
    col >= 0 &&
    col < grid.width &&
    row >= 0 &&
    row < grid.height
  );
}

/** True if `hex` is an integer index on the grid. */
export function isHexIndex(grid: Grid, hex: unknown): hex is HexIndex {
  return typeof hex === 'number' && Number.isInteger(hex) && hex >= 0 && hex < grid.size;
}

/** Index of (col, row). Throws when out of bounds. */
export function hexIndex(grid: Grid, col: number, row: number): HexIndex {
  if (!inBounds(grid, col, row)) {
    throw new RangeError(`Hex (${col}, ${row}) is outside the ${grid.width}x${grid.height} grid`);
  }
  return row * grid.width + col;
}

/** Column of a hex. */
export function hexCol(grid: Grid, hex: HexIndex): number {
  return hex % grid.width;
}

/** Row of a hex. */
export function hexRow(grid: Grid, hex: HexIndex): number {
  return Math.floor(hex / grid.width);
}

/** Offset coordinates of a hex. */
export function hexToOffset(grid: Grid, hex: HexIndex): OffsetCoord {
  return { col: hex % grid.width, row: Math.floor(hex / grid.width) };
}

/** Distance in hexes between two hexes of the grid. */
export function hexDistance(grid: Grid, a: HexIndex, b: HexIndex): number {
  const dq = (grid.cubeQ[a] ?? 0) - (grid.cubeQ[b] ?? 0);
  const dr = (grid.cubeR[a] ?? 0) - (grid.cubeR[b] ?? 0);
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

/** In-bounds neighbours of a hex, in direction order E, NE, NW, W, SW, SE. */
export function neighbours(grid: Grid, hex: HexIndex): readonly HexIndex[] {
  return grid.neighbours[hex] ?? [];
}

/** All hexes within `radius` of `center` (including it), in index order. */
export function hexesWithin(grid: Grid, center: HexIndex, radius: number): HexIndex[] {
  const out: HexIndex[] = [];
  const row = hexRow(grid, center);
  const minRow = Math.max(0, row - radius);
  const maxRow = Math.min(grid.height - 1, row + radius);
  for (let r = minRow; r <= maxRow; r++) {
    for (let c = 0; c < grid.width; c++) {
      const h = r * grid.width + c;
      if (hexDistance(grid, center, h) <= radius) {
        out.push(h);
      }
    }
  }
  return out;
}
