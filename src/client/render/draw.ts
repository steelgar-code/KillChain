/**
 * Canvas drawing primitives shared by the map layers: hex, rounded-square and
 * diamond paths, pips, outlines of hex sets, off-screen canvases, and a small
 * deterministic hash for procedural decoration (so the same map always looks
 * the same).
 *
 * @module
 */
import { hexCenter, hexCorner, type HexLayout, type Point } from './layout.ts';

/** The 2D context type the renderer draws with (on-screen or offscreen). */
export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A canvas the renderer draws into off screen (cached layers, patterns). */
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * Creates an off-screen canvas of `width` x `height` device pixels and its 2D
 * context: an `OffscreenCanvas` where available, else a detached `<canvas>`.
 * Each branch asks its own concrete canvas type for the context, so the
 * context type never depends on overload resolution over a union.
 */
export function offscreenCanvas(
  width: number,
  height: number,
): { readonly canvas: AnyCanvas; readonly ctx: Ctx2D | null } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, ctx: canvas.getContext('2d') };
  }
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  return { canvas, ctx: canvas.getContext('2d') };
}

/** Starts a path with one pointy-top hex (radius = centre to corner). */
export function hexPath(ctx: Ctx2D, c: Point, radius: number): void {
  ctx.beginPath();
  addHex(ctx, c, radius);
}

/** Adds a pointy-top hex to the current path. */
export function addHex(ctx: Ctx2D, c: Point, radius: number): void {
  for (let k = 0; k < 6; k++) {
    const p = hexCorner(c, radius, k);
    if (k === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
}

/** Adds a rounded-rectangle path. */
export function roundRectPath(
  ctx: Ctx2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Adds a diamond path of half-diagonal `s` centred on (x, y). */
export function diamondPath(ctx: Ctx2D, x: number, y: number, s: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s, y);
  ctx.lineTo(x, y + s);
  ctx.lineTo(x - s, y);
  ctx.closePath();
}

/**
 * A row of `max` pips centred on (x, y), the first `n` filled with `color`.
 * Pips have a dark rim so they read on every terrain.
 */
export function pips(
  ctx: Ctx2D,
  x: number,
  y: number,
  n: number,
  max: number,
  color: string,
  radius: number,
  empty = 'rgba(0, 0, 0, 0.45)',
): void {
  const gap = radius * 2.9;
  for (let k = 0; k < max; k++) {
    ctx.beginPath();
    ctx.arc(x + (k - (max - 1) / 2) * gap, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = k < n ? color : empty;
    ctx.fill();
    ctx.lineWidth = Math.max(0.75, radius * 0.35);
    ctx.strokeStyle = 'rgba(10, 12, 8, 0.7)';
    ctx.stroke();
  }
}

/**
 * Strokes the outline of a set of hexes: only edges between a hex in the set
 * and one outside it (or the map border), so a range reads as one shape.
 * `only` limits the hexes whose edges are stroked (e.g. the hexes of one
 * terrain tile); membership is still checked against the whole `set`.
 */
export function hexSetOutline(
  ctx: Ctx2D,
  layout: HexLayout,
  set: ReadonlySet<number>,
  inset = 0,
  only: Iterable<number> = set,
): void {
  const r = layout.size - inset;
  const d = Math.sqrt(3) * layout.size;
  ctx.beginPath();
  for (const hex of only) {
    if (!set.has(hex)) continue;
    const c = hexCenter(layout, hex);
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k;
      const nx = c.x + d * Math.cos(a);
      const ny = c.y + d * Math.sin(a);
      const n = neighbourAtPoint(layout, nx, ny);
      if (n !== null && set.has(n)) continue;
      const p = hexCorner(c, r, k);
      const q = hexCorner(c, r, k + 1);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
  }
  ctx.stroke();
}

/** Hex index at a point near a hex centre (cheap variant of pixelToHex for neighbours). */
function neighbourAtPoint(layout: HexLayout, x: number, y: number): number | null {
  const row = Math.round((y - layout.originY) / (1.5 * layout.size));
  if (row < 0 || row >= layout.rows) return null;
  const col = Math.round((x - layout.originX) / (Math.sqrt(3) * layout.size) - 0.5 * (row & 1));
  if (col < 0 || col >= layout.cols) return null;
  return row * layout.cols + col;
}

/** 32-bit integer hash of up to three integers (deterministic decoration). */
export function hash32(a: number, b = 0, c = 0): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ b, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16) ^ c, 0x27d4eb2f);
  return (h ^ (h >>> 15)) >>> 0;
}

/** A small seeded generator (mulberry32) returning floats in [0, 1). */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hashes a string (e.g. the game seed) to a 32-bit integer (FNV-1a). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mixes a hex colour `#rrggbb` towards white (`amount` > 0) or black (< 0). */
export function shade(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1] ?? '0', 16);
  const mix = (v: number): number =>
    Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount));
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `rgb(${r}, ${g}, ${b})`;
}
