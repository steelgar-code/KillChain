/**
 * The map camera: pan and zoom over a hex field of any size (DESIGN.md 6.7:
 * maps can be larger than the screen).
 *
 * A {@link Camera} is the hex radius in CSS px (`size`) and the screen
 * position of the centre of hex (0, 0) (`x`, `y`). It turns into an ordinary
 * {@link HexLayout} (`cameraLayout`), so every drawing helper works in
 * screen coordinates unchanged. The chrome covers parts of the screen
 * (top bar, sheet, dock, the desktop side panel): {@link Insets} describe
 * them, and fitting, clamping and revealing keep the map inside the free
 * rectangle that is left.
 *
 * Everything here is pure; `tests/client/camera.test.ts` checks it on the
 * generated map size and on much larger synthetic maps.
 *
 * @module
 */
import { fieldSize, SQRT3, type HexLayout, type Point } from './layout.ts';

/** Where the map is on screen. */
export interface Camera {
  /** Hex radius in CSS px. */
  readonly size: number;
  /** Screen position (CSS px) of the centre of hex (0, 0). */
  readonly x: number;
  readonly y: number;
}

/** Screen space covered by the chrome, in CSS px from each edge. */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
  /** The part of the column on the right where no panel covers the map, in CSS px from the top. */
  readonly gap?: Span | undefined;
}

/** A stretch along a screen edge, in CSS px. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** The screen and the chrome over it. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly insets: Insets;
}

/** A rectangle in CSS px. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Zoom limits (hex radius in CSS px). */
export interface ZoomLimits {
  readonly min: number;
  readonly max: number;
}

/** Largest hex radius the player can zoom to. */
export const MAX_SIZE = 72;
/** Hex radius the game opens at on a phone when the map is larger than the screen. */
export const COMFORT_SIZE = 26;
/** Smallest hex radius at which tokens are still drawn in full. */
export const READABLE_SIZE = 14;

/** No chrome. */
export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** The part of the screen not covered by the chrome (at least 40 x 40 px). */
export function freeRect(vp: Viewport): Rect {
  const { insets: i } = vp;
  const w = Math.max(40, vp.width - i.left - i.right);
  const h = Math.max(40, vp.height - i.top - i.bottom);
  return { x: i.left, y: i.top, w, h };
}

/** The hex field's bounding box relative to the centre of hex (0, 0), at radius `size`. */
export function fieldBox(cols: number, rows: number, size: number): Rect {
  const f = fieldSize(cols, rows, size);
  return { x: (-SQRT3 * size) / 2, y: -size, w: f.w, h: f.h };
}

/**
 * The part of the free area the hex field covers on screen (where the
 * approach glow hugs the map's edges). The free area itself if the field
 * covers less than 40 x 40 px of it.
 */
export function fieldOnScreen(cam: Camera, cols: number, rows: number, vp: Viewport): Rect {
  const free = freeRect(vp);
  const box = fieldBox(cols, rows, cam.size);
  const x0 = Math.max(free.x, cam.x + box.x);
  const y0 = Math.max(free.y, cam.y + box.y);
  const x1 = Math.min(free.x + free.w, cam.x + box.x + box.w);
  const y1 = Math.min(free.y + free.h, cam.y + box.y + box.h);
  if (x1 - x0 < 40 || y1 - y0 < 40) return free;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Room a side's approach marker needs along the edge: chevrons and name, in CSS px. */
const MARKER_ROOM = 40;
/** How far the marker reaches in from its edge, in CSS px. */
const MARKER_WIDTH = 48;

/**
 * Where the approach marker of the east side goes: the right end of the map
 * the player sees. A map that runs on beside the panels ends at its own edge
 * or at the screen's; where panels cover the whole column, at the panels.
 */
export function rightEdge(
  cam: Camera,
  cols: number,
  rows: number,
  vp: Viewport,
): Span & { readonly at: number } {
  const seen = fieldOnScreen(cam, cols, rows, vp);
  const free = freeRect(vp);
  const box = fieldBox(cols, rows, cam.size);
  const end = Math.min(vp.width, cam.x + box.x + box.w);
  const { gap } = vp.insets;
  if (gap && end > free.x + free.w) {
    // Near the column's edge the marker still reaches under the top bar.
    const top = end - free.x - free.w < MARKER_WIDTH ? Math.max(gap.from, free.y) : gap.from;
    const from = Math.max(top, cam.y + box.y);
    const to = Math.min(gap.to, cam.y + box.y + box.h);
    if (to - from >= MARKER_ROOM) return { at: end, from, to };
  }
  return { at: seen.x + seen.w, from: seen.y, to: seen.y + seen.h };
}

/** The camera as a layout for the drawing helpers (screen coordinates). */
export function cameraLayout(
  cols: number,
  rows: number,
  cam: Camera,
  width: number,
  height: number,
): HexLayout {
  return { cols, rows, size: cam.size, originX: cam.x, originY: cam.y, width, height, pad: 0 };
}

/** Screen position of a world point given in hex radii from the centre of hex (0, 0). */
export function toScreen(cam: Camera, world: Point): Point {
  return { x: cam.x + world.x * cam.size, y: cam.y + world.y * cam.size };
}

/** World point (in hex radii) under a screen point. */
export function toWorld(cam: Camera, p: Point): Point {
  return { x: (p.x - cam.x) / cam.size, y: (p.y - cam.y) / cam.size };
}

/** World position (in hex radii) of the centre of a hex. */
export function hexWorld(cols: number, hex: number): Point {
  const col = hex % cols;
  const row = Math.floor(hex / cols);
  return { x: SQRT3 * (col + 0.5 * (row & 1)), y: 1.5 * row };
}

/** The hex radius at which the whole field fits the free rectangle with a margin. */
export function fitSize(cols: number, rows: number, vp: Viewport, margin = 10): number {
  const r = freeRect(vp);
  const unit = fieldSize(cols, rows, 1);
  const byW = (r.w - 2 * margin) / unit.w;
  const byH = (r.h - 2 * margin) / unit.h;
  const size = Math.min(byW, byH);
  return Number.isFinite(size) && size > 0 ? size : 1;
}

/**
 * Zoom limits for a map: out to where the whole map fits (or a little
 * beyond, for small maps), in to {@link MAX_SIZE}.
 */
export function zoomLimits(cols: number, rows: number, vp: Viewport): ZoomLimits {
  const fit = fitSize(cols, rows, vp);
  const min = Math.min(fit * 0.9, MAX_SIZE / 2);
  return { min: Math.max(1, min), max: Math.max(MAX_SIZE, min) };
}

/** A camera at `size` with a world point (hex radii) at the centre of the free rectangle. */
export function centredOn(world: Point, size: number, vp: Viewport): Camera {
  const r = freeRect(vp);
  return { size, x: r.x + r.w / 2 - world.x * size, y: r.y + r.h / 2 - world.y * size };
}

/** The world point (hex radii) at the centre of the free rectangle. */
export function viewCentre(cam: Camera, vp: Viewport): Point {
  const r = freeRect(vp);
  return toWorld(cam, { x: r.x + r.w / 2, y: r.y + r.h / 2 });
}

/** The camera that shows the whole field centred in the free rectangle. */
export function fitCamera(cols: number, rows: number, vp: Viewport, margin = 10): Camera {
  const size = Math.min(MAX_SIZE, fitSize(cols, rows, vp, margin));
  const box = fieldBox(cols, rows, 1);
  return centredOn({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, size, vp);
}

/**
 * The opening camera: the whole map if it fits at a comfortable size, else
 * {@link COMFORT_SIZE} centred on `focus` (usually the warehouse).
 */
export function openingCamera(cols: number, rows: number, vp: Viewport, focus: Point): Camera {
  const fit = fitSize(cols, rows, vp);
  if (fit >= COMFORT_SIZE * 0.8) return fitCamera(cols, rows, vp);
  return clampCamera(centredOn(focus, COMFORT_SIZE, vp), cols, rows, vp);
}

/** Pans by a screen offset. */
export function panBy(cam: Camera, dx: number, dy: number): Camera {
  return { size: cam.size, x: cam.x + dx, y: cam.y + dy };
}

/** Zooms by `factor` keeping the world point under screen point `p` fixed. */
export function zoomAt(cam: Camera, factor: number, p: Point, limits: ZoomLimits): Camera {
  const size = Math.max(limits.min, Math.min(limits.max, cam.size * factor));
  const k = size / cam.size;
  return { size, x: p.x - (p.x - cam.x) * k, y: p.y - (p.y - cam.y) * k };
}

/** How far past its edge the map can be dragged when it is larger than the free area, in px. */
export const OVERSCROLL = 32;

/**
 * Keeps the map from being panned away. Along an axis where the field fits
 * the free rectangle it stays inside it; where it is larger, it keeps
 * covering the free rectangle (up to {@link OVERSCROLL} px past its edge).
 */
export function clampCamera(cam: Camera, cols: number, rows: number, vp: Viewport): Camera {
  const r = freeRect(vp);
  const box = fieldBox(cols, rows, cam.size);
  const left = cam.x + box.x;
  const top = cam.y + box.y;
  const lo = (start: number, len: number, field: number): number =>
    field <= len ? start : start + len - field - OVERSCROLL;
  const hi = (start: number, len: number, field: number): number =>
    field <= len ? start + len - field : start + OVERSCROLL;
  const x = cam.x + clamp(left, lo(r.x, r.w, box.w), hi(r.x, r.w, box.w)) - left;
  const y = cam.y + clamp(top, lo(r.y, r.h, box.h), hi(r.y, r.h, box.h)) - top;
  return { size: cam.size, x, y };
}

/**
 * Pans as little as possible so that the screen point of hex `hex`, with
 * `pad` px around it, lies inside the free rectangle. Returns the same
 * camera when it is already in view.
 */
export function revealHex(cam: Camera, cols: number, hex: number, vp: Viewport, pad = 40): Camera {
  const r = freeRect(vp);
  const p = toScreen(cam, hexWorld(cols, hex));
  const padX = Math.min(pad, r.w / 2);
  const padY = Math.min(pad, r.h / 2);
  let dx = 0;
  let dy = 0;
  if (p.x < r.x + padX) dx = r.x + padX - p.x;
  else if (p.x > r.x + r.w - padX) dx = r.x + r.w - padX - p.x;
  if (p.y < r.y + padY) dy = r.y + padY - p.y;
  else if (p.y > r.y + r.h - padY) dy = r.y + r.h - padY - p.y;
  return dx === 0 && dy === 0 ? cam : panBy(cam, dx, dy);
}

/** Smallest hex radius {@link showHexes} zooms out to: hexes stay easy to tap. */
export const MIN_TAP_SIZE = 18;

/**
 * Brings a group of hexes into the free area: unchanged if they all are in
 * view, else centred on them, zoomed out as far as needed (never in, and not
 * below {@link MIN_TAP_SIZE}).
 */
export function showHexes(
  cam: Camera,
  cols: number,
  hexes: readonly number[],
  vp: Viewport,
): Camera {
  if (hexes.every((h) => hexInView(cam, cols, h, vp, cam.size * 0.8))) return cam;
  const pts = hexes.map((h) => hexWorld(cols, h));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs) - 1.2, Math.max(...xs) + 1.2];
  const [y0, y1] = [Math.min(...ys) - 1.4, Math.max(...ys) + 1.4];
  const r = freeRect(vp);
  const fit = Math.min(r.w / (x1 - x0), r.h / (y1 - y0));
  const size = Math.min(cam.size, Math.max(MIN_TAP_SIZE, fit));
  return centredOn({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, size, vp);
}

/** True if a hex centre is inside the free rectangle (shrunk by `pad`). */
export function hexInView(cam: Camera, cols: number, hex: number, vp: Viewport, pad = 0): boolean {
  const r = freeRect(vp);
  const p = toScreen(cam, hexWorld(cols, hex));
  return p.x >= r.x + pad && p.x <= r.x + r.w - pad && p.y >= r.y + pad && p.y <= r.y + r.h - pad;
}

/** Inclusive column and row ranges of the hexes that touch the screen (plus `margin` hexes). */
export interface HexRange {
  readonly c0: number;
  readonly c1: number;
  readonly r0: number;
  readonly r1: number;
}

/** The hexes that touch a `width x height` screen ({@link EMPTY_RANGE} if none do). */
export function visibleRange(
  cam: Camera,
  cols: number,
  rows: number,
  width: number,
  height: number,
  margin = 1,
): HexRange {
  const s = cam.size;
  const colW = SQRT3 * s;
  const rowH = 1.5 * s;
  const c0 = Math.floor((0 - cam.x) / colW - 0.5) - margin;
  const c1 = Math.ceil((width - cam.x) / colW) + margin;
  const r0 = Math.floor((0 - cam.y - s) / rowH) - margin;
  const r1 = Math.ceil((height - cam.y + s) / rowH) + margin;
  if (c1 < 0 || r1 < 0 || c0 > cols - 1 || r0 > rows - 1) return EMPTY_RANGE;
  return {
    c0: Math.max(0, c0),
    c1: Math.min(cols - 1, c1),
    r0: Math.max(0, r0),
    r1: Math.min(rows - 1, r1),
  };
}

/** A range with no hexes. */
export const EMPTY_RANGE: HexRange = { c0: 0, c1: -1, r0: 0, r1: -1 };

/** Every hex index in a range, row by row. */
export function hexesInRange(range: HexRange, cols: number): number[] {
  const out: number[] = [];
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) out.push(r * cols + c);
  }
  return out;
}

/** True if two cameras are the same (within a hundredth of a pixel). */
export function sameCamera(a: Camera, b: Camera): boolean {
  return (
    Math.abs(a.size - b.size) < 1e-6 && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}
