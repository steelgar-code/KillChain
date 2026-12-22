/**
 * The drawn pieces of the map: miniatures from one picture sheet
 * (`pieces.webp`, built by `tools/art/pieces/build.py`) on round bases that
 * the code draws (docs/UI.md section 4).
 *
 * Sizes are in hex radii, so pieces grow with the zoom up to
 * {@link PIECE_MAX_SIZE}, where the pictures are at full resolution. Smaller
 * and tinted copies are made once and kept, so a frame only copies pictures.
 * Until the sheet has loaded, {@link hasPieces} is false and the callers draw
 * a glyph on the base instead.
 *
 * @module
 */
import { MAP } from '../theme.ts';
import type { Ctx2D } from './draw.ts';
import type { Point } from './layout.ts';
import { PIECE_FRAMES } from './piece-frames.ts';
import sheetUrl from './pieces.webp';

/** A picture on the sheet. */
export type PieceName = keyof typeof PIECE_FRAMES;

/**
 * How a picture is tinted: as drawn, grey (not ready, or used this turn),
 * burnt (a wreck), red (an enemy piece without a base) or a black shadow.
 */
export type PieceTint = 'plain' | 'grey' | 'burnt' | 'red' | 'shadow';

/** Hex radius from which on pieces stop growing (the pictures' resolution). */
export const PIECE_MAX_SIZE = 60;

/** Half the width of a base in hex radii, and its height over its width. */
const BASE_RADIUS = 0.82;
const BASE_FLAT = 0.62;

/** The size used for pieces at a hex radius. */
export function pieceSize(size: number): number {
  return Math.min(size, PIECE_MAX_SIZE);
}

/** Half the width of a base in CSS px at a hex radius. */
export function baseRadius(size: number): number {
  return pieceSize(size) * BASE_RADIUS;
}

/** Half the height of a base whose half width is `r`. */
export function baseHeight(r: number): number {
  return r * BASE_FLAT;
}

/**
 * Width of each standing piece in hex radii, and how far below the centre of
 * its base it stands, in half widths of the base.
 */
const STAND: Readonly<Partial<Record<PieceName, { width: number; foot: number }>>> = {
  fpv: { width: 1.32, foot: 0.3 },
  recon: { width: 1.72, foot: 0.46 },
  outpost: { width: 1.62, foot: 0.46 },
  outpostHidden: { width: 1.62, foot: 0.46 },
  warehouse: { width: 1.95, foot: 0.6 },
  truck: { width: 1.3, foot: 0.52 },
  truckBack: { width: 1.3, foot: 0.52 },
  infantry: { width: 1.42, foot: 0.36 },
  raider: { width: 1.18, foot: 0.46 },
  armor: { width: 1.72, foot: 0.46 },
  aa: { width: 1.6, foot: 0.46 },
  ew: { width: 1.4, foot: 0.46 },
};

// ---------------------------------------------------------------------------
// The sheet and its copies
// ---------------------------------------------------------------------------

let sheet: HTMLImageElement | null = null;
const copies = new Map<string, HTMLCanvasElement>();

/** Loads the picture sheet; `onReady` runs once it can be drawn. */
export function loadPieces(onReady: () => void): void {
  if (sheet || typeof Image === 'undefined') return;
  const img = new Image();
  img.onload = () => {
    sheet = img;
    onReady();
  };
  img.src = sheetUrl;
}

/** True once the pictures can be drawn. */
export function hasPieces(): boolean {
  return sheet !== null;
}

/**
 * How often a picture is halved before it is drawn `target` device pixels
 * wide: one strong reduction in a single step would flicker.
 */
export function halvings(width: number, target: number): number {
  let n = 0;
  while (n < 4 && width / 2 ** (n + 1) >= target) n++;
  return n;
}

/** Colours a copy in place, only where the picture is. */
function tintCopy(ctx: CanvasRenderingContext2D, tint: PieceTint, w: number, h: number): void {
  const wash = (mode: GlobalCompositeOperation, color: string): void => {
    ctx.globalCompositeOperation = mode;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
  };
  if (tint === 'shadow') wash('source-in', '#000000');
  if (tint === 'grey') wash('saturation', 'rgba(128, 128, 128, 0.85)');
  if (tint === 'burnt') wash('multiply', MAP.burnt);
  if (tint === 'red') wash('multiply', MAP.airEnemy);
}

/** The picture of a piece, tinted and halved `level` times. */
function copyOf(name: PieceName, tint: PieceTint, level: number): HTMLCanvasElement | null {
  const key = `${name}|${tint}|${level}`;
  const known = copies.get(key);
  if (known) return known;
  const f = PIECE_FRAMES[name];
  const from = level > 0 ? copyOf(name, tint, level - 1) : null;
  const source = sheet;
  if (!source || (level > 0 && !from)) return null;
  const canvas = document.createElement('canvas');
  const w = Math.max(1, Math.round(f.w / 2 ** level));
  const h = Math.max(1, Math.round(f.h / 2 ** level));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  if (from) {
    ctx.drawImage(from, 0, 0, w, h);
  } else {
    const picture = (): void => {
      ctx.drawImage(source, f.x, f.y, f.w, f.h, 0, 0, w, h);
    };
    picture();
    tintCopy(ctx, tint, w, h);
    if (tint !== 'plain' && tint !== 'shadow') {
      // The wash also filled the clear pixels: keep the picture's outline.
      ctx.globalCompositeOperation = 'destination-in';
      picture();
    }
  }
  copies.set(key, canvas);
  return canvas;
}

/** Draws a picture with its centre at (0, 0) of the context. */
function stamp(ctx: Ctx2D, name: PieceName, width: number, tint: PieceTint): void {
  const f = PIECE_FRAMES[name];
  const m = ctx.getTransform();
  const level = halvings(f.w, width * Math.hypot(m.a, m.b));
  const copy = copyOf(name, tint, level);
  if (!copy) return;
  const h = (width * f.h) / f.w;
  ctx.drawImage(copy, -width / 2, -h / 2, width, h);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Options of {@link drawStanding}. */
export interface StandOptions {
  readonly tint?: PieceTint;
  /** Mirrored left to right. */
  readonly flip?: boolean;
  /** Smaller than usual (two enemy units share a hex). */
  readonly scale?: number;
  readonly alpha?: number;
}

/** Draws a standing piece on a base centred on `p`, with its shadow on the base. */
export function drawStanding(
  ctx: Ctx2D,
  name: PieceName,
  p: Point,
  size: number,
  o: StandOptions = {},
): void {
  const stand = STAND[name];
  if (!stand) return;
  const f = PIECE_FRAMES[name];
  const scale = o.scale ?? 1;
  const w = stand.width * pieceSize(size) * scale;
  const foot = p.y + stand.foot * baseRadius(size) * scale;
  ctx.save();
  ctx.globalAlpha *= o.alpha ?? 1;
  ctx.beginPath();
  ctx.ellipse(p.x + w * 0.05, foot - w * 0.15, w * 0.44, w * 0.17, 0, 0, Math.PI * 2);
  ctx.fillStyle = MAP.pieceShadow;
  ctx.fill();
  ctx.translate(p.x, foot - (w * f.h) / f.w / 2);
  if (o.flip === true) ctx.scale(-1, 1);
  stamp(ctx, name, w, o.tint ?? 'plain');
  ctx.restore();
}

/**
 * Draws a piece seen from above, turned to `angle` (radians, 0 = up), `width`
 * px across, with a shadow `lift` px below it.
 */
export function drawFlying(
  ctx: Ctx2D,
  name: PieceName,
  p: Point,
  width: number,
  angle: number,
  tint: PieceTint = 'plain',
  lift = 0,
): void {
  const at = (x: number, y: number, t: PieceTint, alpha: number): void => {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    ctx.rotate(angle);
    stamp(ctx, name, width, t);
    ctx.restore();
  };
  if (lift > 0) at(p.x + lift * 0.45, p.y + lift, 'shadow', 0.3);
  at(p.x, p.y, tint, 1);
}

/** How a base looks. */
export type BaseLook = 'own' | 'idle' | 'hidden' | 'planned' | 'enemy' | 'target';

/** A round base centred on `p` with half width `r`. */
export function drawBase(ctx: Ctx2D, p: Point, r: number, look: BaseLook): void {
  const ry = baseHeight(r);
  const oval = (y: number, grow = 1): void => {
    ctx.beginPath();
    ctx.ellipse(p.x, y, r * grow, ry * grow, 0, 0, Math.PI * 2);
  };
  ctx.save();
  if (look === 'planned') {
    oval(p.y);
    ctx.fillStyle = MAP.basePlanned;
    ctx.fill();
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = Math.max(1.2, r * 0.07);
    ctx.strokeStyle = MAP.ink;
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.ellipse(p.x + r * 0.08, p.y + r * 0.17, r * 1.05, ry * 1.06, 0, 0, Math.PI * 2);
  ctx.fillStyle = MAP.pieceShadow;
  ctx.fill();
  const c = MAP.bases[look];
  oval(p.y + r * 0.09);
  ctx.fillStyle = c.edge;
  ctx.fill();
  oval(p.y);
  const g = ctx.createRadialGradient(p.x, p.y - ry * 0.4, 0, p.x, p.y, r);
  g.addColorStop(0, c.light);
  g.addColorStop(1, c.dark);
  ctx.fillStyle = g;
  ctx.fill();
  if (look === 'hidden') ctx.setLineDash([Math.max(3, r * 0.2), Math.max(2, r * 0.14)]);
  ctx.lineWidth = Math.max(1.2, r * 0.08);
  ctx.strokeStyle = c.rim;
  ctx.stroke();
  ctx.restore();
}

/**
 * The truck's picture for a direction of travel on the screen: from the front
 * when it drives down or sideways, from behind when it drives up. The front
 * faces the lower left and the back the upper right, the other sides are
 * mirrored.
 */
export function truckPicture(dir: Point | null): { name: 'truck' | 'truckBack'; flip: boolean } {
  if (!dir) return { name: 'truck', flip: false };
  const up = dir.y < -1e-6;
  return up ? { name: 'truckBack', flip: dir.x < 0 } : { name: 'truck', flip: dir.x > 0 };
}
