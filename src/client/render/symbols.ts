/**
 * Map tokens (docs/UI.md section 4), drawn on the canvas.
 *
 * - Every token is a drawn piece (`pieces.ts`) on a round base: blue for the
 *   player's game units, trucks and warehouse, red for enemy units.
 * - Tags carry what the picture cannot: a number (`FPV 4` shows a 4) or an
 *   enemy unit's letter, and from {@link NAME_SIZE} on the full name instead;
 *   stock pips, filled green when a truck can reach the unit and hollow orange
 *   with a slash when not; a brass star for truck priority.
 * - A planned order (a unit still in reserve, during planning) is translucent
 *   on a dashed base; a unit that is not ready (packing, travelling, digging
 *   in) is grey with an hourglass badge.
 * - Airborne enemy units float above a ring on the ground. Last-seen markers
 *   are dashed bases with `A?`.
 * - Revealed mines: dark discs with a light brick rim.
 *
 * Bodies and tags are separate functions: the renderer draws all bodies from
 * the back of the map to the front, then all tags, so no piece hides a tag.
 *
 * Tags are drawn in the units of the design mockups (hex radius 26) and scaled
 * with the zoom by {@link tokenScale}; below {@link COMPACT_SIZE} they are left
 * out so a zoomed-out large map stays legible.
 *
 * Until the pictures have loaded, a glyph stands on the base. Unit and enemy
 * kinds without a picture keep a glyph or letter, so new engine content
 * renders before it gets a picture.
 *
 * @module
 */
import { txt } from '../i18n/index.ts';
import type { EnemyView, LastSeenMarker, TruckView, UnitView, Wreck } from '../../core/index.ts';
import { chevrons, rechargeProgress } from '../text.ts';
import { MAP } from '../theme.ts';
import { roundRectPath, type Ctx2D } from './draw.ts';
import type { Point } from './layout.ts';
import {
  baseHeight,
  baseRadius,
  drawBase,
  drawFlying,
  drawStanding,
  hasPieces,
  pieceSize,
  truckPicture,
  type BaseLook,
  type PieceName,
  type StandOptions,
} from './pieces.ts';

/** Hex radius below which tokens drop their badges and pips. */
export const COMPACT_SIZE = 15;

/** Hex radius from which on tags show names (`FPV 4`, `Armor`) instead of numbers and letters. */
export const NAME_SIZE = 40;

/** Size of each of two enemy units that share a hex. */
export const PAIR_SCALE = 0.7;

/** Scale of the tags at a hex radius (1 at radius 26, the mockups' size). */
export function tokenScale(size: number): number {
  return Math.min(Math.max(size, 8), 40) / 26;
}

/** Half the width of a token (its base) in CSS px at a hex radius; chips sit outside it. */
export function tokenHalf(size: number): number {
  return baseRadius(size);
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
      ctx.font = `700 17px ${txt.mapFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(kind.charAt(0).toUpperCase() || '?', 0, 1);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

/** A small number or letter badge (local units) centred on (x, y). */
function smallTag(ctx: Ctx2D, x: number, y: number, text: string, fill: string): void {
  const w = text.length > 1 ? 7 + text.length * 4.5 : 12;
  roundRectPath(ctx, x - w / 2, y - 6, w, 12, 3.5);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = 'rgba(244, 241, 232, 0.7)';
  ctx.stroke();
  ctx.fillStyle = MAP.ink;
  ctx.font = `700 9.5px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.6);
}

/** A name on a dark plate (local units) centred on (x, y). */
function nameTag(ctx: Ctx2D, x: number, y: number, text: string): void {
  ctx.font = `700 9px ${txt.mapFont}`;
  const w = ctx.measureText(text).width + 8;
  roundRectPath(ctx, x - w / 2, y - 6, w, 12, 3);
  ctx.fillStyle = MAP.halo;
  ctx.fill();
  ctx.fillStyle = MAP.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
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

/**
 * The base of a token at a hex radius in local tag units (half width and half
 * height): tags are placed around it.
 */
function baseBox(size: number, scale = 1): { b: number; h: number } {
  const b = (baseRadius(size) * scale) / tokenScale(size);
  return { b, h: baseHeight(b) };
}

/** Runs `paint` in local tag units around `p`. */
function local(ctx: Ctx2D, p: Point, k: number, alpha: number, paint: () => void): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
  paint();
  ctx.restore();
}

/**
 * A piece on its base, or `sign` (a glyph or letter) while there is no
 * picture. `under` paints between the two.
 */
function stand(
  ctx: Ctx2D,
  name: PieceName | null,
  sign: string,
  p: Point,
  size: number,
  base: BaseLook,
  o: StandOptions = {},
  under?: () => void,
): void {
  const scale = o.scale ?? 1;
  drawBase(ctx, p, baseRadius(size) * scale, base);
  under?.();
  if (name !== null && hasPieces()) {
    drawStanding(ctx, name, p, size, o);
    return;
  }
  local(ctx, p, tokenScale(size) * scale, 1, () => {
    glyph(ctx, sign, o.alpha ?? 1);
  });
}

// ---------------------------------------------------------------------------
// Player game units
// ---------------------------------------------------------------------------

/** How a unit's token looks: a planned order, not ready, or ready. */
export type UnitLook = 'ready' | 'ghost' | 'notReady';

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
  /** The unit's full name (`FPV 4`), shown from {@link NAME_SIZE} on. */
  readonly name: string;
}

/** How a unit's token looks now. */
export function unitLook(unit: Pick<UnitView, 'deploy'>): UnitLook {
  if (unit.deploy === 'reserve') return 'ghost';
  return unit.deploy === 'ready' ? 'ready' : 'notReady';
}

/** An outpost the enemy does not know and that holds fire (DESIGN.md 6.10). */
export function isHiddenOutpost(unit: UnitView): boolean {
  return unit.kind === 'outpost' && unit.holdFire && !unit.revealed;
}

/** The glyph of a unit while its picture is missing. */
function unitGlyph(unit: UnitView): string {
  if (unit.kind === 'outpost' && !isHiddenOutpost(unit) && unit.deploy === 'ready') {
    return 'outpostFiring';
  }
  return unit.kind;
}

const UNIT_PIECES: Readonly<Partial<Record<string, PieceName>>> = {
  fpv: 'fpv',
  recon: 'recon',
  outpost: 'outpost',
  truck: 'truck',
};

/** The picture of a unit: a hidden outpost stands under a net. */
export function unitPiece(unit: UnitView): PieceName | null {
  if (isHiddenOutpost(unit)) return 'outpostHidden';
  return UNIT_PIECES[unit.kind] ?? null;
}

/** Draws a player game unit on its base, centred on `p`. */
export function drawUnit(ctx: Ctx2D, unit: UnitView, p: Point, pc: UnitPaintContext): void {
  const look = unitLook(unit);
  if (look === 'ghost') {
    drawPlannedUnit(ctx, unit, p, pc.size);
    return;
  }
  const used = unit.kind === 'fpv' && pc.phase === 'wave' && unit.launches >= pc.fpvLaunches;
  const recharging = unit.kind === 'recon' && unit.uav.status === 'recharging';
  const idle = look === 'notReady' || recharging;
  const base: BaseLook = idle ? 'idle' : isHiddenOutpost(unit) ? 'hidden' : 'own';
  const ring = (): void => {
    if (unit.kind !== 'recon' || unit.uav.status !== 'recharging') return;
    if (pc.size < COMPACT_SIZE) return;
    const r = rechargeProgress(unit.uav.turnsLeft, pc.rechargeTurns ?? 3);
    const { b, h } = baseBox(pc.size);
    local(ctx, p, tokenScale(pc.size), 1, () => {
      rechargeArc(ctx, b + 1.5, h + 1.5, r.step / r.total);
    });
  };
  stand(
    ctx,
    unitPiece(unit),
    unitGlyph(unit),
    p,
    pc.size,
    base,
    {
      tint: idle || used ? 'grey' : 'plain',
      alpha: used ? 0.6 : look === 'notReady' ? 0.85 : 1,
    },
    ring,
  );
  if (unit.kind === 'recon' && unit.uav.status === 'ready' && look === 'ready' && hasPieces()) {
    // The UAV waits on the runway.
    const s = pieceSize(pc.size);
    ctx.save();
    ctx.translate(p.x + s * 0.36, p.y + s * 0.06);
    ctx.scale(1, 0.72);
    drawFlying(ctx, 'uav', { x: 0, y: 0 }, s * 0.82, 0.95);
    ctx.restore();
  }
}

/** Where a unit will stand (a planned order): translucent on a dashed base. */
export function drawPlannedUnit(ctx: Ctx2D, unit: UnitView, p: Point, size: number): void {
  stand(ctx, unitPiece(unit), unitGlyph(unit), p, size, 'planned', { alpha: 0.6 });
}

/** The tag of a planned order: its number, or its name when zoomed in. */
export function drawPlannedTag(
  ctx: Ctx2D,
  p: Point,
  pc: Pick<UnitPaintContext, 'size' | 'num' | 'name'>,
): void {
  if (pc.size < COMPACT_SIZE) return;
  const { b, h } = baseBox(pc.size);
  local(ctx, p, tokenScale(pc.size), 1, () => {
    if (pc.size >= NAME_SIZE) nameTag(ctx, 0, h + 5, pc.name);
    else if (pc.num !== null) smallTag(ctx, b * 0.8, h * 0.8, String(pc.num), MAP.halo);
  });
}

/** Draws the tags of a player game unit centred on `p`: name or number, pips and states. */
export function drawUnitTags(ctx: Ctx2D, unit: UnitView, p: Point, pc: UnitPaintContext): void {
  const look = unitLook(unit);
  if (look === 'ghost') {
    drawPlannedTag(ctx, p, pc);
    return;
  }
  if (pc.size < COMPACT_SIZE) return;
  const k = tokenScale(pc.size);
  const alpha = look === 'notReady' ? 0.6 : 1;
  const named = pc.size >= NAME_SIZE;
  const { b, h } = baseBox(pc.size);
  const pips = h + (named ? 17 : 7);
  local(ctx, p, k, 1, () => {
    if (named) nameTag(ctx, 0, h + 5, pc.name);
    else if (pc.num !== null) smallTag(ctx, b * 0.8, h * 0.8, String(pc.num), MAP.tagOwn);
    if (look === 'notReady') hourglassBadge(ctx, b * 0.8, -h - 4);
    else if (unit.kind !== 'outpost' && unit.priority) star(ctx, b * 0.8, -h - 4, 6);
    rankMark(ctx, -b * 1.02, 0, chevrons(unit.rank));
  });
  local(ctx, p, k, alpha, () => {
    if (unit.kind === 'fpv') {
      pipRow(ctx, 0, pips, unit.stock, pc.fpvMax, unit.reachable ? 'ok' : 'cut');
    } else if (unit.kind === 'outpost') {
      pipRow(ctx, 0, pips, unit.hp, pc.outpostMaxHp, 'hp');
      if (unit.revealed) knownDot(ctx, -b * 0.85, -h * 0.75);
    }
  });
  if (unit.kind !== 'recon') return;
  const { uav } = unit;
  launchBadge(ctx, { x: p.x - b * 0.85 * k, y: p.y + h * 0.8 * k }, k, unit, alpha);
  if (uav.status === 'recharging') {
    local(ctx, p, k, 1, () => {
      turnsPip(ctx, `${uav.turnsLeft}t`);
    });
  } else if (uav.status === 'flying' && pc.phase === 'wave' && uav.turnsLeft === 1) {
    local(ctx, p, k, 1, () => {
      batteryLow(ctx);
    });
  } else if (uav.status === 'lost') {
    local(ctx, p, k, alpha, () => {
      lostBadge(ctx, -b * 0.8, -h - 6);
    });
  }
}

/**
 * The rank of a unit (DESIGN.md 6.32): one to three brass chevrons in a
 * column around (x, y), local units. A Newbie has none.
 */
function rankMark(ctx: Ctx2D, x: number, y: number, n: number): void {
  if (n <= 0) return;
  const step = 4.2;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const cy = y + ((n - 1) / 2 - i) * step;
    ctx.moveTo(x - 4.5, cy + 1.6);
    ctx.lineTo(x, cy - 1.6);
    ctx.lineTo(x + 4.5, cy + 1.6);
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 4.4;
  ctx.strokeStyle = MAP.badge;
  ctx.stroke();
  ctx.lineWidth = 1.9;
  ctx.strokeStyle = MAP.brass;
  ctx.stroke();
}

/** A light brick dot (local units): the enemy knows where this outpost is. */
function knownDot(ctx: Ctx2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fillStyle = MAP.threat;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = MAP.edge;
  ctx.stroke();
}

/** A struck-out plane on a dark disc (local units): the wing has no UAV. */
function lostBadge(ctx: Ctx2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
  ctx.fillStyle = MAP.badge;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = MAP.threat;
  ctx.stroke();
  ctx.scale(0.72, 0.72);
  glyph(ctx, 'reconLost');
  ctx.restore();
}

/**
 * How the wing's mission launches, at the base's lower left: a loop for Auto,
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
  ctx.translate(p.x, p.y);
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

/** A progress ring around a base (local units; Field Green over a faint track). */
function rechargeArc(ctx: Ctx2D, rx: number, ry: number, fraction: number): void {
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = MAP.halo;
  ctx.stroke();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = 'rgba(244, 241, 232, 0.25)';
  ctx.stroke();
  ctx.beginPath();
  const from = -Math.PI / 2;
  ctx.ellipse(0, 0, rx, ry, 0, from, from + Math.PI * 2 * Math.max(0.04, fraction));
  ctx.strokeStyle = MAP.green;
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** A small dark pip with text at a token's upper left (`2t`: turns left), local units. */
function turnsPip(ctx: Ctx2D, text: string): void {
  roundRectPath(ctx, -24, -24, 18, 13, 6.5);
  ctx.fillStyle = MAP.badge;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = MAP.green;
  ctx.stroke();
  ctx.fillStyle = MAP.ink;
  ctx.font = `700 9.5px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, -15, -17.2);
}

/** A battery with one low bar (Alert Orange) at a token's upper left: the UAV's last turn. */
function batteryLow(ctx: Ctx2D): void {
  roundRectPath(ctx, -25, -23, 19, 11, 2.5);
  ctx.fillStyle = MAP.badge;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = MAP.orange;
  ctx.stroke();
  ctx.fillStyle = MAP.orange;
  ctx.fillRect(-6, -19.5, 2, 4);
  ctx.fillRect(-23, -21, 4, 7);
}

/** The warehouse on a larger base. */
export function drawWarehouse(ctx: Ctx2D, p: Point, size: number): void {
  drawBase(ctx, p, baseRadius(size) * 1.12, 'own');
  if (hasPieces()) drawStanding(ctx, 'warehouse', p, size);
  else {
    local(ctx, p, tokenScale(size), 1, () => {
      glyph(ctx, 'house');
    });
  }
}

/** The warehouse's integrity and the idle trucks parked there. */
export function drawWarehouseTags(
  ctx: Ctx2D,
  p: Point,
  size: number,
  hitsLeft: number,
  maxHits: number,
  idleTrucks: number,
): void {
  if (size < COMPACT_SIZE) return;
  const { b, h } = baseBox(size, 1.12);
  local(ctx, p, tokenScale(size), 1, () => {
    pipRow(ctx, 0, h + 7, hitsLeft, maxHits, 'hp');
    if (idleTrucks === 0) return;
    // A small truck badge with the count.
    ctx.translate(b - 7, -h - 10);
    roundRectPath(ctx, -13, -7, 26, 14, 7);
    ctx.fillStyle = MAP.badge;
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = 'rgba(244, 241, 232, 0.7)';
    ctx.stroke();
    ctx.save();
    ctx.translate(-6, 0);
    ctx.scale(0.55, 0.55);
    glyph(ctx, 'truck');
    ctx.restore();
    ctx.fillStyle = MAP.ink;
    ctx.font = `700 10px ${txt.mapFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idleTrucks), 6, 0.6);
  });
}

// ---------------------------------------------------------------------------
// Trucks and UAVs
// ---------------------------------------------------------------------------

/** Size of a truck's base against a unit's. */
const TRUCK_BASE = 0.74;

/**
 * A truck on the map, driving along `dir` (screen direction, or `null`), on a
 * smaller base: grey when it returns, with a white ring when selected.
 */
export function drawTruck(
  ctx: Ctx2D,
  truck: TruckView,
  p: Point,
  size: number,
  dir: Point | null,
  selected: boolean,
): void {
  const r = baseRadius(size) * TRUCK_BASE;
  if (selected) {
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r * 1.2, baseHeight(r * 1.2), 0, 0, Math.PI * 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(12, 16, 13, 0.6)';
    ctx.stroke();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = MAP.ink;
    ctx.stroke();
  }
  drawBase(ctx, p, r, truck.status === 'returning' ? 'idle' : 'own');
  const { name, flip } = truckPicture(dir);
  if (hasPieces()) drawStanding(ctx, name, p, size, { flip });
  else {
    local(ctx, p, tokenScale(size), 1, () => {
      glyph(ctx, 'truck');
    });
  }
}

/** A truck's crates and its number or name. */
export function drawTruckTags(
  ctx: Ctx2D,
  truck: TruckView,
  p: Point,
  size: number,
  num: number | null,
  name: string,
): void {
  if (size < COMPACT_SIZE) return;
  const { b, h } = baseBox(size, TRUCK_BASE);
  local(ctx, p, tokenScale(size), 1, () => {
    for (let i = 0; i < truck.cargo; i++) {
      roundRectPath(ctx, -b + 1 + i * 8, -h - 14, 6.5, 6.5, 1);
      ctx.fillStyle = MAP.brass;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = MAP.brassInk;
      ctx.stroke();
    }
    if (size >= NAME_SIZE) nameTag(ctx, 0, h + 5, name);
    else if (num !== null) smallTag(ctx, b, h * 0.8, String(num), MAP.tagOwn);
  });
}

/** A UAV seen from above, pointing along `angle` (radians, 0 = up), `s` px across. */
export function uavShape(
  ctx: Ctx2D,
  x: number,
  y: number,
  angle: number,
  s: number,
  fill: string,
): void {
  if (hasPieces()) {
    drawFlying(ctx, 'uav', { x, y }, s, angle, 'plain', s * 0.3);
    return;
  }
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

/** A flying FPV drone, `k` times 24 px across. */
export function drawDrone(ctx: Ctx2D, x: number, y: number, angle: number, k: number): void {
  if (hasPieces()) {
    drawFlying(ctx, 'fpvFlying', { x, y }, 27 * k, angle + Math.PI / 2, 'plain', 5 * k);
    return;
  }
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

/** How an enemy unit reads: default, the chosen target, or dimmed while choosing. */
export type EnemyLook = 'muted' | 'target' | 'dim';

/** Options of {@link drawEnemy}. */
export interface EnemyPaint {
  readonly size: number;
  readonly letter: string;
  /** Its name, shown from {@link NAME_SIZE} on. */
  readonly name: string;
  readonly look: EnemyLook;
  /** It shares its hex with another ground enemy unit: smaller, with its letter only. */
  readonly paired?: boolean;
  /** Screen direction it moves in (airborne units turn), or `null`. */
  readonly dir?: Point | null;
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

const ENEMY_PIECES: Readonly<Partial<Record<string, PieceName>>> = {
  infantry: 'infantry',
  raider: 'raider',
  armor: 'armor',
  aa: 'aa',
  ew: 'ew',
  scout: 'scout',
  // Foot troops with a mine badge until sappers get their own picture.
  sapper: 'infantry',
};

/** The picture of an enemy kind, or `null` for a kind without one. */
export function enemyPiece(kind: string): PieceName | null {
  return ENEMY_PIECES[kind] ?? null;
}

/** Where an airborne unit is drawn: lifted above its ground point. */
function lifted(ground: Point, size: number): Point {
  return { x: ground.x, y: ground.y - size * AIR_LIFT };
}

/**
 * A detected enemy unit on its base. `ground` is its ground point; airborne
 * units are drawn {@link AIR_LIFT} hex radii above it, over a ring on `ground`.
 */
export function drawEnemy(ctx: Ctx2D, enemy: EnemyView, ground: Point, o: EnemyPaint): void {
  const piece = enemyPiece(enemy.kind);
  ctx.save();
  if (o.look === 'dim') ctx.globalAlpha *= 0.5;
  if (o.airborne !== true) {
    stand(ctx, piece, o.letter, ground, o.size, o.look === 'target' ? 'target' : 'enemy', {
      scale: o.paired === true ? PAIR_SCALE : 1,
    });
    ctx.restore();
    return;
  }
  const s = pieceSize(o.size);
  const p = lifted(ground, o.size);
  ctx.beginPath();
  ctx.ellipse(ground.x, ground.y + s * 0.08, s * 0.46, s * 0.27, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, s * 0.06);
  ctx.strokeStyle = o.look === 'target' ? MAP.bases.target.rim : MAP.bases.enemy.rim;
  ctx.stroke();
  const angle = o.dir ? Math.atan2(o.dir.y, o.dir.x) + Math.PI / 2 : Math.PI * 0.8;
  if (piece !== null && hasPieces()) drawFlying(ctx, piece, p, s * 1.35, angle, 'red');
  else uavShape(ctx, p.x, p.y, angle, s * 0.6, MAP.threat);
  ctx.restore();
}

/** An enemy unit's letter or name, hit points and mine badge. */
export function drawEnemyTags(ctx: Ctx2D, enemy: EnemyView, ground: Point, o: EnemyPaint): void {
  if (o.size < COMPACT_SIZE) return;
  const air = o.airborne === true;
  const paired = o.paired === true && !air;
  const { b, h } = baseBox(o.size, paired ? PAIR_SCALE : air ? 0.56 : 1);
  local(ctx, ground, tokenScale(o.size), o.look === 'dim' ? 0.5 : 1, () => {
    if (o.size >= NAME_SIZE && !paired) nameTag(ctx, 0, h + 5, o.name);
    else smallTag(ctx, 0, h + 1, o.letter, o.look === 'target' ? MAP.crimson : MAP.tagEnemy);
    if (enemy.maxHp > 1) pipRow(ctx, 0, -b * 1.22, enemy.hp, enemy.maxHp, 'hp');
    if (o.minelayer === true) {
      ctx.translate(b * 0.8, -h);
      ctx.scale(0.45, 0.45);
      mineMark(ctx);
    }
  });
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
 * The mark of a destroyed unit or truck (DESIGN.md 6.9): its burnt piece on
 * scorched ground. A fresh one burns: a flame and rising smoke, animated with
 * `now` (`null` draws a still frame, for reduced motion).
 */
export function drawWreck(
  ctx: Ctx2D,
  wreck: Readonly<Wreck>,
  c: Point,
  size: number,
  now: number | null,
): void {
  // Low on the hex, so a unit standing there does not hide it completely.
  const p = { x: c.x - size * 0.16, y: c.y + size * 0.3 };
  const k = tokenScale(size) * 0.8;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + 2 * k, 22 * k, 11 * k, 0, 0, Math.PI * 2);
  ctx.fillStyle = MAP.scorch;
  ctx.fill();
  const piece = UNIT_PIECES[wreck.kind] ?? null;
  if (piece !== null && hasPieces()) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-0.16);
    drawStanding(ctx, piece, { x: 0, y: 0 }, size, { tint: 'burnt', scale: 0.72, alpha: 0.9 });
    ctx.restore();
  }
  ctx.translate(p.x, p.y);
  ctx.scale(k, k);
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

/** A last-seen marker: a dashed base with the kind's letter and "?", fading with age. */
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
  ctx.beginPath();
  ctx.ellipse(0, 0, 17, baseHeight(17), 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20, 26, 21, 0.55)';
  ctx.fill();
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MAP.threat;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#EBB5AB';
  ctx.font = `700 13px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${kindLetter}?`, 0, 1);
  ctx.restore();
}
