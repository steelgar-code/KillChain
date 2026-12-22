/**
 * The terrain layer (docs/RENDERING.md section 4): one
 * continuous ground instead of single hexes, with meadows and crop fields, a
 * curved river between sandy banks, plank bridges at the fords, fir forests,
 * ruins and red-roofed villages. Thin hex lines stay on top.
 *
 * Everything is painted in code and depends only on the map and its seed.
 * Shapes are placed in map units (hex radius 1, the centre of hex (0, 0) at the
 * origin), so tiles painted on their own (`terrain-cache.ts`) join without a
 * seam: the ground is computed on a coarse grid tied to the map, and standing
 * things are seeded per hex and drawn from the back of the map to the front.
 *
 * @module
 */
import { LAND } from '../theme.ts';
import {
  addHex,
  hash32,
  hashString,
  hexSetOutline,
  offscreenCanvas,
  seededRandom,
  type AnyCanvas,
  type Ctx2D,
} from './draw.ts';
import { edgeNeighbour, hexCenter, SQRT3, type HexLayout, type Point } from './layout.ts';

/** The map facts the terrain layer needs. */
export interface TerrainInput {
  readonly terrain: readonly string[];
  readonly seed: string;
}

/** What part of the map to paint. */
export interface TerrainOptions {
  /** Hexes to paint (default: all). */
  readonly hexes?: readonly number[];
}

type Rgb = readonly [number, number, number];
type V3 = readonly [number, number, number];

const isWater = (t: string | undefined): boolean => t === 'river' || t === 'ford';

const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Noise
// ---------------------------------------------------------------------------

const LATTICE = 64;

/** Smooth noise in 0..1 over the plane, from a small table of seeded numbers. */
export function makeNoise(seed: number): (x: number, y: number) => number {
  const rnd = seededRandom(seed);
  const table = Float32Array.from({ length: LATTICE * LATTICE }, () => rnd());
  const at = (i: number, j: number): number =>
    table[(j & (LATTICE - 1)) * LATTICE + (i & (LATTICE - 1))] ?? 0;
  return (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const u = smooth(0, 1, x - i);
    const v = smooth(0, 1, y - j);
    const top = at(i, j) * (1 - u) + at(i + 1, j) * u;
    const low = at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u;
    return top * (1 - v) + low * v;
  };
}

// ---------------------------------------------------------------------------
// Ground
// ---------------------------------------------------------------------------

/** The hex nearest to a point in map units (clamped to the map). */
export function hexAt(cols: number, rows: number, x: number, y: number): number {
  const near = Math.round(y / 1.5);
  let best = 0;
  let dist = Infinity;
  for (let row = near - 1; row <= near + 1; row++) {
    const r = Math.max(0, Math.min(rows - 1, row));
    const shift = r & 1 ? 0.5 : 0;
    const c = Math.max(0, Math.min(cols - 1, Math.round(x / SQRT3 - shift)));
    const d = (x - SQRT3 * (c + shift)) ** 2 + (y - 1.5 * r) ** 2;
    if (d < dist) {
      dist = d;
      best = r * cols + c;
    }
  }
  return best;
}

/** Most cells of the ground grid per map unit, and how many cells colours run into each other. */
const CELLS = 9;
const BLUR = 1;

/** One pass of a box blur over three colour channels, along x or y. */
function blurPass(src: Float32Array, w: number, h: number, alongX: boolean): Float32Array {
  const out = new Float32Array(src.length);
  const step = alongX ? 3 : 3 * w;
  const [lines, length, line] = alongX ? [h, w, 3 * w] : [w, h, 3];
  for (let l = 0; l < lines; l++) {
    for (let ch = 0; ch < 3; ch++) {
      const start = l * line + ch;
      for (let i = 0; i < length; i++) {
        let sum = 0;
        for (let d = -BLUR; d <= BLUR; d++) {
          sum += src[start + Math.max(0, Math.min(length - 1, i + d)) * step] ?? 0;
        }
        out[start + i * step] = sum / (2 * BLUR + 1);
      }
    }
  }
  return out;
}

/**
 * The colour of the ground under everything: grass that varies over the map,
 * darker under forests, grey around ruins and dry in villages, with soft uneven
 * borders and the light and shade of low hills.
 */
function paintGround(
  ctx: Ctx2D,
  layout: HexLayout,
  terrain: readonly string[],
  seed: number,
): void {
  const { size, cols, rows } = layout;
  // The ground is soft, so a coarse grid is enough, and a coarser one far away.
  const cells = Math.min(CELLS, Math.max(4, size / 4));
  const px = size / cells;
  const margin = 2 * BLUR + 2;
  const i0 = Math.floor(-layout.originX / px) - margin;
  const j0 = Math.floor(-layout.originY / px) - margin;
  const w = Math.ceil(layout.width / px) + 2 * margin + 1;
  const h = Math.ceil(layout.height / px) + 2 * margin + 1;
  const wide = makeNoise(hash32(seed, 1));
  const fine = makeNoise(hash32(seed, 2));
  const [low, high, dry] = [rgb(LAND.grassDark), rgb(LAND.grassLight), rgb(LAND.grassDry)];
  const kinds = new Map(Object.entries(LAND.ground).map(([id, c]) => [id, rgb(c)] as const));

  let color: Float32Array = new Float32Array(w * h * 3);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + i0) / cells;
      const y = (j + j0) / cells;
      const o = (j * w + i) * 3;
      const bend = 0.62;
      const hex = hexAt(
        cols,
        rows,
        x + (fine(x * 1.7, y * 1.7) - 0.5) * bend,
        y + (fine(x * 1.7 + 31, y * 1.7) - 0.5) * bend,
      );
      const kind = kinds.get(terrain[hex] ?? '');
      const g = wide(x * 0.42, y * 0.42) * 0.7 + fine(x * 1.1, y * 1.1) * 0.3;
      const d = smooth(0.52, 0.78, wide(x * 0.3 + 17, y * 0.3 + 5));
      for (let ch = 0; ch < 3; ch++) {
        const grass = (low[ch] ?? 0) * (1 - g) + (high[ch] ?? 0) * g;
        const own = grass * (1 - d) + (dry[ch] ?? 0) * d;
        color[o + ch] = kind ? own * 0.18 + (kind[ch] ?? 0) * 0.82 : own;
      }
    }
  }
  color = blurPass(blurPass(color, w, h, true), w, h, false);

  const { canvas, ctx: g } = offscreenCanvas(w, h);
  if (!g) return;
  const image = g.createImageData(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + i0) / cells;
      const y = (j + j0) / cells;
      const o = j * w + i;
      // Hills: brighter where the ground rises towards the light (upper left).
      const slope = wide(x * 0.75 + 0.14, y * 0.75 + 0.1) - wide(x * 0.75 - 0.14, y * 0.75 - 0.1);
      const light = 1 + slope * 0.62 + (fine(x * 3.1, y * 3.1) - 0.5) * 0.17;
      for (let ch = 0; ch < 3; ch++) image.data[o * 4 + ch] = (color[o * 3 + ch] ?? 0) * light;
      image.data[o * 4 + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    canvas,
    layout.originX + (i0 - 0.5) * px,
    layout.originY + (j0 - 0.5) * px,
    w * px,
    h * px,
  );
}

/** Ploughed strips on some field hexes, inside a rounded, slightly turned plot. */
function paintCrops(ctx: Ctx2D, c: Point, size: number, rnd: () => number): void {
  const tone = LAND.crops[Math.floor(rnd() * LAND.crops.length)] ?? '#8f8350';
  const turn = [0.35, -0.5, 1.2, 0.1][Math.floor(rnd() * 4)] ?? 0;
  ctx.save();
  ctx.beginPath();
  const r = size * 0.9;
  for (let k = 0; k <= 6; k++) {
    const a = (Math.PI / 3) * k;
    const b = a + Math.PI / 6;
    const p = { x: c.x + Math.cos(b) * r, y: c.y + Math.sin(b) * r };
    const m = { x: c.x + Math.cos(a) * r * 0.86, y: c.y + Math.sin(a) * r * 0.86 };
    if (k === 0) ctx.moveTo(m.x, m.y);
    else ctx.lineTo(m.x, m.y);
    if (k < 6) {
      const n = a + Math.PI / 3;
      ctx.quadraticCurveTo(p.x, p.y, c.x + Math.cos(n) * r * 0.86, c.y + Math.sin(n) * r * 0.86);
    }
  }
  ctx.clip();
  ctx.fillStyle = tone;
  ctx.globalAlpha = 0.5;
  ctx.fillRect(c.x - size, c.y - size, size * 2, size * 2);
  ctx.translate(c.x, c.y);
  ctx.rotate(turn);
  const gap = size * 0.15;
  ctx.lineWidth = gap * 0.42;
  for (const [color, shift] of [
    [LAND.furrow, 0],
    [LAND.ridge, gap * 0.45],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let y = -size; y <= size; y += gap) {
      ctx.moveTo(-size, y + shift);
      ctx.lineTo(size, y + shift);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// River
// ---------------------------------------------------------------------------

/** A part of the river: a curve from `a` to `b` that bends towards `mid`. */
export interface RiverRun {
  readonly a: Point;
  readonly mid: Point;
  readonly b: Point;
}

/** Where the river passes a water hex, in map units: near its centre, so that it winds. */
function riverPoint(cols: number, hex: number, seed: number): Point {
  const row = Math.floor(hex / cols);
  const rnd = seededRandom(hash32(seed, hex, 10));
  const angle = rnd() * Math.PI * 2;
  const r = 0.12 + rnd() * 0.12;
  return {
    x: SQRT3 * ((hex % cols) + (row & 1 ? 0.5 : 0)) + Math.cos(angle) * r,
    y: 1.5 * row + Math.sin(angle) * r,
  };
}

/**
 * How the river runs through a water hex, in map units: from and to the middles
 * between its own point and those of the water next to it, where the curves of
 * both hexes meet with the same direction. From a single neighbour it goes
 * straight on, off the map at the border. The widest run comes first.
 */
export function riverRuns(
  layout: HexLayout,
  terrain: readonly string[],
  hex: number,
  seed: number,
): readonly RiverRun[] {
  const { cols, rows } = layout;
  const mid = riverPoint(cols, hex, seed);
  const open: Point[] = [];
  for (let k = 0; k < 6; k++) {
    const n = edgeNeighbour(layout, hex, k);
    if (n === null || !isWater(terrain[n])) continue;
    const q = riverPoint(cols, n, seed);
    open.push({ x: (mid.x + q.x) / 2, y: (mid.y + q.y) / 2 });
  }
  const [a] = open;
  if (!a) return [{ a: { x: mid.x - 0.4, y: mid.y }, mid, b: { x: mid.x + 0.4, y: mid.y } }];
  if (open.length === 1) {
    const [col, row] = [hex % cols, Math.floor(hex / cols)];
    const far = col === 0 || col === cols - 1 || row === 0 || row === rows - 1 ? 1.7 : 0.1;
    return [{ a, mid, b: { x: mid.x + (mid.x - a.x) * far, y: mid.y + (mid.y - a.y) * far } }];
  }
  return open
    .flatMap((p, i) => open.slice(i + 1).map((q) => ({ a: p, mid, b: q })))
    .sort((r, q) => span(q) - span(r));
}

const span = (r: RiverRun): number => Math.hypot(r.a.x - r.b.x, r.a.y - r.b.y);

/** The point at `t` (0 to 1) of a run, moved `off` to its side, in the layout's coordinates. */
function onRun(layout: HexLayout, r: RiverRun, t: number, off = 0): Point {
  const u = 1 - t;
  const x = r.a.x * u * u + r.mid.x * 2 * u * t + r.b.x * t * t;
  const y = r.a.y * u * u + r.mid.y * 2 * u * t + r.b.y * t * t;
  const side = runAngle(r, t) + Math.PI / 2;
  return {
    x: layout.originX + (x + Math.cos(side) * off) * layout.size,
    y: layout.originY + (y + Math.sin(side) * off) * layout.size,
  };
}

/** The direction of the current at `t`. */
function runAngle(r: RiverRun, t: number): number {
  const u = 1 - t;
  return Math.atan2(
    (r.mid.y - r.a.y) * u + (r.b.y - r.mid.y) * t,
    (r.mid.x - r.a.x) * u + (r.b.x - r.mid.x) * t,
  );
}

function paintRiver(
  ctx: Ctx2D,
  layout: HexLayout,
  terrain: readonly string[],
  hexes: readonly number[],
  seed: number,
): void {
  const wet = hexes
    .filter((h) => isWater(terrain[h]))
    .map((h) => ({ h, runs: riverRuns(layout, terrain, h, seed) }));
  if (wet.length === 0) return;
  const s = layout.size;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Uneven sand along the banks.
  ctx.fillStyle = LAND.sandDark;
  ctx.beginPath();
  for (const { h, runs } of wet) {
    const rnd = seededRandom(hash32(seed, h, 11));
    for (const run of runs) {
      for (let i = 0; i < 9; i++) {
        const p = onRun(layout, run, rnd(), rnd() < 0.5 ? 0.56 : -0.56);
        const r = (0.1 + rnd() * 0.14) * s;
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      }
    }
  }
  ctx.fill();
  // One path, stroked ever narrower: sand, shore, water, deep water.
  ctx.beginPath();
  for (const { runs } of wet) {
    for (const run of runs) {
      const a = onRun(layout, run, 0);
      const b = onRun(layout, run, 1);
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(
        layout.originX + run.mid.x * s,
        layout.originY + run.mid.y * s,
        b.x,
        b.y,
      );
    }
  }
  for (const [color, width] of [
    [LAND.sandDark, 1.34],
    [LAND.sand, 1.24],
    [LAND.shore, 1.06],
    [LAND.water, 0.98],
    [LAND.waterMid, 0.7],
    [LAND.waterDeep, 0.36],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * s;
    ctx.stroke();
  }
  // Light on the current.
  ctx.strokeStyle = LAND.waterLight;
  ctx.lineWidth = Math.max(0.6, s * 0.03);
  ctx.beginPath();
  for (const { h, runs } of wet) {
    const rnd = seededRandom(hash32(seed, h, 12));
    const [run] = runs;
    if (!run) continue;
    for (let i = 0; i < 4; i++) {
      const t = 0.08 + rnd() * 0.66;
      const off = (rnd() - 0.5) * 0.66;
      const [p, q, r] = [0, 0.09, 0.18].map((d) => onRun(layout, run, t + d, off));
      if (!p || !q || !r) continue;
      ctx.moveTo(p.x, p.y);
      ctx.quadraticCurveTo(q.x, q.y, r.x, r.y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** A plank bridge across the current, with its shadow on the water. */
function paintBridge(ctx: Ctx2D, layout: HexLayout, run: RiverRun, rnd: () => number): void {
  const s = layout.size;
  const c = onRun(layout, run, 0.5);
  const turn = runAngle(run, 0.5) + Math.PI / 2;
  const [planks, long, wide] = [15, 1.36, 0.42];
  const place = (dx: number, dy: number): void => {
    ctx.translate(c.x + dx * s, c.y + dy * s);
    ctx.rotate(turn);
    ctx.scale(s, s);
  };
  ctx.save();
  place(0.07, 0.09);
  ctx.fillStyle = LAND.shadow;
  ctx.fillRect(-long / 2, -wide / 2, long, wide);
  ctx.restore();
  ctx.save();
  place(0, 0);
  const step = long / planks;
  ctx.fillStyle = LAND.beam;
  ctx.fillRect(-long / 2, -wide / 2 + 0.03, long, wide - 0.06);
  for (let i = 0; i < planks; i++) {
    ctx.fillStyle = LAND.planks[Math.floor(rnd() * LAND.planks.length)] ?? '#8a6a42';
    const jut = (rnd() - 0.5) * 0.05;
    ctx.fillRect(-long / 2 + i * step, -wide / 2 + jut, step * 0.84, wide);
  }
  ctx.fillStyle = LAND.beam;
  for (const y of [-wide / 2 + 0.02, wide / 2 - 0.07]) ctx.fillRect(-long / 2, y, long, 0.05);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Standing things
// ---------------------------------------------------------------------------

/** How a point on the ground (y towards the viewer) and a height show on the screen. */
const TILT = 0.8;
const RISE = 0.62;
/** Where a shadow of a thing of height 1 ends on the ground. */
const SHADE: Point = { x: 0.62, y: 0.2 };

/** Adds the outline around a set of points to the current path (always the same way round). */
export function addHull(
  ctx: Pick<Ctx2D, 'moveTo' | 'lineTo' | 'closePath'>,
  pts: readonly Point[],
): void {
  const sorted = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: readonly Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of list) {
      for (;;) {
        const a = out.at(-2);
        const b = out.at(-1);
        if (!a || !b || (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const hull = [...half(sorted), ...half(sorted.reverse())];
  hull.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
}

interface Face {
  readonly pts: readonly V3[];
  readonly color: string;
}

/** Colours of a face by how much light it gets. */
function lit(color: string, light: number): string {
  const [r, g, b] = rgb(color);
  const k = 0.62 + 0.55 * light;
  return `rgb(${Math.min(255, r * k)}, ${Math.min(255, g * k)}, ${Math.min(255, b * k)})`;
}

/** Draws a solid from its faces (corners clockwise seen from outside), in the order given. */
function solid(ctx: Ctx2D, at: Point, size: number, turn: number, faces: readonly Face[]): void {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0.5, size * 0.016);
  ctx.strokeStyle = LAND.outline;
  for (const f of faces) {
    const p = f.pts.map(([x, y, z]): V3 => [x * cos - y * sin, x * sin + y * cos, z]);
    const [a, b, c] = p;
    if (!a || !b || !c) continue;
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    // Only faces turned to the viewer (from the front and above).
    if (n[1] * RISE + n[2] * TILT >= -1e-9) continue;
    const len = Math.hypot(...n);
    const light = Math.max(0, (0.58 * n[0] - 0.18 * n[1] - 0.79 * n[2]) / len);
    ctx.beginPath();
    p.forEach(([x, y, z], i) => {
      const X = at.x + x * size;
      const Y = at.y + (y * TILT - z * RISE) * size;
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    });
    ctx.closePath();
    ctx.fillStyle = lit(f.color, light);
    ctx.fill();
    ctx.stroke();
  }
}

/** The faces of a box standing on the ground, centred on (x, y). */
function box(
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  color: string,
): Face[] {
  const [l, r, b, f, t] = [x - w / 2, x + w / 2, y - d / 2, y + d / 2, z + h];
  const wall = (x0: number, y0: number, x1: number, y1: number): Face => ({
    color,
    pts: [
      [x0, y0, z],
      [x1, y1, z],
      [x1, y1, t],
      [x0, y0, t],
    ],
  });
  return [
    wall(r, b, l, b),
    wall(l, b, l, f),
    wall(r, f, r, b),
    wall(l, f, r, f),
    {
      color,
      pts: [
        [l, f, t],
        [r, f, t],
        [r, b, t],
        [l, b, t],
      ],
    },
  ];
}

/** A small house with a pitched roof (ridge along x). */
function house(w: number, d: number, h: number, roof: string): Face[] {
  const [l, r, b, f] = [-w / 2, w / 2, -d / 2, d / 2];
  const top = h + d * 0.62;
  const o = 0.035;
  const wall = LAND.wall;
  const gable = (x: number, y0: number, y1: number): Face => ({
    color: wall,
    pts: [
      [x, y0, 0],
      [x, y1, 0],
      [x, y1, h],
      [x, 0, top],
      [x, y0, h],
    ],
  });
  const slope = (y: number, x0: number, x1: number): Face => ({
    color: roof,
    pts: [
      [x0, y, h - 0.03],
      [x1, y, h - 0.03],
      [x1, 0, top],
      [x0, 0, top],
    ],
  });
  return [
    ...box(0, 0, 0, w, d, h, wall).slice(0, 4),
    gable(l, b, f),
    gable(r, f, b),
    slope(b - o, r + o, l - o),
    slope(f + o, l - o, r + o),
  ];
}

/** Something that stands on the map: where, its shadow and how to draw it. */
interface Thing {
  readonly at: Point;
  /** Corners of its foot around `at` and its height, in hex radii. */
  readonly foot: readonly Point[];
  readonly height: number;
  readonly draw: (ctx: Ctx2D, at: Point, size: number) => void;
}

const ring = (r: number, n = 8): Point[] =>
  Array.from({ length: n }, (_, i) => ({
    x: Math.cos((i / n) * Math.PI * 2) * r,
    y: Math.sin((i / n) * Math.PI * 2) * r * TILT,
  }));

const corners = (w: number, d: number, turn: number): Point[] =>
  [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([x = 0, y = 0]) => ({
    x: x * Math.cos(turn) - y * Math.sin(turn),
    y: (x * Math.sin(turn) + y * Math.cos(turn)) * TILT,
  }));

// Trees are drawn once per size and stamped, since a forest holds many.
const FIRS = 6;
const ROUNDS = 3;
const stamps = new Map<string, AnyCanvas | null>();

/** The picture of a tree, one hex radius wide and high; its foot at (0.5, 0.92). */
function treeStamp(kind: 'fir' | 'round', variant: number, px: number): AnyCanvas | null {
  const key = `${kind}${variant}@${px}`;
  const known = stamps.get(key);
  if (known !== undefined) return known;
  const { canvas, ctx } = offscreenCanvas(px, px);
  if (ctx) {
    ctx.scale(px, px);
    ctx.translate(0.5, 0.92);
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.6 / px, 0.016);
    ctx.strokeStyle = LAND.outline;
    (kind === 'fir' ? paintFir : paintRound)(ctx, variant, seededRandom(hash32(977, variant, 3)));
  }
  // A handful of zoom levels; start over rather than track their age.
  if (stamps.size > 120) stamps.clear();
  stamps.set(key, ctx ? canvas : null);
  return ctx ? canvas : null;
}

function paintFir(ctx: Ctx2D, variant: number, rnd: () => number): void {
  const [dark, mid, light] = LAND.fir[variant % LAND.fir.length] ?? [
    '#22381a',
    '#35552a',
    '#55793a',
  ];
  ctx.fillStyle = LAND.trunk;
  ctx.fillRect(-0.035, -0.09, 0.07, 0.1);
  const tiers = 4;
  const tall = 0.72;
  for (let i = 0; i < tiers; i++) {
    const foot = -0.05 - (i * tall * 0.62) / (tiers - 1);
    const tip = Math.max(-0.05 - tall, foot - tall * 0.42);
    const half = 0.235 * (1 - i * 0.235);
    const points: Point[] = [{ x: 0, y: tip }];
    const teeth = 6;
    for (let k = 0; k <= teeth; k++) {
      const x = half - (2 * half * k) / teeth;
      const curve = 0.05 * (1 - (x / half) ** 2);
      points.push({
        x: x + (rnd() - 0.5) * 0.02,
        y: foot + curve + (k % 2 === 0 ? 0.012 : -0.035) + (rnd() - 0.5) * 0.012,
      });
    }
    const g = ctx.createLinearGradient(-half, 0, half, 0);
    g.addColorStop(0, light);
    g.addColorStop(0.42, mid);
    g.addColorStop(1, dark);
    ctx.beginPath();
    points.forEach((p, k) => {
      if (k === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.stroke();
  }
}

function paintRound(ctx: Ctx2D, variant: number, rnd: () => number): void {
  const [dark, mid, light] = LAND.leaf[variant % LAND.leaf.length] ?? [
    '#3a5424',
    '#55742f',
    '#83a048',
  ];
  ctx.fillStyle = LAND.trunk;
  ctx.fillRect(-0.035, -0.12, 0.07, 0.13);
  const crown = [
    { x: -0.13, y: -0.24, r: 0.13 },
    { x: 0.14, y: -0.23, r: 0.125 },
    { x: 0.01, y: -0.2, r: 0.14 },
    { x: -0.06, y: -0.38, r: 0.135 },
    { x: 0.09, y: -0.36, r: 0.12 },
  ].map((b) => ({ ...b, x: b.x + (rnd() - 0.5) * 0.04 }));
  const disc = (b: { x: number; y: number; r: number }): void => {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
  };
  for (const b of crown) {
    disc(b);
    ctx.stroke();
  }
  for (const b of crown) {
    const g = ctx.createRadialGradient(b.x - b.r * 0.45, b.y - b.r * 0.5, 0, b.x, b.y, b.r * 1.15);
    g.addColorStop(0, light);
    g.addColorStop(0.5, mid);
    g.addColorStop(1, dark);
    disc(b);
    ctx.fillStyle = g;
    ctx.fill();
  }
}

function tree(at: Point, scale: number, kind: 'fir' | 'round', variant: number): Thing {
  return {
    at,
    foot: ring((kind === 'fir' ? 0.17 : 0.2) * scale),
    height: (kind === 'fir' ? 0.85 : 0.55) * scale,
    draw: (ctx, p, size) => {
      const px = Math.max(4, Math.ceil(size));
      const stamp = treeStamp(kind, variant, px);
      const w = size * scale;
      if (stamp) ctx.drawImage(stamp, p.x - w / 2, p.y - w * 0.92, w, w);
    },
  };
}

const block = (at: Point, turn: number, w: number, d: number, h: number, faces: Face[]): Thing => ({
  at,
  foot: corners(w, d, turn),
  height: h,
  draw: (ctx, p, size) => {
    solid(ctx, p, size, turn, faces);
  },
});

/** A point around a centre at a distance in hex radii. */
const around = (c: Point, angle: number, r: number, size: number): Point => ({
  x: c.x + Math.cos(angle) * r * size,
  y: c.y + Math.sin(angle) * r * size,
});

/** Everything that stands on one hex. */
function thingsOn(kind: string, c: Point, size: number, rnd: () => number): Thing[] {
  const out: Thing[] = [];
  if (kind === 'forest') {
    const placed: Point[] = [];
    for (let tries = 0; tries < 90 && placed.length < 17; tries++) {
      const p = around(c, rnd() * Math.PI * 2, 0.86 * Math.sqrt(rnd()), size);
      if (placed.some((q) => Math.hypot(p.x - q.x, (p.y - q.y) * 1.25) < size * 0.3)) continue;
      placed.push(p);
      const fir = rnd() < 0.86;
      const variant = Math.floor(rnd() * (fir ? FIRS : ROUNDS));
      out.push(tree(p, 0.66 + rnd() * 0.32, fir ? 'fir' : 'round', variant));
    }
  } else if (kind === 'field') {
    const n = rnd() < 0.4 ? 1 + Math.floor(rnd() * 2) : 0;
    for (let i = 0; i < n; i++) {
      const p = around(c, rnd() * Math.PI * 2, 0.55 + rnd() * 0.25, size);
      const fir = rnd() < 0.3;
      out.push(tree(p, 0.32 + rnd() * 0.24, fir ? 'fir' : 'round', Math.floor(rnd() * 3)));
    }
  } else if (kind === 'village') {
    const start = rnd() * Math.PI * 2;
    for (let i = 0; i < 5; i++) {
      const p = around(c, start + i * 1.257 + (rnd() - 0.5) * 0.35, 0.52 + rnd() * 0.12, size);
      const roof = LAND.roofs[Math.floor(rnd() * LAND.roofs.length)] ?? '#a4553a';
      const k = 0.85 + rnd() * 0.3;
      const [w, d, h] = [0.38 * k, 0.26 * k, 0.17 * k];
      out.push(block(p, (rnd() - 0.5) * 1.5, w, d, h + d * 0.6, house(w, d, h, roof)));
    }
    out.push(tree(around(c, start + 0.6, 0.72, size), 0.5, 'round', 0));
  } else if (kind === 'ruins') {
    const start = rnd() * Math.PI * 2;
    for (let i = 0; i < 4; i++) {
      const p = around(c, start + i * 1.57 + (rnd() - 0.5) * 0.4, 0.46 + rnd() * 0.18, size);
      const turn = rnd() * Math.PI * 2;
      // What is left of a corner: two walls in steps of different height.
      for (const [t, sign] of [
        [turn, 1],
        [turn + Math.PI / 2, -1],
      ] as const) {
        for (let k = 0; k < 3; k++) {
          const h = (0.3 - k * 0.08) * (0.6 + rnd() * 0.6);
          const q = around(p, t, (0.06 + k * 0.13) * (sign === 1 ? 1 : 0.9), size);
          const at = { x: q.x, y: p.y + (q.y - p.y) * TILT };
          out.push(block(at, t, 0.13, 0.07, h, box(0, 0, 0, 0.13, 0.07, h, LAND.stone)));
        }
      }
    }
    for (let i = 0; i < 9; i++) {
      const p = around(c, rnd() * Math.PI * 2, 0.15 + rnd() * 0.65, size);
      const w = 0.05 + rnd() * 0.07;
      out.push(
        block(p, rnd() * 3, w, w * 0.8, w * 0.6, box(0, 0, 0, w, w * 0.8, w * 0.6, LAND.stone)),
      );
    }
  }
  return out;
}

/** Short grass strokes. */
function paintTufts(ctx: Ctx2D, c: Point, size: number, rnd: () => number): void {
  for (let i = 0; i < 9; i++) {
    const p = around(c, rnd() * Math.PI * 2, 0.92 * Math.sqrt(rnd()), size);
    const h = size * (0.05 + rnd() * 0.05);
    for (const lean of [-0.5, 0, 0.5]) {
      ctx.moveTo(p.x + lean * h * 0.4, p.y);
      ctx.lineTo(p.x + lean * h, p.y - h);
    }
  }
}

// ---------------------------------------------------------------------------
// The layer
// ---------------------------------------------------------------------------

const addHexes = (ctx: Ctx2D, layout: HexLayout, hexes: readonly number[], grow: number): void => {
  ctx.beginPath();
  for (const h of hexes) addHex(ctx, hexCenter(layout, h), layout.size + grow);
};

/**
 * Paints the landscape into `ctx` in the layout's coordinates: the whole map, or
 * only `options.hexes`.
 */
export function drawLandscape(
  ctx: Ctx2D,
  layout: HexLayout,
  input: TerrainInput,
  options: TerrainOptions = {},
): void {
  const { terrain } = input;
  const { size } = layout;
  const seed = hashString(input.seed);
  const all = new Set(terrain.keys());
  const list = [...(options.hexes ?? all)].sort((a, b) => a - b);
  const random = (h: number, layer: number): (() => number) => seededRandom(hash32(seed, h, layer));

  ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.save();
  addHexes(ctx, layout, list, 0.6);
  ctx.clip();
  paintGround(ctx, layout, terrain, seed);
  for (const h of list) {
    if (terrain[h] !== 'field') continue;
    const rnd = random(h, 21);
    if (rnd() < 0.24) paintCrops(ctx, hexCenter(layout, h), size, rnd);
  }
  if (size >= 18) {
    ctx.beginPath();
    for (const h of list) {
      if (terrain[h] === 'field') paintTufts(ctx, hexCenter(layout, h), size, random(h, 22));
    }
    ctx.lineWidth = Math.max(0.6, size * 0.018);
    ctx.strokeStyle = LAND.tuft;
    ctx.stroke();
  }
  paintRiver(ctx, layout, terrain, list, seed);

  addHexes(ctx, layout, list, 0);
  ctx.lineWidth = Math.max(0.7, size * 0.03);
  ctx.strokeStyle = LAND.hexEdge;
  ctx.stroke();
  ctx.restore();

  for (const h of list) {
    const run = terrain[h] === 'ford' ? riverRuns(layout, terrain, h, seed)[0] : undefined;
    if (run) paintBridge(ctx, layout, run, random(h, 23));
  }

  const things = list.flatMap((h) =>
    thingsOn(terrain[h] ?? 'field', hexCenter(layout, h), size, random(h, 24)),
  );
  things.sort((a, b) => a.at.y - b.at.y);
  // All shadows in one fill, so they do not add up where they overlap.
  ctx.beginPath();
  for (const t of things) {
    const foot = t.foot.map((p) => ({ x: t.at.x + p.x * size, y: t.at.y + p.y * size }));
    const [dx, dy] = [SHADE.x * t.height * size, SHADE.y * t.height * size];
    // The shadow of a tree narrows to its tip, that of a house keeps its width.
    const tip =
      t.foot.length > 4
        ? [{ x: t.at.x + dx, y: t.at.y + dy }]
        : foot.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    addHull(ctx, [...foot, ...tip]);
  }
  ctx.fillStyle = LAND.shadow;
  ctx.fill();
  for (const t of things) t.draw(ctx, t.at, size);

  // Hex lines once more, faintly, so forests can be counted too.
  addHexes(ctx, layout, list, 0);
  ctx.lineWidth = Math.max(0.6, size * 0.022);
  ctx.strokeStyle = LAND.hexEdgeTop;
  ctx.stroke();
  ctx.lineWidth = Math.max(1, size * 0.08);
  ctx.strokeStyle = LAND.border;
  hexSetOutline(ctx, layout, all, 0, list);
}
