/**
 * Map symbols: the prototype's map language, polished.
 *
 * - Friendly units: blue rounded squares with a white symbol (outposts
 *   green), pips for drone stock (green = a truck can reach it, orange = cut
 *   off, plus a warning triangle so colour is never the only cue) or HP.
 *   Outposts: red corner dot = revealed, yellow dot + dashed rim = holding
 *   fire, translucent = still hidden. A gold star marks truck Priority.
 * - Hostiles: red diamonds with the enemy's map letter; HP pips above 1 HP;
 *   gold corner brackets when an FPV spot can strike it now. Airborne
 *   enemies (scout drones) float above a ground shadow with a quadcopter
 *   silhouette instead of the letter; minelayers (sappers) carry a small mine
 *   badge at the upper right.
 * - Revealed mines: dark spiked discs with an orange rim, the clearing odds
 *   beside them during a wave, gold brackets when an FPV spot can strike.
 * - Last seen: dashed red diamond with "?" and the kind's letter, fading.
 * - Trucks: small top-down vehicles with cargo crates; returning trucks are
 *   grey with a dashed outline.
 *
 * Unit and enemy kinds the client does not know yet are drawn with a
 * fallback symbol and the letter from the rules data, so new engine content
 * renders before it gets a bespoke symbol. To add a bespoke unit symbol,
 * add a painter to {@link UNIT_PAINTERS}.
 *
 * @module
 */
import type { EnemyView, LastSeenMarker, TruckView, UnitView } from '../../core/index.ts';
import { MAP } from '../theme.ts';
import { diamondPath, pips, roundRectPath, type Ctx2D } from './draw.ts';
import type { Point } from './layout.ts';

/** Font stack for map letters and floating texts. */
export const MAP_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

/** Facts a unit painter needs besides the unit. */
export interface UnitPaintContext {
  /** Hex radius in CSS px. */
  readonly size: number;
  readonly phase: 'planning' | 'wave' | 'over';
  /** FPV drone capacity (rules). */
  readonly fpvMax: number;
  /** FPV launches per turn (rules). */
  readonly fpvLaunches: number;
  /** Outpost maximum HP (rules). */
  readonly outpostMaxHp: number;
}

/** Draws a unit's symbol and badges centred on `p`. */
export type UnitPainter = (ctx: Ctx2D, unit: UnitView, p: Point, pc: UnitPaintContext) => void;

/** Rounded-square body of a friendly marker with a soft shadow and top light. */
function body(ctx: Ctx2D, p: Point, half: number, fill: string, dashed = false): void {
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  roundRectPath(
    ctx,
    p.x - half + half * 0.08,
    p.y - half + half * 0.12,
    2 * half,
    2 * half,
    half * 0.32,
  );
  ctx.fill();
  roundRectPath(ctx, p.x - half, p.y - half, 2 * half, 2 * half, half * 0.32);
  ctx.fillStyle = fill;
  ctx.fill();
  const g = ctx.createLinearGradient(p.x, p.y - half, p.x, p.y + half);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
  g.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.12)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = Math.max(1, half * 0.11);
  ctx.strokeStyle = dashed ? MAP.hold : MAP.friendlyInk;
  if (dashed) ctx.setLineDash([half * 0.3, half * 0.2]);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Small filled dot at a corner of a marker. */
function cornerDot(ctx: Ctx2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, r * 0.35);
  ctx.strokeStyle = 'rgba(10, 12, 8, 0.85)';
  ctx.stroke();
}

/** Five-pointed star (truck Priority). */
function star(ctx: Ctx2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(0.7, r * 0.2);
  ctx.strokeStyle = 'rgba(10, 12, 8, 0.85)';
  ctx.stroke();
}

/** Orange warning triangle: no truck can reach the unit. */
function cutOffBadge(ctx: Ctx2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.95, y + r * 0.7);
  ctx.lineTo(x - r * 0.95, y + r * 0.7);
  ctx.closePath();
  ctx.fillStyle = MAP.pipWarn;
  ctx.fill();
  ctx.lineWidth = Math.max(0.7, r * 0.2);
  ctx.strokeStyle = 'rgba(10, 12, 8, 0.9)';
  ctx.stroke();
  ctx.fillStyle = '#1d0904';
  ctx.fillRect(x - r * 0.1, y - r * 0.45, r * 0.2, r * 0.6);
  ctx.fillRect(x - r * 0.1, y + r * 0.25, r * 0.2, r * 0.2);
}

/** Quadcopter symbol (FPV spot). */
function quadSymbol(ctx: Ctx2D, p: Point, s: number): void {
  ctx.strokeStyle = MAP.symbol;
  ctx.lineWidth = Math.max(1.2, s * 0.16);
  ctx.beginPath();
  ctx.moveTo(p.x - s * 0.7, p.y - s * 0.7);
  ctx.lineTo(p.x + s * 0.7, p.y + s * 0.7);
  ctx.moveTo(p.x + s * 0.7, p.y - s * 0.7);
  ctx.lineTo(p.x - s * 0.7, p.y + s * 0.7);
  ctx.stroke();
  ctx.lineWidth = Math.max(1, s * 0.13);
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    ctx.beginPath();
    ctx.arc(p.x + dx * s * 0.7, p.y + dy * s * 0.7, s * 0.34, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = MAP.symbol;
  ctx.fillRect(p.x - s * 0.18, p.y - s * 0.18, s * 0.36, s * 0.36);
}

/** Fixed-wing UAV silhouette pointing along `angle` (radians, 0 = up). */
export function uavShape(
  ctx: Ctx2D,
  x: number,
  y: number,
  angle: number,
  s: number,
  fill: string,
  outline = 'rgba(10, 20, 40, 0.8)',
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.12, -s * 0.55);
  ctx.lineTo(s * 1.0, -s * 0.15);
  ctx.lineTo(s * 1.0, s * 0.05);
  ctx.lineTo(s * 0.12, -s * 0.05);
  ctx.lineTo(s * 0.1, s * 0.6);
  ctx.lineTo(s * 0.42, s * 0.82);
  ctx.lineTo(s * 0.42, s * 0.95);
  ctx.lineTo(0, s * 0.85);
  ctx.lineTo(-s * 0.42, s * 0.95);
  ctx.lineTo(-s * 0.42, s * 0.82);
  ctx.lineTo(-s * 0.1, s * 0.6);
  ctx.lineTo(-s * 0.12, -s * 0.05);
  ctx.lineTo(-s * 1.0, s * 0.05);
  ctx.lineTo(-s * 1.0, -s * 0.15);
  ctx.lineTo(-s * 0.12, -s * 0.55);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(0.6, s * 0.08);
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.restore();
}

/** Bunker symbol (outpost). */
function bunkerSymbol(ctx: Ctx2D, p: Point, s: number): void {
  ctx.strokeStyle = MAP.symbol;
  ctx.fillStyle = MAP.symbol;
  ctx.lineWidth = Math.max(1.2, s * 0.16);
  ctx.beginPath();
  ctx.arc(p.x, p.y + s * 0.45, s * 0.85, Math.PI, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - s, p.y + s * 0.45);
  ctx.lineTo(p.x + s, p.y + s * 0.45);
  ctx.stroke();
  ctx.fillRect(p.x - s * 0.45, p.y + s * 0.02, s * 0.9, s * 0.16);
}

const fpvPainter: UnitPainter = (ctx, unit, p, pc) => {
  if (unit.kind !== 'fpv') return;
  const half = pc.size * 0.72;
  body(ctx, p, half, MAP.friendly);
  const spent = pc.phase === 'wave' && unit.launches >= pc.fpvLaunches;
  ctx.globalAlpha = spent ? 0.5 : 1;
  quadSymbol(ctx, p, pc.size * 0.42);
  ctx.globalAlpha = 1;
  pips(
    ctx,
    p.x,
    p.y + half + pc.size * 0.2,
    unit.stock,
    pc.fpvMax,
    unit.reachable ? MAP.pipGood : MAP.pipWarn,
    pc.size * 0.1,
  );
  if (!unit.reachable) cutOffBadge(ctx, p.x - half * 0.95, p.y - half * 0.95, pc.size * 0.24);
  if (unit.priority) star(ctx, p.x + half * 0.95, p.y - half * 0.95, pc.size * 0.22, MAP.priority);
};

const reconPainter: UnitPainter = (ctx, unit, p, pc) => {
  if (unit.kind !== 'recon') return;
  const half = pc.size * 0.72;
  body(ctx, p, half, MAP.friendly);
  const uav = unit.uav;
  const away = uav.status === 'flying' || uav.status === 'lost';
  uavShape(
    ctx,
    p.x,
    p.y,
    0,
    pc.size * 0.46,
    away ? 'rgba(238, 244, 255, 0.3)' : MAP.symbol,
    away ? 'rgba(238, 244, 255, 0.5)' : 'rgba(10, 20, 40, 0.8)',
  );
  if (uav.status === 'lost') {
    ctx.strokeStyle = MAP.revealed;
    ctx.lineWidth = Math.max(1.5, pc.size * 0.12);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - half * 0.6, p.y - half * 0.6);
    ctx.lineTo(p.x + half * 0.6, p.y + half * 0.6);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  if (uav.status === 'recharging') {
    // Battery glyph under the marker, one segment per turn left (up to 3).
    const w = pc.size * 0.62;
    const h = pc.size * 0.26;
    const x = p.x - w / 2;
    const y = p.y + half + pc.size * 0.08;
    ctx.fillStyle = 'rgba(10, 12, 8, 0.8)';
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillRect(x + w, y + h * 0.3, pc.size * 0.06, h * 0.4);
    const segs = 3;
    const filled = Math.max(0, segs - Math.min(segs, uav.turnsLeft));
    for (let i = 0; i < segs; i++) {
      ctx.fillStyle = i < filled ? MAP.pipGood : 'rgba(255, 255, 255, 0.18)';
      ctx.fillRect(x + 1 + (i * (w - 2)) / segs, y + 1, (w - 2) / segs - 1, h - 2);
    }
  }
  if (uav.status === 'lost' && uav.ordered && !unit.reachable) {
    cutOffBadge(ctx, p.x - half * 0.95, p.y - half * 0.95, pc.size * 0.24);
  }
  if (unit.priority) star(ctx, p.x + half * 0.95, p.y - half * 0.95, pc.size * 0.22, MAP.priority);
};

const outpostPainter: UnitPainter = (ctx, unit, p, pc) => {
  if (unit.kind !== 'outpost') return;
  const half = pc.size * 0.72;
  ctx.globalAlpha = unit.revealed ? 1 : 0.78;
  body(ctx, p, half, MAP.outpost, unit.holdFire);
  bunkerSymbol(ctx, p, pc.size * 0.42);
  ctx.globalAlpha = 1;
  pips(ctx, p.x, p.y + half + pc.size * 0.2, unit.hp, pc.outpostMaxHp, MAP.pipGood, pc.size * 0.1);
  const r = pc.size * 0.15;
  if (unit.revealed) cornerDot(ctx, p.x - half * 0.95, p.y - half * 0.95, r, MAP.revealed);
  if (unit.holdFire) cornerDot(ctx, p.x + half * 0.95, p.y - half * 0.95, r, MAP.hold);
};

/** Fallback for unit kinds without a bespoke painter: square and first letter. */
const fallbackPainter: UnitPainter = (ctx, unit, p, pc) => {
  const half = pc.size * 0.72;
  body(ctx, p, half, MAP.friendly);
  letter(ctx, p, unit.kind.charAt(0).toUpperCase() || '?', pc.size * 0.8, MAP.symbol);
};

/** Bespoke painters by unit kind; kinds missing here use the fallback. */
export const UNIT_PAINTERS: Readonly<Partial<Record<string, UnitPainter>>> = {
  fpv: fpvPainter,
  recon: reconPainter,
  outpost: outpostPainter,
};

/** Draws a friendly unit. */
export function drawUnit(ctx: Ctx2D, unit: UnitView, p: Point, pc: UnitPaintContext): void {
  (UNIT_PAINTERS[unit.kind] ?? fallbackPainter)(ctx, unit, p, pc);
}

/** Centred bold letter. */
function letter(ctx: Ctx2D, p: Point, text: string, px: number, color: string): void {
  ctx.fillStyle = color;
  ctx.font = `700 ${Math.round(px)}px ${MAP_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, p.x, p.y + px * 0.06);
}

/** The warehouse: a large blue marker with a depot symbol, hit pips and idle trucks. */
export function drawWarehouse(
  ctx: Ctx2D,
  p: Point,
  size: number,
  hitsLeft: number,
  maxHits: number,
  idleTrucks: number,
): void {
  const half = size * 0.9;
  body(ctx, p, half, MAP.friendly);
  const s = half;
  ctx.fillStyle = MAP.symbol;
  ctx.beginPath();
  ctx.moveTo(p.x - s * 0.62, p.y - s * 0.05);
  ctx.lineTo(p.x, p.y - s * 0.55);
  ctx.lineTo(p.x + s * 0.62, p.y - s * 0.05);
  ctx.lineTo(p.x + s * 0.62, p.y + s * 0.5);
  ctx.lineTo(p.x - s * 0.62, p.y + s * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = MAP.friendly;
  ctx.fillRect(p.x - s * 0.24, p.y + s * 0.08, s * 0.48, s * 0.42);
  ctx.fillStyle = 'rgba(11, 24, 48, 0.55)';
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(p.x - s * 0.24, p.y + s * (0.14 + i * 0.12), s * 0.48, s * 0.03);
  }
  pips(ctx, p.x, p.y + half + size * 0.2, hitsLeft, maxHits, MAP.pipGood, size * 0.11);
  if (idleTrucks > 0) {
    const bx = p.x + half * 0.95;
    const by = p.y - half * 0.95;
    const w = size * 0.95;
    const h = size * 0.5;
    roundRectPath(ctx, bx - w / 2, by - h / 2, w, h, h / 2);
    ctx.fillStyle = 'rgba(16, 20, 12, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = MAP.truck;
    ctx.stroke();
    truckGlyph(ctx, bx - w * 0.2, by, size * 0.34, 0, MAP.truck, 0, 0, false);
    ctx.fillStyle = MAP.symbol;
    ctx.font = `700 ${Math.round(size * 0.42)}px ${MAP_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`×${idleTrucks}`, bx + w * 0.2, by + 1);
  }
}

/**
 * A top-down truck of length `len` pointing along `angle` (radians, 0 =
 * east): cab in front, bed with `capacity` crate slots, `cargo` of them full.
 */
export function truckGlyph(
  ctx: Ctx2D,
  x: number,
  y: number,
  len: number,
  angle: number,
  color: string,
  cargo: number,
  capacity: number,
  dashed: boolean,
): void {
  const w = len * 0.55;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  // Shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  roundRectPath(ctx, -len / 2 + len * 0.06, -w / 2 + len * 0.08, len, w, len * 0.1);
  ctx.fill();
  // Bed.
  roundRectPath(ctx, -len / 2, -w / 2, len * 0.66, w, len * 0.08);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, len * 0.07);
  ctx.strokeStyle = dashed ? 'rgba(235, 235, 225, 0.9)' : MAP.truckInk;
  if (dashed) ctx.setLineDash([len * 0.12, len * 0.08]);
  ctx.stroke();
  ctx.setLineDash([]);
  // Cab.
  roundRectPath(ctx, len * 0.2, -w / 2 + w * 0.06, len * 0.3, w * 0.88, len * 0.1);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = MAP.truckInk;
  ctx.stroke();
  ctx.fillStyle = 'rgba(11, 24, 48, 0.75)';
  ctx.fillRect(len * 0.38, -w * 0.32, len * 0.08, w * 0.64);
  // Crates.
  if (capacity > 0) {
    const slot = (len * 0.56) / capacity;
    const cs = Math.min(slot * 0.78, w * 0.66);
    for (let i = 0; i < capacity; i++) {
      const cx = -len / 2 + len * 0.05 + slot * i + (slot - cs) / 2;
      ctx.fillStyle = i < cargo ? MAP.crate : 'rgba(11, 24, 48, 0.35)';
      ctx.fillRect(cx, -cs / 2, cs, cs);
      if (i < cargo) {
        ctx.strokeStyle = 'rgba(60, 35, 5, 0.8)';
        ctx.lineWidth = Math.max(0.6, cs * 0.12);
        ctx.strokeRect(cx, -cs / 2, cs, cs);
      }
    }
  }
  ctx.restore();
}

/** A truck on the map; returning trucks are grey with a dashed outline. */
export function drawTruck(
  ctx: Ctx2D,
  truck: TruckView,
  p: Point,
  size: number,
  angle: number,
  capacity: number,
): void {
  const returning = truck.status === 'returning';
  truckGlyph(
    ctx,
    p.x,
    p.y,
    size * 0.95,
    angle,
    returning ? MAP.truckReturn : MAP.truck,
    truck.cargo,
    capacity,
    returning,
  );
}

/** Options of {@link drawEnemy}. */
export interface EnemyPaint {
  readonly size: number;
  readonly letter: string;
  readonly selected: boolean;
  /** An FPV spot can strike it now: gold target brackets. */
  readonly strikable: boolean;
  /** It flies (scout drone): drawn lifted above a ground shadow, with a drone silhouette. */
  readonly airborne?: boolean;
  /** It lays mines (sapper): a small mine badge at its upper right. */
  readonly minelayer?: boolean;
}

/** How far above its ground point an airborne enemy is drawn, in hex radii. */
export const AIR_LIFT = 0.5;

/** Gold corner brackets around a target that an FPV spot can strike now. */
function targetBrackets(ctx: Ctx2D, p: Point, r: number, size: number): void {
  const t = r * 0.31;
  ctx.strokeStyle = MAP.select;
  ctx.lineWidth = Math.max(1.2, size * 0.07);
  ctx.beginPath();
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    ctx.moveTo(p.x + sx * r, p.y + sy * (r - t));
    ctx.lineTo(p.x + sx * r, p.y + sy * r);
    ctx.lineTo(p.x + sx * (r - t), p.y + sy * r);
  }
  ctx.stroke();
}

/** Small quadcopter silhouette (scout drone) of half-width `a`. */
function droneSilhouette(ctx: Ctx2D, p: Point, a: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1, a * 0.22);
  ctx.beginPath();
  ctx.moveTo(p.x - a, p.y - a);
  ctx.lineTo(p.x + a, p.y + a);
  ctx.moveTo(p.x + a, p.y - a);
  ctx.lineTo(p.x - a, p.y + a);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.8, a * 0.16);
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    ctx.beginPath();
    ctx.arc(p.x + dx * a, p.y + dy * a, a * 0.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(p.x, p.y, a * 0.32, 0, Math.PI * 2);
  ctx.fill();
}

/** A mine glyph: a dark disc with short spikes and an orange rim, radius `r`. */
export function mineGlyph(ctx: Ctx2D, p: Point, r: number): void {
  ctx.strokeStyle = MAP.mine;
  ctx.lineWidth = Math.max(1, r * 0.3);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.moveTo(p.x + Math.cos(a) * r * 0.8, p.y + Math.sin(a) * r * 0.8);
    ctx.lineTo(p.x + Math.cos(a) * r * 1.45, p.y + Math.sin(a) * r * 1.45);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = MAP.mine;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.28);
  ctx.strokeStyle = MAP.mineRim;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(p.x - r * 0.3, p.y - r * 0.3, r * 0.28, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fill();
}

/**
 * A detected enemy: red diamond with its letter, HP pips, selection and
 * target cues. `p` is its ground point; airborne enemies are drawn
 * {@link AIR_LIFT} hex radii above it, over a shadow on `p`.
 */
export function drawEnemy(ctx: Ctx2D, enemy: EnemyView, ground: Point, o: EnemyPaint): void {
  const air = o.airborne === true;
  const s = o.size * (air ? 0.55 : 0.62);
  const p = air ? { x: ground.x, y: ground.y - o.size * AIR_LIFT } : ground;
  if (air) {
    ctx.beginPath();
    ctx.ellipse(ground.x, ground.y + o.size * 0.08, s * 0.9, s * 0.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = MAP.airShadow;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ground.x, ground.y + o.size * 0.08);
    ctx.lineTo(p.x, p.y + s);
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    diamondPath(ctx, p.x + s * 0.08, p.y + s * 0.14, s);
    ctx.fill();
  }
  diamondPath(ctx, p.x, p.y, s);
  ctx.fillStyle = MAP.hostile;
  ctx.fill();
  const g = ctx.createLinearGradient(p.x, p.y - s, p.x, p.y + s);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  g.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.12);
  ctx.strokeStyle = MAP.hostileInk;
  ctx.stroke();
  if (air) {
    droneSilhouette(ctx, p, s * 0.36, '#ffffff');
  } else {
    letter(ctx, p, o.letter, o.size * 0.62, '#ffffff');
  }
  if (o.minelayer === true) {
    mineGlyph(ctx, { x: p.x + s * 0.78, y: p.y - s * 0.62 }, o.size * 0.13);
  }
  if (enemy.maxHp > 1) {
    pips(ctx, p.x, p.y + s + o.size * 0.16, enemy.hp, enemy.maxHp, MAP.pipEnemy, o.size * 0.09);
  }
  if (o.strikable) {
    targetBrackets(ctx, p, s * 1.35, o.size);
  }
  if (o.selected) {
    diamondPath(ctx, p.x, p.y, s * 1.3);
    ctx.strokeStyle = MAP.select;
    ctx.lineWidth = Math.max(2, o.size * 0.12);
    ctx.stroke();
  }
}

/** Options of {@link drawMine}. */
export interface MinePaint {
  readonly size: number;
  readonly selected: boolean;
  /** An FPV spot can strike it now: gold target brackets. */
  readonly strikable: boolean;
  /** Clearing odds to print beside it (during a wave), or `null`. */
  readonly odds: string | null;
}

/**
 * Where a mine sits inside its hex: below the centre, so an enemy standing on
 * the hex does not hide it.
 */
export function minePoint(c: Point, size: number): Point {
  return { x: c.x, y: c.y + size * 0.42 };
}

/** A revealed mine on hex centre `c`, with its clearing odds and target cues. */
export function drawMine(ctx: Ctx2D, c: Point, o: MinePaint): void {
  const p = minePoint(c, o.size);
  const r = o.size * 0.2;
  mineGlyph(ctx, p, r);
  if (o.odds !== null) {
    ctx.font = `700 ${Math.round(o.size * 0.38)}px ${MAP_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = MAP.textShadow;
    // Right of the brackets and the selection ring, so neither cuts it.
    const x = p.x + r * 2.6;
    ctx.strokeText(o.odds, x, p.y);
    ctx.fillStyle = o.strikable ? MAP.select : 'rgba(236, 235, 224, 0.8)';
    ctx.fillText(o.odds, x, p.y);
  }
  if (o.strikable) targetBrackets(ctx, p, r * 2.1, o.size);
  if (o.selected) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 2.3, 0, Math.PI * 2);
    ctx.strokeStyle = MAP.select;
    ctx.lineWidth = Math.max(2, o.size * 0.1);
    ctx.stroke();
  }
}

/** A last-seen marker: dashed diamond with "?" and the kind's letter, fading with age. */
export function drawLastSeen(
  ctx: Ctx2D,
  marker: LastSeenMarker,
  p: Point,
  size: number,
  kindLetter: string,
): void {
  const s = size * 0.5;
  ctx.globalAlpha = Math.max(0.3, 0.85 - 0.25 * (marker.age - 1));
  diamondPath(ctx, p.x, p.y, s);
  ctx.fillStyle = 'rgba(40, 10, 5, 0.35)';
  ctx.fill();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = MAP.revealed;
  ctx.lineWidth = Math.max(1.2, size * 0.07);
  ctx.stroke();
  ctx.setLineDash([]);
  letter(ctx, p, '?', size * 0.58, MAP.hostileLight);
  ctx.font = `700 ${Math.round(size * 0.34)}px ${MAP_FONT}`;
  ctx.fillStyle = MAP.hostileLight;
  ctx.fillText(kindLetter, p.x + s * 0.95, p.y + s * 0.8);
  ctx.globalAlpha = 1;
}
