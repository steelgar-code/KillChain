/**
 * Map layout and hex <-> pixel maths for the canvas.
 *
 * The engine's grid is pointy-top hexes in odd-row offset coordinates (odd
 * rows shifted half a hex right), addressed as `row * width + col`
 * (`src/core/hex.ts`). This module places that grid in CSS pixels:
 *
 * - `size` is the hex radius (centre to corner); a hex is `sqrt(3) * size`
 *   wide and rows are `1.5 * size` apart;
 * - the centre of (col, row) is
 *   `(originX + sqrt(3) * size * (col + (row & 1) / 2), originY + 1.5 * size * row)`.
 *
 * Everything here is pure and works in CSS pixels; the renderer applies
 * `devicePixelRatio` on top.
 *
 * @module
 */

/** A point in CSS pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Where and how large the hex grid is drawn. */
export interface HexLayout {
  readonly cols: number;
  readonly rows: number;
  /** Hex radius (centre to corner) in CSS px. */
  readonly size: number;
  /** Centre of hex (0, 0). */
  readonly originX: number;
  readonly originY: number;
  /** Size of the whole drawing area, padding included. */
  readonly width: number;
  readonly height: number;
  /** Padding around the hex field. */
  readonly pad: number;
}

/** Options of {@link fitLayout}. */
export interface FitOptions {
  /** Padding around the hex field in CSS px (default 6). */
  readonly pad?: number;
  /** Smallest hex radius (default 10). */
  readonly minSize?: number;
  /** Largest hex radius (default 60). */
  readonly maxSize?: number;
}

/** `sqrt(3)`, the width of a pointy-top hex of radius 1. */
export const SQRT3 = Math.sqrt(3);

/** Width and height in CSS px of a `cols x rows` field at hex radius `size`, without padding. */
export function fieldSize(cols: number, rows: number, size: number): { w: number; h: number } {
  return { w: SQRT3 * size * (cols + 0.5), h: size * (1.5 * rows + 0.5) };
}

/** Builds a layout for a given hex radius. */
export function layoutForSize(cols: number, rows: number, size: number, pad = 6): HexLayout {
  const f = fieldSize(cols, rows, size);
  return {
    cols,
    rows,
    size,
    originX: pad + (SQRT3 * size) / 2,
    originY: pad + size,
    width: f.w + 2 * pad,
    height: f.h + 2 * pad,
    pad,
  };
}

/**
 * The largest layout of a `cols x rows` grid that fits in `availW x availH`
 * CSS px (clamped to the size limits).
 */
export function fitLayout(
  cols: number,
  rows: number,
  availW: number,
  availH: number,
  options: FitOptions = {},
): HexLayout {
  const pad = options.pad ?? 6;
  const minSize = options.minSize ?? 10;
  const maxSize = options.maxSize ?? 60;
  const unit = fieldSize(cols, rows, 1);
  const byW = (availW - 2 * pad) / unit.w;
  const byH = (availH - 2 * pad) / unit.h;
  const raw = Math.min(byW, byH);
  const size = Math.max(minSize, Math.min(maxSize, Number.isFinite(raw) ? raw : minSize));
  return layoutForSize(cols, rows, size, pad);
}

/** Centre of (col, row). */
export function offsetCenter(layout: HexLayout, col: number, row: number): Point {
  return {
    x: layout.originX + SQRT3 * layout.size * (col + 0.5 * (row & 1)),
    y: layout.originY + 1.5 * layout.size * row,
  };
}

/** Centre of a hex index. */
export function hexCenter(layout: HexLayout, hex: number): Point {
  return offsetCenter(layout, hex % layout.cols, Math.floor(hex / layout.cols));
}

/**
 * The (col, row) under a point, by axial rounding; `null` outside the grid.
 * Exact on hex borders up to floating-point ties.
 */
export function pixelToOffset(
  layout: HexLayout,
  x: number,
  y: number,
): { col: number; row: number } | null {
  const px = x - layout.originX;
  const py = y - layout.originY;
  const q = ((SQRT3 / 3) * px - py / 3) / layout.size;
  const r = ((2 / 3) * py) / layout.size;
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) {
    rq = -rr - rs;
  } else if (dr > ds) {
    rr = -rq - rs;
  }
  const col = rq + (rr - (rr & 1)) / 2;
  if (col < 0 || col >= layout.cols || rr < 0 || rr >= layout.rows) {
    return null;
  }
  // `+ 0` turns a rounded -0 into 0.
  return { col: col + 0, row: rr + 0 };
}

/** The hex index under a point, or `null` outside the grid. */
export function pixelToHex(layout: HexLayout, x: number, y: number): number | null {
  const o = pixelToOffset(layout, x, y);
  return o === null ? null : o.row * layout.cols + o.col;
}

/** Corner `k` (0..5) of a pointy-top hex; corner 0 is upper right, clockwise. */
export function hexCorner(center: Point, radius: number, k: number): Point {
  const a = (Math.PI / 180) * (60 * k - 30);
  return { x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) };
}

/** The six corners of a pointy-top hex, clockwise from the upper right. */
export function hexCorners(center: Point, radius: number): Point[] {
  return [0, 1, 2, 3, 4, 5].map((k) => hexCorner(center, radius, k));
}

/**
 * Edge `k` of a hex lies between corners `k` and `k + 1` and faces the
 * direction `60 * k` degrees (0 = east, 60 = south-east, ... clockwise on
 * screen). Returns the hex across that edge, or `null` at the map border.
 */
export function edgeNeighbour(layout: HexLayout, hex: number, k: number): number | null {
  const c = hexCenter(layout, hex);
  const a = (Math.PI / 180) * 60 * k;
  const d = SQRT3 * layout.size;
  return pixelToHex(layout, c.x + d * Math.cos(a), c.y + d * Math.sin(a));
}

/** Point at fraction `t` (0..1) along a polyline of hex centres. */
export function alongPath(layout: HexLayout, path: readonly number[], t: number): Point | null {
  if (path.length === 0) {
    return null;
  }
  const first = path[0] ?? 0;
  if (path.length === 1) {
    return hexCenter(layout, first);
  }
  const clamped = Math.max(0, Math.min(1, t));
  const f = clamped * (path.length - 1);
  const i = Math.min(path.length - 2, Math.floor(f));
  const a = hexCenter(layout, path[i] ?? first);
  const b = hexCenter(layout, path[i + 1] ?? first);
  const u = f - i;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** The screen direction of travel at `t` (0 to 1) along a path, or `null` if it has no length. */
export function pathDirection(layout: HexLayout, path: readonly number[], t: number): Point | null {
  if (path.length < 2) return null;
  const f = Math.max(0, Math.min(1, t)) * (path.length - 1);
  const i = Math.min(path.length - 2, Math.floor(f));
  const a = hexCenter(layout, path[i] ?? 0);
  const b = hexCenter(layout, path[i + 1] ?? 0);
  return { x: b.x - a.x, y: b.y - a.y };
}
