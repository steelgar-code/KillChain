/**
 * Cache of the painted terrain for a pannable, zoomable map of any size.
 *
 * Painting every hex each frame is too slow for large maps, and one bitmap
 * of the whole map at full zoom is too large. Instead the terrain is
 * painted lazily in square tiles of {@link TILE} device px at a few zoom
 * levels (hex radius `BASE * 2^(level / 2)` device px), kept in a small LRU
 * cache and scaled by at most about 19 % to the exact zoom. One small
 * overview of the whole map backs the tiles while they are painted and
 * when zoomed far out, and is also the minimap image.
 *
 * Painting a tile takes longer than a frame may, so the renderer limits how
 * many are painted per frame, down to none while the player zooms
 * (`maxPaint`). Until a zoom level's tiles are painted, the tiles of the last
 * complete level are shown, scaled (docs/RENDERING.md).
 *
 * @module
 */
import { hashString, offscreenCanvas, type AnyCanvas, type Ctx2D } from './draw.ts';
import { visibleRange, hexesInRange, type Camera } from './camera.ts';
import { fieldSize, SQRT3, type HexLayout } from './layout.ts';
import { drawLandscape } from './landscape.ts';
import { drawTerrain } from './terrain.ts';

/** Tile edge in device px. */
export const TILE = 512;
/** Hex radius in device px at level 0. */
const BASE = 16;
/** Longest edge of the overview in device px. */
const OVERVIEW_MAX = 1600;

/** How the terrain looks: one landscape, or the first look with single hexes. */
export type MapLook = 'landscape' | 'classic';

/** Every value of {@link MapLook}, in menu order. */
export const MAP_LOOKS: readonly MapLook[] = ['landscape', 'classic'];

/** The map a cache paints. */
export interface TerrainSource {
  readonly cols: number;
  readonly rows: number;
  readonly terrain: readonly string[];
  readonly seed: string;
  /** Default: landscape. */
  readonly look?: MapLook;
}

/** How much {@link TerrainCache.draw} may paint in one frame. */
export interface PaintLimits {
  /** Most tiles to paint (default: as many as the budget allows). */
  readonly maxPaint?: number;
  /** Time after which no further tile is started, in ms. */
  readonly budgetMs?: number;
  readonly now?: () => number;
}

/** The camera and drawing area in device px. */
interface TileView {
  readonly ox: number;
  readonly oy: number;
  readonly devSize: number;
  readonly width: number;
  readonly height: number;
}

/** Tile columns and rows, both ends included. */
interface TileRange {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

interface PlacedTile {
  readonly tile: AnyCanvas;
  readonly tx: number;
  readonly ty: number;
}

const tileKey = (level: number, tx: number, ty: number): string => `${level}:${tx}:${ty}`;

const tilesIn = (r: TileRange): number =>
  Math.max(0, r.x1 - r.x0 + 1) * Math.max(0, r.y1 - r.y0 + 1);

/** The zoom level used for a hex radius in device px. */
export function levelFor(devSize: number): number {
  return Math.round(2 * Math.log2(Math.max(1, devSize) / BASE));
}

/** Hex radius in device px of a zoom level. */
export function levelSize(level: number): number {
  return BASE * 2 ** (level / 2);
}

/** A key that changes when the map does. */
export function sourceKey(src: TerrainSource): string {
  return `${src.look ?? 'landscape'}|${src.seed}|${src.cols}x${src.rows}|${hashString(src.terrain.join(','))}`;
}

/** Painted terrain tiles and the overview; see the module comment. */
export class TerrainCache {
  readonly key: string;
  readonly #src: TerrainSource;
  readonly #paintMap: typeof drawTerrain;
  readonly #tiles = new Map<string, AnyCanvas>();
  readonly #minTiles: number;
  readonly #maxTiles: number;
  /** The last zoom level shown with all its tiles. */
  #complete: number | null = null;
  #painted = 0;
  #overview: { canvas: AnyCanvas; size: number } | null = null;

  /**
   * Keeps three screens full of tiles, at least `minTiles` and at most
   * `maxTiles` (1 MB each).
   */
  constructor(src: TerrainSource, minTiles = 40, maxTiles = 96) {
    this.#src = src;
    this.#paintMap = src.look === 'classic' ? drawTerrain : drawLandscape;
    this.key = sourceKey(src);
    this.#minTiles = minTiles;
    this.#maxTiles = maxTiles;
  }

  /** The whole map, small (also the minimap image); `size` is its hex radius in px. */
  overview(): { canvas: AnyCanvas; size: number } | null {
    if (this.#overview) return this.#overview;
    const { cols, rows } = this.#src;
    const unit = fieldSize(cols, rows, 1);
    const size = Math.min(24, OVERVIEW_MAX / Math.max(unit.w, unit.h));
    const w = Math.max(1, Math.ceil(unit.w * size));
    const h = Math.max(1, Math.ceil(unit.h * size));
    const { canvas, ctx } = offscreenCanvas(w, h);
    if (!ctx) return null;
    const layout: HexLayout = {
      cols,
      rows,
      size,
      originX: (SQRT3 * size) / 2,
      originY: size,
      width: w,
      height: h,
      pad: 0,
    };
    this.#paintMap(ctx, layout, this.#src, { vignette: false });
    this.#overview = { canvas, size };
    return this.#overview;
  }

  /**
   * Draws the terrain for a camera into `ctx` (device px, identity
   * transform). Paints missing tiles until `budgetMs` is used up (at least
   * one, at most `maxPaint`); where tiles are missing, the last complete zoom
   * level is shown, and the overview below it.
   *
   * @returns true if every visible tile was ready.
   */
  draw(
    ctx: Ctx2D,
    cam: Camera,
    width: number,
    height: number,
    dpr: number,
    { maxPaint = Infinity, budgetMs = 10, now = () => performance.now() }: PaintLimits = {},
  ): boolean {
    const devSize = cam.size * dpr;
    const ov = this.overview();
    const ox = cam.x * dpr;
    const oy = cam.y * dpr;
    const drawOverview = (): void => {
      if (!ov) return;
      const k = devSize / ov.size;
      ctx.drawImage(
        ov.canvas,
        ox - (SQRT3 / 2) * devSize,
        oy - devSize,
        ov.canvas.width * k,
        ov.canvas.height * k,
      );
    };
    if (!ov || devSize <= ov.size * 1.15) {
      drawOverview();
      return true;
    }
    const level = levelFor(devSize);
    const view: TileView = { ox, oy, devSize, width: width * dpr, height: height * dpr };
    const start = now();
    const ready: PlacedTile[] = [];
    let missing = false;
    let painted = 0;
    const range = this.#range(level, view);
    const keep = Math.min(this.#maxTiles, Math.max(this.#minTiles, 3 * tilesIn(range)));
    for (let ty = range.y0; ty <= range.y1; ty++) {
      for (let tx = range.x0; tx <= range.x1; tx++) {
        let tile = this.#cached(level, tx, ty);
        if (!tile && painted < maxPaint && (painted === 0 || now() - start < budgetMs)) {
          tile = this.#paint(level, tx, ty);
          painted++;
          if (tile) this.#store(tileKey(level, tx, ty), tile, keep);
        }
        if (tile) ready.push({ tile, tx, ty });
        else missing = true;
      }
    }
    this.#painted += painted;
    if (missing) {
      drawOverview();
      if (this.#complete !== null && this.#complete !== level) {
        this.#place(ctx, this.#complete, view, this.#allCached(this.#complete, view));
      }
    } else {
      this.#complete = level;
    }
    this.#place(ctx, level, view, ready);
    return !missing;
  }

  /** The tiles of a level that the view shows. */
  #range(level: number, v: TileView): TileRange {
    const ls = levelSize(level);
    const span = (TILE * v.devSize) / ls;
    const f = fieldSize(this.#src.cols, this.#src.rows, ls);
    const fx0 = (-SQRT3 / 2) * ls;
    const fy0 = -ls;
    return {
      x0: Math.max(Math.floor(fx0 / TILE), Math.floor(-v.ox / span)),
      x1: Math.min(Math.floor((fx0 + f.w) / TILE), Math.floor((v.width - v.ox) / span)),
      y0: Math.max(Math.floor(fy0 / TILE), Math.floor(-v.oy / span)),
      y1: Math.min(Math.floor((fy0 + f.h) / TILE), Math.floor((v.height - v.oy) / span)),
    };
  }

  /** The cached tiles of a level that the view shows. */
  #allCached(level: number, v: TileView): PlacedTile[] {
    const out: PlacedTile[] = [];
    const r = this.#range(level, v);
    for (let ty = r.y0; ty <= r.y1; ty++) {
      for (let tx = r.x0; tx <= r.x1; tx++) {
        const tile = this.#cached(level, tx, ty);
        if (tile) out.push({ tile, tx, ty });
      }
    }
    return out;
  }

  #place(ctx: Ctx2D, level: number, v: TileView, tiles: readonly PlacedTile[]): void {
    const span = (TILE * v.devSize) / levelSize(level);
    for (const t of tiles) {
      // Half a pixel of overlap hides seams between scaled tiles.
      ctx.drawImage(t.tile, v.ox + t.tx * span, v.oy + t.ty * span, span + 0.5, span + 0.5);
    }
  }

  /** A painted tile, marked as just used. */
  #cached(level: number, tx: number, ty: number): AnyCanvas | null {
    const key = tileKey(level, tx, ty);
    const tile = this.#tiles.get(key);
    if (!tile) return null;
    this.#tiles.delete(key);
    this.#tiles.set(key, tile);
    return tile;
  }

  /** Number of cached tiles (tests and diagnostics). */
  get tileCount(): number {
    return this.#tiles.size;
  }

  /** Number of tiles painted so far (tests and diagnostics). */
  get paintedCount(): number {
    return this.#painted;
  }

  #store(key: string, tile: AnyCanvas, keep: number): void {
    this.#tiles.set(key, tile);
    while (this.#tiles.size > keep) {
      const oldest = this.#tiles.keys().next().value;
      if (oldest === undefined) break;
      this.#tiles.delete(oldest);
    }
  }

  #paint(level: number, tx: number, ty: number): AnyCanvas | null {
    const { canvas, ctx } = offscreenCanvas(TILE, TILE);
    if (!ctx) return null;
    const { cols, rows } = this.#src;
    const ls = levelSize(level);
    const cam: Camera = { size: ls, x: -tx * TILE, y: -ty * TILE };
    const hexes = hexesInRange(visibleRange(cam, cols, rows, TILE, TILE, 1), cols);
    const layout: HexLayout = {
      cols,
      rows,
      size: ls,
      originX: cam.x,
      originY: cam.y,
      width: TILE,
      height: TILE,
      pad: 0,
    };
    this.#paintMap(ctx, layout, this.#src, {
      hexes,
      vignette: false,
    });
    return canvas;
  }
}
