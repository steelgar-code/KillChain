/**
 * The static terrain layer: hexes painted procedurally (no bitmaps). It
 * depends only on the map (terrain ids and seed) and the hex size, so the
 * renderer caches it: in square tiles at a few zoom levels, plus one small
 * overview of the whole map (`terrain-cache.ts`). A tile paints only the
 * hexes that reach into it.
 *
 * Look: the prototype's terrain colours with per-hex tonal variation, grass
 * strokes and crop furrows on fields, layered tree crowns in forests, broken
 * walls and craters in ruins, banks and flow lines along the river, stepping
 * stones at fords, roofed houses in villages, crisp hex edges, a faint paper
 * grain and a vignette. Decoration is seeded from the game seed and the hex
 * index, so a map always looks the same.
 *
 * @module
 */
import { MAP } from '../theme.ts';
import {
  hash32,
  hashString,
  hexPath,
  hexSetOutline,
  offscreenCanvas,
  roundRectPath,
  seededRandom,
  shade,
  type AnyCanvas,
  type Ctx2D,
} from './draw.ts';
import { edgeNeighbour, hexCenter, hexCorner, type HexLayout, type Point } from './layout.ts';

/** The map facts the terrain layer needs. */
export interface TerrainInput {
  readonly terrain: readonly string[];
  readonly seed: string;
}

/** What part of the map to paint, and how. */
export interface TerrainOptions {
  /** Hexes to paint (default: all). */
  readonly hexes?: readonly number[];
  /** Darken the corners of the drawing area (default: true). */
  readonly vignette?: boolean;
}

const isWater = (t: string | undefined): boolean => t === 'river' || t === 'ford';

/** True for a hex in the first or last column or row. */
function onBorder(layout: HexLayout, hex: number): boolean {
  const col = hex % layout.cols;
  return (
    col === 0 ||
    col === layout.cols - 1 ||
    hex < layout.cols ||
    hex >= layout.cols * (layout.rows - 1)
  );
}

/** Edge of the grain image in px; terrain tiles are a multiple of it, so it joins. */
const GRAIN = 256;
let grainImage: AnyCanvas | null = null;

/** Faint paper grain as a repeating fill (one image, not thousands of dots per tile). */
function grainPattern(ctx: Ctx2D): CanvasPattern | null {
  if (!grainImage) {
    const { canvas, ctx: g } = offscreenCanvas(GRAIN, GRAIN);
    if (!g) return null;
    const rnd = seededRandom(0x5bd1e995);
    for (let i = 0; i < (GRAIN * GRAIN) / 90; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 240, 0.04)';
      g.fillRect(rnd() * GRAIN, rnd() * GRAIN, 1.2, 1.2);
    }
    grainImage = canvas;
  }
  return ctx.createPattern(grainImage, 'repeat');
}

/** Base colour of a terrain id. */
export function terrainColor(id: string): string {
  return MAP.terrain[id] ?? MAP.terrainFallback;
}

/**
 * Paints the terrain layer into `ctx` in the layout's coordinates: every hex,
 * or only `options.hexes` (decoration is seeded per hex, so tiles painted
 * separately join seamlessly).
 */
export function drawTerrain(
  ctx: Ctx2D,
  layout: HexLayout,
  input: TerrainInput,
  options: TerrainOptions = {},
): void {
  const { terrain } = input;
  const base = hashString(input.seed);
  const size = layout.size;
  const all = new Set<number>();
  for (let h = 0; h < terrain.length; h++) all.add(h);
  const list = options.hexes ?? [...all];

  ctx.clearRect(0, 0, layout.width, layout.height);

  // Drop shadow around the hex field. Blurring is slow, and only the shadow of
  // the hexes on the map's border shows.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = size * 0.8;
  ctx.fillStyle = MAP.backdrop;
  for (const h of list) {
    if (!onBorder(layout, h)) continue;
    hexPath(ctx, hexCenter(layout, h), size + 0.5);
    ctx.fill();
  }
  ctx.restore();

  // 1. Base fills with tonal variation.
  for (const h of list) {
    const t = terrain[h] ?? 'field';
    const c = hexCenter(layout, h);
    const jitter = ((hash32(base, h, 1) % 1000) / 1000 - 0.5) * 0.09;
    hexPath(ctx, c, size + 0.6);
    ctx.fillStyle = shade(terrainColor(t), jitter);
    ctx.fill();
  }

  // 2. Ground texture, clipped to each hex.
  for (const h of list) {
    const t = terrain[h] ?? 'field';
    const c = hexCenter(layout, h);
    const rnd = seededRandom(hash32(base, h, 2));
    ctx.save();
    hexPath(ctx, c, size + 0.6);
    ctx.clip();
    switch (t) {
      case 'field':
        fieldTexture(ctx, c, size, rnd);
        break;
      case 'forest':
        speckle(ctx, c, size, rnd, 'rgba(25, 40, 15, 0.25)', 18, 0.05);
        break;
      case 'ruins':
        speckle(ctx, c, size, rnd, 'rgba(60, 55, 48, 0.35)', 16, 0.045);
        speckle(ctx, c, size, rnd, 'rgba(230, 225, 210, 0.25)', 10, 0.035);
        break;
      case 'village':
        villageGround(ctx, c, size, rnd);
        break;
      case 'river':
        waterTexture(ctx, c, size, false);
        break;
      case 'ford':
        waterTexture(ctx, c, size, true);
        break;
      default:
        speckle(ctx, c, size, rnd, 'rgba(0, 0, 0, 0.15)', 10, 0.04);
    }
    ctx.restore();
  }

  // 3. River banks and flow.
  for (const h of list) {
    const t = terrain[h];
    if (!isWater(t)) continue;
    const c = hexCenter(layout, h);
    const flow = flowDirection(layout, terrain, h);
    drawBanks(ctx, layout, terrain, h, c);
    if (t === 'river') {
      flowLines(ctx, c, size, flow, seededRandom(hash32(base, h, 3)));
    } else {
      fordCrossing(ctx, c, size, flow, seededRandom(hash32(base, h, 3)));
    }
  }

  // 4. Ruins and villages (inside their hex).
  for (const h of list) {
    const t = terrain[h];
    const c = hexCenter(layout, h);
    if (t === 'ruins') rubble(ctx, c, size, seededRandom(hash32(base, h, 4)));
    else if (t === 'village') houses(ctx, c, size, seededRandom(hash32(base, h, 4)));
  }

  // 5. Trees, top to bottom so lower crowns overlap upper ones.
  const trees: { x: number; y: number; r: number; tone: number }[] = [];
  for (const h of list) {
    if (terrain[h] !== 'forest') continue;
    const c = hexCenter(layout, h);
    const rnd = seededRandom(hash32(base, h, 5));
    const n = 7 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * size * 0.62;
      trees.push({
        x: c.x + Math.cos(a) * d,
        y: c.y + Math.sin(a) * d * 0.95,
        r: size * (0.16 + rnd() * 0.1),
        tone: Math.floor(rnd() * MAP.treeCrown.length),
      });
    }
  }
  trees.sort((a, b) => a.y - b.y);
  drawTrees(ctx, trees, size);

  // 6. Hex edges and the field outline.
  ctx.lineWidth = Math.max(0.6, size * 0.035);
  ctx.strokeStyle = MAP.hexEdge;
  ctx.beginPath();
  for (const h of list) {
    const c = hexCenter(layout, h);
    for (let k = 0; k < 6; k++) {
      const p = hexCorner(c, size, k);
      if (k === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }
  ctx.stroke();
  ctx.lineWidth = Math.max(1, size * 0.08);
  ctx.strokeStyle = 'rgba(12, 15, 8, 0.85)';
  hexSetOutline(ctx, layout, all, 0, list);

  // 7. Paper grain and vignette over the field.
  ctx.beginPath();
  for (const h of list) {
    const c = hexCenter(layout, h);
    for (let k = 0; k < 6; k++) {
      const p = hexCorner(c, size + 0.6, k);
      if (k === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }
  const grain = grainPattern(ctx);
  if (grain) {
    ctx.fillStyle = grain;
    ctx.fill();
  }
  if (options.vignette === false) return;
  ctx.save();
  ctx.clip();
  const g = ctx.createRadialGradient(
    layout.width / 2,
    layout.height / 2,
    Math.min(layout.width, layout.height) * 0.35,
    layout.width / 2,
    layout.height / 2,
    Math.max(layout.width, layout.height) * 0.75,
  );
  g.addColorStop(0, 'rgba(0, 0, 0, 0)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Per-terrain decoration
// ---------------------------------------------------------------------------

/** Random point within `spread * size` of the centre. */
function scatter(c: Point, size: number, rnd: () => number, spread = 0.8): Point {
  const a = rnd() * Math.PI * 2;
  const d = Math.sqrt(rnd()) * size * spread;
  return { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
}

function speckle(
  ctx: Ctx2D,
  c: Point,
  size: number,
  rnd: () => number,
  color: string,
  n: number,
  r: number,
): void {
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const p = scatter(c, size, rnd, 0.95);
    ctx.beginPath();
    ctx.arc(p.x, p.y, size * r * (0.5 + rnd()), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Grass strokes, and crop furrows on some fields. */
function fieldTexture(ctx: Ctx2D, c: Point, size: number, rnd: () => number): void {
  if (rnd() < 0.4) {
    const a = rnd() * Math.PI;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const step = size * 0.2;
    ctx.strokeStyle = 'rgba(90, 80, 40, 0.13)';
    ctx.lineWidth = Math.max(0.6, size * 0.05);
    ctx.beginPath();
    for (let o = -size * 1.2; o <= size * 1.2; o += step) {
      const ox = c.x - dy * o;
      const oy = c.y + dx * o;
      ctx.moveTo(ox - dx * size * 1.2, oy - dy * size * 1.2);
      ctx.lineTo(ox + dx * size * 1.2, oy + dy * size * 1.2);
    }
    ctx.stroke();
  }
  ctx.lineWidth = Math.max(0.6, size * 0.045);
  ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const p = scatter(c, size, rnd, 0.95);
    const len = size * (0.08 + rnd() * 0.08);
    const tilt = (rnd() - 0.5) * 0.9;
    ctx.strokeStyle = rnd() < 0.6 ? 'rgba(95, 105, 50, 0.35)' : 'rgba(250, 245, 215, 0.3)';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + Math.sin(tilt) * len, p.y - Math.cos(tilt) * len);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

/** Trodden earth and garden plots around village houses. */
function villageGround(ctx: Ctx2D, c: Point, size: number, rnd: () => number): void {
  for (let i = 0; i < 3; i++) {
    const p = scatter(c, size, rnd, 0.75);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(rnd() * Math.PI);
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(110, 130, 60, 0.28)' : 'rgba(140, 110, 60, 0.22)';
    ctx.fillRect(-size * 0.22, -size * 0.12, size * 0.44, size * 0.24);
    ctx.restore();
  }
  speckle(ctx, c, size, rnd, 'rgba(90, 70, 40, 0.2)', 10, 0.04);
}

/** Water body: darker middle, light ripples. */
function waterTexture(ctx: Ctx2D, c: Point, size: number, shallow: boolean): void {
  const g = ctx.createRadialGradient(c.x, c.y, size * 0.1, c.x, c.y, size * 1.05);
  if (shallow) {
    g.addColorStop(0, '#8fb6c8');
    g.addColorStop(1, '#6f9cb5');
  } else {
    g.addColorStop(0, MAP.waterDeep);
    g.addColorStop(1, MAP.water);
  }
  ctx.fillStyle = g;
  ctx.fillRect(c.x - size * 1.1, c.y - size * 1.1, size * 2.2, size * 2.2);
}

/** Direction of the river through a water hex (towards +x), from its water neighbours. */
function flowDirection(layout: HexLayout, terrain: readonly string[], hex: number): Point {
  let x = 0;
  let y = 0;
  for (let k = 0; k < 6; k++) {
    const n = edgeNeighbour(layout, hex, k);
    if (n === null || !isWater(terrain[n])) continue;
    let dx = Math.cos((Math.PI / 3) * k);
    let dy = Math.sin((Math.PI / 3) * k);
    if (dx < -1e-6 || (Math.abs(dx) <= 1e-6 && dy < 0)) {
      dx = -dx;
      dy = -dy;
    }
    x += dx;
    y += dy;
  }
  const len = Math.hypot(x, y);
  return len < 1e-6 ? { x: 1, y: 0 } : { x: x / len, y: y / len };
}

/** Sandy banks along the edges where water meets land. */
function drawBanks(
  ctx: Ctx2D,
  layout: HexLayout,
  terrain: readonly string[],
  hex: number,
  c: Point,
): void {
  const size = layout.size;
  for (let k = 0; k < 6; k++) {
    const n = edgeNeighbour(layout, hex, k);
    if (n === null || isWater(terrain[n])) continue;
    const p = hexCorner(c, size, k);
    const q = hexCorner(c, size, k + 1);
    // Pull the bank slightly into the water hex.
    const ix = (c.x - (p.x + q.x) / 2) * 0.06;
    const iy = (c.y - (p.y + q.y) / 2) * 0.06;
    ctx.lineCap = 'round';
    ctx.strokeStyle = MAP.bank;
    ctx.lineWidth = size * 0.16;
    ctx.beginPath();
    ctx.moveTo(p.x + ix, p.y + iy);
    ctx.lineTo(q.x + ix, q.y + iy);
    ctx.stroke();
    ctx.strokeStyle = MAP.bankDark;
    ctx.lineWidth = Math.max(0.7, size * 0.04);
    ctx.beginPath();
    ctx.moveTo(p.x + ix * 2.6, p.y + iy * 2.6);
    ctx.lineTo(q.x + ix * 2.6, q.y + iy * 2.6);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
}

/** Light wavy strokes along the flow. */
function flowLines(ctx: Ctx2D, c: Point, size: number, flow: Point, rnd: () => number): void {
  const px = -flow.y;
  const py = flow.x;
  ctx.strokeStyle = MAP.waterLight;
  ctx.lineWidth = Math.max(0.7, size * 0.05);
  ctx.lineCap = 'round';
  for (const off of [-0.32, 0.02, 0.34]) {
    const shift = (rnd() - 0.5) * 0.4;
    const ox = c.x + px * off * size + flow.x * shift * size;
    const oy = c.y + py * off * size + flow.y * shift * size;
    const len = size * (0.28 + rnd() * 0.12);
    const wob = size * 0.07;
    ctx.beginPath();
    ctx.moveTo(ox - flow.x * len, oy - flow.y * len);
    ctx.quadraticCurveTo(ox + px * wob, oy + py * wob, ox + flow.x * len, oy + flow.y * len);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

/** A gravel bar with stepping stones across the flow. */
function fordCrossing(ctx: Ctx2D, c: Point, size: number, flow: Point, rnd: () => number): void {
  const px = -flow.y;
  const py = flow.x;
  ctx.strokeStyle = 'rgba(220, 205, 160, 0.55)';
  ctx.lineWidth = size * 0.42;
  ctx.beginPath();
  ctx.moveTo(c.x - px * size, c.y - py * size);
  ctx.lineTo(c.x + px * size, c.y + py * size);
  ctx.stroke();
  for (let i = -2; i <= 2; i++) {
    const t = i * 0.3 * size;
    const jx = (rnd() - 0.5) * size * 0.12;
    const jy = (rnd() - 0.5) * size * 0.12;
    ctx.fillStyle = 'rgba(40, 50, 40, 0.35)';
    ctx.beginPath();
    ctx.ellipse(
      c.x + px * t + jx + 1,
      c.y + py * t + jy + 1.2,
      size * 0.11,
      size * 0.08,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.fillStyle = MAP.fordStone;
    ctx.beginPath();
    ctx.ellipse(c.x + px * t + jx, c.y + py * t + jy, size * 0.11, size * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  flowLines(ctx, c, size * 0.8, flow, rnd);
}

/** Broken walls, debris and sometimes a crater. */
function rubble(ctx: Ctx2D, c: Point, size: number, rnd: () => number): void {
  if (rnd() < 0.6) {
    const p = scatter(c, size, rnd, 0.4);
    const r = size * (0.16 + rnd() * 0.08);
    ctx.fillStyle = 'rgba(50, 45, 38, 0.35)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(210, 205, 190, 0.35)';
    ctx.lineWidth = Math.max(0.7, size * 0.04);
    ctx.stroke();
  }
  const walls = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < walls; i++) {
    const p = scatter(c, size, rnd, 0.55);
    const a = Math.floor(rnd() * 4) * (Math.PI / 2) + (rnd() - 0.5) * 0.3;
    const w = size * (0.28 + rnd() * 0.18);
    const th = size * 0.09;
    const color = MAP.rubble[Math.floor(rnd() * MAP.rubble.length)] ?? '#7b766b';
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(a);
    ctx.fillStyle = MAP.rubbleDark;
    ctx.fillRect(-w / 2 + size * 0.04, -th / 2 + size * 0.05, w, th);
    ctx.fillRect(-w / 2 + size * 0.04, -th / 2 + size * 0.05, th, w * 0.6);
    ctx.fillStyle = color;
    ctx.fillRect(-w / 2, -th / 2, w, th);
    ctx.fillRect(-w / 2, -th / 2, th, w * 0.6);
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(70, 65, 58, 0.7)';
  for (let i = 0; i < 9; i++) {
    const p = scatter(c, size, rnd, 0.7);
    const s = size * (0.03 + rnd() * 0.04);
    ctx.fillRect(p.x, p.y, s, s);
  }
}

/** Two or three houses with pitched roofs and shadows. */
function houses(ctx: Ctx2D, c: Point, size: number, rnd: () => number): void {
  const n = 3;
  const start = rnd() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const a = start + (i * Math.PI * 2) / n + (rnd() - 0.5) * 0.5;
    const d = size * (0.3 + rnd() * 0.12);
    const x = c.x + Math.cos(a) * d;
    const y = c.y + Math.sin(a) * d;
    const w = size * (0.34 + rnd() * 0.1);
    const h = size * (0.24 + rnd() * 0.06);
    const rot = (rnd() - 0.5) * 0.9;
    const roof = MAP.roof[Math.floor(rnd() * MAP.roof.length)] ?? '#8a5a32';
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(30, 25, 15, 0.4)';
    roundRectPath(ctx, -w / 2 + size * 0.05, -h / 2 + size * 0.06, w, h, size * 0.03);
    ctx.fill();
    ctx.fillStyle = roof;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, size * 0.03);
    ctx.fill();
    ctx.fillStyle = MAP.roofLight;
    ctx.fillRect(-w / 2, -h / 2, w, h / 2);
    ctx.strokeStyle = 'rgba(40, 25, 10, 0.6)';
    ctx.lineWidth = Math.max(0.6, size * 0.03);
    ctx.beginPath();
    ctx.moveTo(-w / 2, 0);
    ctx.lineTo(w / 2, 0);
    ctx.stroke();
    roundRectPath(ctx, -w / 2, -h / 2, w, h, size * 0.03);
    ctx.stroke();
    ctx.restore();
  }
}

/** Tree crowns: shadows first, then crowns with a light top-left. */
function drawTrees(
  ctx: Ctx2D,
  trees: readonly { x: number; y: number; r: number; tone: number }[],
  size: number,
): void {
  ctx.fillStyle = MAP.treeShadow;
  for (const t of trees) {
    ctx.beginPath();
    ctx.arc(t.x + size * 0.07, t.y + size * 0.09, t.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineWidth = Math.max(0.5, size * 0.025);
  ctx.strokeStyle = 'rgba(20, 32, 12, 0.45)';
  for (const t of trees) {
    ctx.fillStyle = MAP.treeCrown[t.tone] ?? '#4a6b32';
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = MAP.treeLight;
    ctx.beginPath();
    ctx.arc(t.x - t.r * 0.3, t.y - t.r * 0.32, t.r * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
}
