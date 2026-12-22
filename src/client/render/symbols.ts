/**
 * Map tokens (docs/UI.md section 4), drawn procedurally on the canvas.
 *
 * - Player game units: rounded-square tiles in Cartography Blue with one
 *   glyph per kind (FPV spot, recon wing, outpost, warehouse, truck), a
 *   number badge (`FPV 4` shows a 4) and stock pips below. Pips are filled
 *   green when a truck can reach the unit and hollow orange with a slash
 *   when not, so shape and colour both differ. A brass star marks truck
 *   priority.
 * - A planned order (a unit still in reserve, during planning) is a
 *   translucent tile with a dashed white rim; a unit that is not ready
 *   (packing, travelling, digging in) is a desaturated tile with an
 *   hourglass badge.
 * - Enemy units: diamonds with a letter, muted brick by default, crimson for
 *   the chosen target, dimmed while the player chooses a target. Airborne
 *   enemy units float above a ground shadow; minelayers carry a mine badge.
 *   Last-seen markers are dashed diamonds with `A?`.
 * - Revealed mines: dark discs with a light brick rim.
 * - Trucks: small tiles with a truck glyph, crates above and a number.
 *
 * Tokens are drawn in the units of the design mockups (a 30 px tile at hex
 * radius 26) and scaled with the zoom by {@link tokenScale}; below
 * {@link COMPACT_SIZE} badges and pips are left out so a zoomed-out large
 * map stays legible. Glyphs are SVG path data turned into `Path2D`s.
 *
 * Unit and enemy kinds the client does not know yet are drawn with a
 * fallback letter, so new engine content renders before it gets a glyph.
 *
 * @module
 */
import type { EnemyView, LastSeenMarker, TruckView, UnitView, Wreck } from '../../core/index.ts';
import { rechargeProgress } from '../text.ts';
import { MAP } from '../theme.ts';
import { diamondPath, roundRectPath, type Ctx2D } from './draw.ts';
import type { Point } from './layout.ts';

/** Font stack for map letters and floating texts. */
export const MAP_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

/** Hex radius below which tokens drop their badges and pips. */
export const COMPACT_SIZE = 15;

/** Scale of the tokens at a hex radius (1 at radius 26, the mockups' size). */
export function tokenScale(size: number): number {
  return Math.min(Math.max(size, 8), 40) / 26;
}

/** Half the height of a unit tile in CSS px at a hex radius (chips sit outside it). */
export function tokenHalf(size: number): number {
  return 15 * tokenScale(size);
}

// ---------------------------------------------------------------------------
// Glyphs (SVG path data in the mockup's units, centred on 0,0)
// ---------------------------------------------------------------------------

const PLANE =
  'M0,-8.5L1.2,-4.2L8.5,-1L8.5,0.8L1.2,-0.4L1,4.8L3.8,6.8L3.8,8L0,7.2L-3.8,8L-3.8,6.8L-1,4.8L-1.2,-0.4L-8.5,0.8L-8.5,-1L-1.2,-4.2Z';
const D = {
  plane: PLANE,
  play: 'M-2.4,-3.6L3.8,0L-2.4,3.6Z',
  loop: 'M3.6,1.4A3.9,3.9 0 1 1 2.6,-2.9M3,-5.2V-2.6H0.4',
  hand: 'M-1.8,4.6L-4.4,1.2L-3.5,0.4L-2.3,1.4V-3.2H-1.1V-0.8H-0.8V-4.4H0.4V-0.8H0.7V-4H1.9V-0.6H2.2V-2.8H3.4V2.2L2.2,4.6Z',
  fpvArms: 'M-5.5,-5.5L5.5,5.5M5.5,-5.5L-5.5,5.5',
  outpostDome: 'M-7.5,4A7.5,7.5 0 0 1 7.5,4M-9,4.2H9',
  outpostSlit: 'M-3,0H3',
  outpostGun: 'M3.5,-2.6L9.5,-7',
  house: 'M-8,-0.5L0,-7.5L8,-0.5V7.5H-8Z M-2.5,7.5V2.5H2.5V7.5',
  truck: 'M-8,-4H2V3.5H-8ZM2,-1.5H5.5L8,1.5V3.5H2Z',
  hourglass:
    'M6.5 3.5h11M6.5 20.5h11M8 3.5c0 4.5 8 4.5 8 8.5s-8 4-8 8.5M16 3.5c0 4.5-8 4.5-8 8.5s8 4 8 8.5',
  slash: 'M-8,8L8,-8',
} as const;

const paths = new Map<string, Path2D>();

/** A cached `Path2D` of SVG path data. */
function p2d(d: string): Path2D {
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}

/**
 * Draws a glyph in local units (the context is already at the tile centre
 * and scale): `fpv`, `recon`, `reconLost`, `outpost`,
 * `outpostFiring` (with a barrel), `house` or `truck`;
 * any other kind is drawn as its first letter.
 */
function glyph(ctx: Ctx2D, kind: string, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = MAP.glyph;
  ctx.fillStyle = MAP.glyph;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.scale(0.95, 0.95);
  switch (kind) {
    case 'fpv':
      ctx.lineWidth = 2;
      ctx.stroke(p2d(D.fpvArms));
      ctx.lineWidth = 1.6;
      for (const [x, y] of [
        [-5.6, -5.6],
        [5.6, -5.6],
        [5.6, 5.6],
        [-5.6, 5.6],
      ] as const) {
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillRect(-2, -2, 4, 4);
      break;
    case 'recon':
      ctx.fill(p2d(D.plane));
      break;
    case 'reconLost':
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill(p2d(D.plane));
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = MAP.edge;
      ctx.stroke(p2d(D.slash));
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = MAP.threat;
      ctx.stroke(p2d(D.slash));
      break;
    case 'outpost':
    case 'outpostFiring':
      if (kind === 'outpostFiring') {
        ctx.lineWidth = 2.4;
        ctx.stroke(p2d(D.outpostGun));
      }
      ctx.lineWidth = 2;
      ctx.stroke(p2d(D.outpostDome));
      ctx.lineWidth = 1.8;
      ctx.stroke(p2d(D.outpostSlit));
      break;
    case 'house':
      ctx.lineWidth = 2;
      ctx.stroke(p2d(D.house));
      break;
    case 'truck':
      ctx.lineWidth = 1.7;
      ctx.stroke(p2d(D.truck));
      for (const x of [-4.5, 4.6]) {
        ctx.beginPath();
        ctx.arc(x, 5, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    default:
      ctx.font = `700 17px ${MAP_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(kind.charAt(0).toUpperCase() || '?', 0, 1);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

/** A small number badge (local units) centred on (x, y). */
function numBadge(ctx: Ctx2D, x: number, y: number, n: number, ghost = false): void {
  roundRectPath(ctx, x - 6, y - 6, 12, 12, 3.5);
  ctx.fillStyle = ghost ? 'rgba(20, 26, 21, 0.8)' : MAP.badge;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = ghost ? 'rgba(244, 241, 232, 0.6)' : 'rgba(244, 241, 232, 0.7)';
  ctx.stroke();
  ctx.fillStyle = MAP.ink;
  ctx.font = `700 9.5px ${MAP_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y + 0.6);
}

/** Five-pointed brass star (truck priority), local units. */
function star(ctx: Ctx2D, x: number, y: number, r: number): void {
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
  ctx.fillStyle = MAP.brass;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = MAP.brassInk;
  ctx.stroke();
}

/** How a pip row reads: reachable stock, unreachable stock, or hit points. */
export type PipKind = 'ok' | 'cut' | 'hp';

/** A row of pips on a dark plate, centred on (x, y), local units. */
export function pipRow(
  ctx: Ctx2D,
  x: number,
  y: number,
  have: number,
  max: number,
  kind: PipKind,
): void {
  if (max <= 0) return;
  const gap = 2;
  const s = kind === 'hp' ? 6 : 5.6;
  const w = max * s + (max - 1) * gap;
  roundRectPath(ctx, x - w / 2 - 3, y - s / 2 - 2.5, w + 6, s + 5, 3.5);
  ctx.fillStyle = 'rgba(12, 16, 13, 0.84)';
  ctx.fill();
  for (let i = 0; i < max; i++) {
    const cx = x - w / 2 + s / 2 + i * (s + gap);
    const full = i < have;
    ctx.beginPath();
    if (kind === 'ok') {
      if (full) {
        ctx.arc(cx, y, s / 2, 0, Math.PI * 2);
        ctx.fillStyle = MAP.green;
        ctx.fill();
      } else {
        ctx.arc(cx, y, s / 2 - 0.6, 0, Math.PI * 2);
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = 'rgba(92, 184, 116, 0.6)';
        ctx.stroke();
      }
    } else if (kind === 'cut') {
      const rr = s / 2 - 0.5;
      ctx.arc(cx, y, full ? rr : rr - 0.2, 0, Math.PI * 2);
      ctx.lineWidth = full ? 1.4 : 1;
      ctx.strokeStyle = full ? MAP.orange : 'rgba(226, 121, 59, 0.45)';
      ctx.stroke();
      if (full) {
        const d = rr * 0.72;
        ctx.beginPath();
        ctx.moveTo(cx - d, y + d);
        ctx.lineTo(cx + d, y - d);
        ctx.lineWidth = 1.3;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.lineCap = 'butt';
      }
    } else {
      roundRectPath(ctx, cx - s / 2, y - 1.6, s, 3.2, 1);
      ctx.fillStyle = full ? MAP.ink : 'rgba(244, 241, 232, 0.3)';
      ctx.fill();
    }
  }
}

/** The hourglass badge of a unit that is not ready, local units. */
function hourglassBadge(ctx: Ctx2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fillStyle = MAP.badge;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(244, 241, 232, 0.75)';
  ctx.stroke();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(0.42, 0.42);
  ctx.translate(-12, -12);
  ctx.strokeStyle = MAP.ink;
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(p2d(D.hourglass));
  ctx.restore();
}

/** How a tile looks. */
export type TileLook = 'ready' | 'ghost' | 'notReady';

/** Options of {@link drawTile}. */
export interface TileOptions {
  readonly glyph: string;
  readonly look?: TileLook;
  /** Number badge (per-kind number), or `null`. */
  readonly num?: number | null;
  readonly priority?: boolean;
  /** Opacity of the glyph (e.g. a spot that has launched this turn). */
  readonly glyphAlpha?: number;
  /** A hidden outpost on Hold fire: a dark tile with a dashed light rim. */
  readonly hidden?: boolean;
  /** Edge length in local units (default 30). */
  readonly edge?: number;
  /** Leave out badges (zoomed far out). */
  readonly compact?: boolean;
  /** Grey tile without the hourglass (a recon wing whose UAV is recharging). */
  readonly desaturate?: boolean;
}

/** A rounded-square tile centred on `p` at token scale `k`. */
export function drawTile(ctx: Ctx2D, p: Point, k: number, o: TileOptions): void {
  const look = o.look ?? 'ready';
  const e = o.edge ?? 30;
  const h = e / 2;
  const r = 7 * (e / 30);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  if (look === 'ghost') {
    roundRectPath(ctx, -h, -h, e, e, r);
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = MAP.tile;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = MAP.ink;
    ctx.stroke();
    ctx.setLineDash([]);
    glyph(ctx, o.glyph, 0.8);
    if (!o.compact && typeof o.num === 'number') numBadge(ctx, h - 1, h - 1, o.num, true);
    ctx.restore();
    return;
  }
  roundRectPath(ctx, -h + 0.5, -h + 1.5, e, e, r);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fill();
  roundRectPath(ctx, -h, -h, e, e, r);
  const grey = look === 'notReady' || o.desaturate === true;
  const hidden = !grey && o.hidden === true;
  ctx.fillStyle = grey ? MAP.tileIdle : hidden ? MAP.tileHidden : MAP.tile;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = MAP.edge;
  ctx.stroke();
  if (hidden) {
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = MAP.hiddenRim;
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (!grey) {
    roundRectPath(ctx, -h + 2, -h + 2, e - 4, e * 0.42, 5.5 * (e / 30));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
  }
  glyph(ctx, o.glyph, (grey ? 0.6 : 1) * (o.glyphAlpha ?? 1));
  if (!o.compact) {
    if (look === 'notReady') hourglassBadge(ctx, h - 1, -h + 1);
    else if (o.priority === true) star(ctx, h - 1, -h + 1, 6);
    if (typeof o.num === 'number') numBadge(ctx, h - 1, h - 1, o.num);
  }
  ctx.restore();
}

/** Pips under a tile centred on `p` (local offset 21.5), at token scale `k`. */
function pipsBelow(
  ctx: Ctx2D,
  p: Point,
  k: number,
  have: number,
  max: number,
  kind: PipKind,
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  pipRow(ctx, 0, kind === 'hp' ? 21 : 21.5, have, max, kind);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Player game units
// ---------------------------------------------------------------------------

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
  /** Recharge turns of a landed UAV (rules; the progress arc's whole). */
  readonly rechargeTurns?: number;
  /** The per-kind number of the unit (`FPV 4` -> 4), or `null`. */
  readonly num: number | null;
}

/** How a unit's tile looks: a planned order, not ready, or ready. */
export function unitLook(unit: Pick<UnitView, 'deploy'>): TileLook {
  if (unit.deploy === 'reserve') return 'ghost';
  return unit.deploy === 'ready' ? 'ready' : 'notReady';
}

/** An outpost the enemy does not know and that holds fire (DESIGN.md 6.10). */
export function isHiddenOutpost(unit: UnitView): boolean {
  return unit.kind === 'outpost' && unit.holdFire && !unit.revealed;
}

/** The glyph of a unit. */
function unitGlyph(unit: UnitView): string {
  if (unit.kind === 'outpost' && !isHiddenOutpost(unit) && unit.deploy === 'ready') {
    return 'outpostFiring';
  }
  if (unit.kind === 'recon' && unit.uav.status === 'lost') return 'reconLost';
  return unit.kind;
}

/** Draws a player game unit centred on `p`. */
export function drawUnit(ctx: Ctx2D, unit: UnitView, p: Point, pc: UnitPaintContext): void {
  const k = tokenScale(pc.size);
  const compact = pc.size < COMPACT_SIZE;
  const look = unitLook(unit);
  let glyphAlpha = 1;
  if (unit.kind === 'fpv' && pc.phase === 'wave' && unit.launches >= pc.fpvLaunches) {
    glyphAlpha = 0.5;
  }
  if (unit.kind === 'recon' && unit.uav.status === 'flying') glyphAlpha = 0.35;
  const recharging = unit.kind === 'recon' && unit.uav.status === 'recharging';
  drawTile(ctx, p, k, {
    desaturate: recharging && look === 'ready',
    glyph: unitGlyph(unit),
    look,
    num: pc.num,
    priority: unit.kind !== 'outpost' && unit.priority,
    glyphAlpha,
    hidden: isHiddenOutpost(unit),
    compact,
  });
  if (compact || look === 'ghost') return;
  const alpha = look === 'notReady' ? 0.5 : 1;
  if (unit.kind === 'fpv') {
    pipsBelow(ctx, p, k, unit.stock, pc.fpvMax, unit.reachable ? 'ok' : 'cut', alpha);
  } else if (unit.kind === 'outpost') {
    pipsBelow(ctx, p, k, unit.hp, pc.outpostMaxHp, 'hp', alpha);
    if (unit.revealed) {
      // A light brick dot at the upper left: the enemy knows where it is.
      ctx.beginPath();
      ctx.arc(p.x - 14 * k, p.y - 14 * k, 4 * k, 0, Math.PI * 2);
      ctx.fillStyle = MAP.threat;
      ctx.fill();
      ctx.lineWidth = Math.max(0.8, k);
      ctx.strokeStyle = MAP.edge;
      ctx.stroke();
    }
    return;
  }
  if (unit.kind !== 'recon') return;
  launchBadge(ctx, p, k, unit, alpha);
  if (unit.uav.status === 'recharging') {
    const r = rechargeProgress(unit.uav.turnsLeft, pc.rechargeTurns ?? 3);
    rechargeArc(ctx, p, k, r.step / r.total);
    turnsPip(ctx, p, k, `${unit.uav.turnsLeft}t`);
  } else if (unit.uav.status === 'flying' && pc.phase === 'wave' && unit.uav.turnsLeft === 1) {
    batteryLow(ctx, p, k);
  }
}

/**
 * How the wing's mission launches, at the tile's lower left: a loop for Auto,
 * a hand for By hand, and a brass play sign while a ready UAV waits for the
 * player (DESIGN.md 6.15). Nothing without a mission.
 */
function launchBadge(
  ctx: Ctx2D,
  p: Point,
  k: number,
  wing: Extract<UnitView, { kind: 'recon' }>,
  alpha: number,
): void {
  if (wing.mission.length === 0) return;
  const waits = wing.plan.kind === 'await';
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(p.x - 14 * k, p.y + 14 * k);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
  ctx.fillStyle = waits ? MAP.brass : MAP.badge;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = waits ? MAP.brassInk : MAP.uavRing;
  ctx.stroke();
  if (waits) {
    ctx.fillStyle = MAP.brassInk;
    ctx.fill(p2d(D.play));
  } else if (wing.autoLaunch) {
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = MAP.ink;
    ctx.stroke(p2d(D.loop));
  } else {
    ctx.fillStyle = MAP.ink;
    ctx.fill(p2d(D.hand));
  }
  ctx.restore();
}

/** A circular progress arc around a tile (Field Green over a faint track). */
function rechargeArc(ctx: Ctx2D, p: Point, k: number, fraction: number): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  const r = 22;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = MAP.halo;
  ctx.stroke();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = 'rgba(244, 241, 232, 0.25)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, fraction));
  ctx.strokeStyle = MAP.green;
  ctx.stroke();
  ctx.restore();
}

/** A small dark pip with text at a tile's upper left (`2t`: turns left). */
function turnsPip(ctx: Ctx2D, p: Point, k: number, text: string): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  roundRectPath(ctx, -24, -24, 18, 13, 6.5);
  ctx.fillStyle = MAP.badge;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = MAP.green;
  ctx.stroke();
  ctx.fillStyle = MAP.ink;
  ctx.font = `700 9.5px ${MAP_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, -15, -17.2);
  ctx.restore();
}

/** A battery with one low bar (Alert Orange) at a tile's upper left: the UAV's last turn. */
function batteryLow(ctx: Ctx2D, p: Point, k: number): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  roundRectPath(ctx, -25, -23, 19, 11, 2.5);
  ctx.fillStyle = MAP.badge;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = MAP.orange;
  ctx.stroke();
  ctx.fillStyle = MAP.orange;
  ctx.fillRect(-6, -19.5, 2, 4);
  ctx.fillRect(-23, -21, 4, 7);
  ctx.restore();
}

/** The warehouse: a larger tile with the house glyph and its integrity. */
export function drawWarehouse(
  ctx: Ctx2D,
  p: Point,
  size: number,
  hitsLeft: number,
  maxHits: number,
  idleTrucks: number,
): void {
  const k = tokenScale(size);
  const compact = size < COMPACT_SIZE;
  drawTile(ctx, p, k, { glyph: 'house', edge: 34, compact });
  if (compact) return;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  pipRow(ctx, 0, 23.5, hitsLeft, maxHits, 'hp');
  if (idleTrucks > 0) {
    // Idle trucks parked here: a small truck badge with the count.
    roundRectPath(ctx, 8, -26, 26, 14, 7);
    ctx.fillStyle = MAP.badge;
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = 'rgba(244, 241, 232, 0.7)';
    ctx.stroke();
    ctx.save();
    ctx.translate(15, -19);
    ctx.scale(0.55, 0.55);
    glyph(ctx, 'truck');
    ctx.restore();
    ctx.fillStyle = MAP.ink;
    ctx.font = `700 10px ${MAP_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idleTrucks), 27, -18.4);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Trucks and UAVs
// ---------------------------------------------------------------------------

/** A truck on the map: a small tile with crates above; returning trucks are grey. */
export function drawTruck(
  ctx: Ctx2D,
  truck: TruckView,
  p: Point,
  size: number,
  num: number | null,
  selected: boolean,
): void {
  const k = tokenScale(size);
  const compact = size < COMPACT_SIZE;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  if (selected) {
    roundRectPath(ctx, -19, -15, 38, 30, 9);
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = 'rgba(12, 16, 13, 0.6)';
    ctx.stroke();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = MAP.ink;
    ctx.stroke();
  }
  roundRectPath(ctx, -14.5, -9.5, 30, 20, 6);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fill();
  roundRectPath(ctx, -15, -11, 30, 20, 6);
  ctx.fillStyle = truck.status === 'returning' ? MAP.tileIdle : MAP.tile;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = MAP.edge;
  ctx.stroke();
  ctx.save();
  ctx.translate(0, -1.5);
  glyph(ctx, 'truck');
  ctx.restore();
  if (!compact) {
    for (let i = 0; i < truck.cargo; i++) {
      roundRectPath(ctx, -13 + i * 8, -18.5, 6.5, 6.5, 1);
      ctx.fillStyle = MAP.brass;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = MAP.brassInk;
      ctx.stroke();
    }
    if (num !== null) numBadge(ctx, 15, 9, num);
  }
  ctx.restore();
}

/** A UAV silhouette pointing along `angle` (radians, 0 = up), `s` px across. */
export function uavShape(
  ctx: Ctx2D,
  x: number,
  y: number,
  angle: number,
  s: number,
  fill: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(s / 17, s / 17);
  ctx.fillStyle = fill;
  ctx.fill(p2d(D.plane));
  ctx.lineWidth = 1;
  ctx.strokeStyle = MAP.edge;
  ctx.stroke(p2d(D.plane));
  ctx.restore();
}

/** A flying FPV drone: the glyph of an FPV spot with a dark rim. */
export function drawDrone(ctx: Ctx2D, x: number, y: number, angle: number, k: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.arc(0, 0, 11.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(12, 16, 13, 0.6)';
  ctx.fill();
  glyph(ctx, 'fpv');
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Enemy units and mines
// ---------------------------------------------------------------------------

/** How an enemy diamond reads: default, the chosen target, or dimmed while choosing. */
export type EnemyLook = 'muted' | 'target' | 'dim';

/** Options of {@link drawEnemy}. */
export interface EnemyPaint {
  readonly size: number;
  readonly letter: string;
  readonly look: EnemyLook;
  /** It flies (scout drone): drawn lifted above a ground shadow. */
  readonly airborne?: boolean;
  /** It lays mines (sapper): a small mine badge at its upper right. */
  readonly minelayer?: boolean;
}

/** How far above its ground point an airborne enemy unit is drawn, in hex radii. */
export const AIR_LIFT = 0.5;

/** Brass corner brackets of half-size `half` around `p` (the chosen target). */
export function brackets(ctx: Ctx2D, p: Point, half: number, k: number): void {
  const a = half;
  const l = 8 * k;
  ctx.beginPath();
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    ctx.moveTo(p.x + sx * a, p.y + sy * (a - l));
    ctx.lineTo(p.x + sx * a, p.y + sy * a);
    ctx.lineTo(p.x + sx * (a - l), p.y + sy * a);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5 * k;
  ctx.strokeStyle = MAP.brassInk;
  ctx.stroke();
  ctx.lineWidth = 2.6 * k;
  ctx.strokeStyle = MAP.brass;
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** A mine mark: dark disc, light brick rim and spokes, local units (radius 10). */
function mineMark(ctx: Ctx2D): void {
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fillStyle = MAP.mine;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = MAP.threat;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = MAP.threat;
  ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.moveTo(Math.cos(a) * 5, Math.sin(a) * 5);
    ctx.lineTo(Math.cos(a) * 7.5, Math.sin(a) * 7.5);
  }
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** A mine glyph of radius `r` px centred on `p` (also used by floating results). */
export function mineGlyph(ctx: Ctx2D, p: Point, r: number): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(r / 10, r / 10);
  mineMark(ctx);
  ctx.restore();
}

/**
 * A detected enemy unit: a diamond with its letter and HP bars. `ground` is
 * its ground point; airborne units are drawn {@link AIR_LIFT} hex radii
 * above it, over a shadow on `ground`.
 */
export function drawEnemy(ctx: Ctx2D, enemy: EnemyView, ground: Point, o: EnemyPaint): void {
  const k = tokenScale(o.size);
  const air = o.airborne === true;
  const p = air ? { x: ground.x, y: ground.y - o.size * AIR_LIFT } : ground;
  const target = o.look === 'target';
  ctx.save();
  if (o.look === 'dim') ctx.globalAlpha = 0.5;
  if (air) {
    ctx.beginPath();
    ctx.ellipse(ground.x, ground.y + o.size * 0.08, 11 * k, 5 * k, 0, 0, Math.PI * 2);
    ctx.fillStyle = MAP.airShadow;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ground.x, ground.y + o.size * 0.08);
    ctx.lineTo(p.x, p.y + 14 * k);
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  const s = air ? 13 : 16;
  ctx.beginPath();
  ctx.moveTo(0.5, -s + 1.5);
  ctx.lineTo(s, 1.5);
  ctx.lineTo(0.5, s + 1.5);
  ctx.lineTo(-s + 1, 1.5);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fill();
  diamondPath(ctx, 0, 0, s);
  ctx.fillStyle = target ? MAP.enemyTarget : MAP.enemy;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MAP.enemyEdge;
  ctx.stroke();
  diamondPath(ctx, 0, 0, s - 3.4);
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(255, 255, 255, ${target ? 0.75 : 0.32})`;
  ctx.stroke();
  if (air) {
    ctx.save();
    ctx.scale(0.62, 0.62);
    ctx.fillStyle = target ? '#ffffff' : MAP.ink;
    ctx.fill(p2d(D.plane));
    ctx.restore();
  } else {
    ctx.fillStyle = target ? '#ffffff' : MAP.ink;
    ctx.font = `700 15.5px ${MAP_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.letter, 0, 1);
  }
  if (o.size >= COMPACT_SIZE) {
    if (o.minelayer === true) {
      ctx.save();
      ctx.translate(12, -11);
      ctx.scale(0.45, 0.45);
      mineMark(ctx);
      ctx.restore();
    }
    if (enemy.maxHp > 1) pipRow(ctx, 0, -s - 6, enemy.hp, enemy.maxHp, 'hp');
  }
  ctx.restore();
}

/** Options of {@link drawMine}. */
export interface MinePaint {
  readonly size: number;
  /** Dim while the player chooses a target and this is not it. */
  readonly dim: boolean;
}

/**
 * Where a mine sits inside its hex: below the centre, so an enemy unit
 * standing on the hex does not hide it.
 */
export function minePoint(c: Point, size: number): Point {
  return { x: c.x, y: c.y + size * 0.42 };
}

/** A revealed mine on hex centre `c`. */
export function drawMine(ctx: Ctx2D, c: Point, o: MinePaint): void {
  const p = minePoint(c, o.size);
  const k = tokenScale(o.size) * 0.8;
  ctx.save();
  if (o.dim) ctx.globalAlpha = 0.5;
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  mineMark(ctx);
  ctx.restore();
}

/**
 * The mark of a destroyed unit or truck (DESIGN.md 6.9): scorched ground with
 * a broken grey tile. A fresh one burns: a flame and rising smoke, animated
 * with `now` (`null` draws a still frame, for reduced motion).
 */
export function drawWreck(
  ctx: Ctx2D,
  wreck: Readonly<Wreck>,
  c: Point,
  size: number,
  now: number | null,
): void {
  const k = tokenScale(size) * 0.8;
  ctx.save();
  // Low on the hex, so a unit standing there does not hide it completely.
  ctx.translate(c.x - size * 0.2, c.y + size * 0.32);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.ellipse(0, 4, 17, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = MAP.scorch;
  ctx.fill();
  ctx.save();
  ctx.rotate(-0.22);
  roundRectPath(ctx, -9, -9, 18, 16, 4);
  ctx.fillStyle = MAP.wreck;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = MAP.edge;
  ctx.stroke();
  ctx.scale(0.66, 0.66);
  ctx.translate(0, -1.5);
  glyph(ctx, wreck.kind, 0.55);
  ctx.restore();
  // A crack across the tile.
  ctx.beginPath();
  ctx.moveTo(-8, -6);
  ctx.lineTo(-2, -1);
  ctx.lineTo(-4, 2);
  ctx.lineTo(5, 7);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = MAP.edge;
  ctx.stroke();
  if (wreck.fresh) drawFire(ctx, now ?? 900, wreck.hex);
  ctx.restore();
}

/** Flames and three smoke puffs rising from a fresh wreck, local units. */
function drawFire(ctx: Ctx2D, now: number, seed: number): void {
  for (let i = 0; i < 3; i++) {
    const t = (now / 2400 + i / 3 + seed * 0.13) % 1;
    ctx.beginPath();
    ctx.arc(3 + t * 9 + i, -10 - t * 22, 4 + t * 6, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${MAP.smoke}, ${(0.6 * (1 - t)).toFixed(3)})`;
    ctx.fill();
  }
  const flicker = 1 + 0.12 * Math.sin(now / 90 + seed);
  const flame = (x: number, w: number, tall: number, fill: string): void => {
    ctx.beginPath();
    ctx.moveTo(x, -tall * flicker);
    ctx.quadraticCurveTo(x + w * 1.3, -tall * 0.35, x + w * 0.6, 1);
    ctx.quadraticCurveTo(x, 4, x - w * 0.6, 1);
    ctx.quadraticCurveTo(x - w * 1.3, -tall * 0.35, x, -tall * flicker);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  flame(-4, 5, 12, MAP.flame);
  flame(3, 7, 19, MAP.flame);
  flame(3, 3.6, 10, MAP.flameCore);
}

/** A last-seen marker: dashed diamond with the kind's letter and "?", fading with age. */
export function drawLastSeen(
  ctx: Ctx2D,
  marker: LastSeenMarker,
  p: Point,
  size: number,
  kindLetter: string,
): void {
  const k = tokenScale(size);
  ctx.save();
  ctx.globalAlpha = Math.max(0.35, 0.9 - 0.2 * (marker.age - 1));
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  diamondPath(ctx, 0, 0, 14);
  ctx.fillStyle = 'rgba(20, 26, 21, 0.55)';
  ctx.fill();
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MAP.threat;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#EBB5AB';
  ctx.font = `700 13px ${MAP_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${kindLetter}?`, 0, 1);
  ctx.restore();
}
