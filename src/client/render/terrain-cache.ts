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
 * @module
 */
import { hash32, hashString, offscreenCanvas, type AnyCanvas, type Ctx2D } from './draw.ts';
import { visibleRange, hexesInRange, type Camera } from './camera.ts';
import { fieldSize, SQRT3, type HexLayout } from './layout.ts';
import { drawTerrain } from './terrain.ts';

/** Tile edge in device px. */
export const TILE = 512;
/** Hex radius in device px at level 0. */
const BASE = 16;
/** Longest edge of the overview in device px. */
const OVERVIEW_MAX = 1600;

/** The map a cache paints. */
export interface TerrainSource {
  readonly cols: number;
  readonly rows: number;
  readonly terrain: readonly string[];
  readonly seed: string;
}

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
  return `${src.seed}|${src.cols}x${src.rows}|${hashString(src.terrain.join(','))}`;
}

/** Painted terrain tiles and the overview; see the module comment. */
export class TerrainCache {
  readonly key: string;
  readonly #src: TerrainSource;
  readonly #tiles = new Map<string, AnyCanvas>();
  readonly #maxTiles: number;
  #overview: { canvas: AnyCanvas; size: number } | null = null;

  constructor(src: TerrainSource, maxTiles = 40) {
    this.#src = src;
    this.key = sourceKey(src);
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
    drawTerrain(ctx, layout, this.#src, { vignette: false });
    this.#overview = { canvas, size };
    return this.#overview;
  }

  /**
   * Draws the terrain for a camera into `ctx` (device px, identity
   * transform). Paints missing tiles until `budgetMs` is used up (at least
   * one); the rest show the overview for now.
   *
   * @returns true if every visible tile was ready.
   */
  draw(
    ctx: Ctx2D,
    cam: Camera,
    width: number,
    height: number,
    dpr: number,
    budgetMs = 10,
    now: () => number = () => performance.now(),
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
    const ls = levelSize(level);
    const k = devSize / ls;
    const span = TILE * k;
    const { cols, rows } = this.#src;
    const f = fieldSize(cols, rows, ls);
    const fx0 = (-SQRT3 / 2) * ls;
    const fy0 = -ls;
    const tx0 = Math.max(Math.floor(fx0 / TILE), Math.floor(-ox / span));
    const tx1 = Math.min(Math.floor((fx0 + f.w) / TILE), Math.floor((width * dpr - ox) / span));
    const ty0 = Math.max(Math.floor(fy0 / TILE), Math.floor(-oy / span));
    const ty1 = Math.min(Math.floor((fy0 + f.h) / TILE), Math.floor((height * dpr - oy) / span));
    const start = now();
    const ready: { tile: AnyCanvas; tx: number; ty: number }[] = [];
    let missing = false;
    let painted = 0;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const key = `${level}:${tx}:${ty}`;
        let tile = this.#tiles.get(key);
        if (tile) {
          this.#tiles.delete(key);
          this.#tiles.set(key, tile);
        } else if (painted === 0 || now() - start < budgetMs) {
          tile = this.#paint(level, tx, ty) ?? undefined;
          painted++;
          if (tile) this.#store(key, tile);
        }
        if (tile) ready.push({ tile, tx, ty });
        else missing = true;
      }
    }
    if (missing) drawOverview();
    for (const r of ready) {
      // Half a pixel of overlap hides seams between scaled tiles.
      ctx.drawImage(r.tile, ox + r.tx * span, oy + r.ty * span, span + 0.5, span + 0.5);
    }
    return !missing;
  }

  /** Number of cached tiles (tests and diagnostics). */
  get tileCount(): number {
    return this.#tiles.size;
  }

  #store(key: string, tile: AnyCanvas): void {
    this.#tiles.set(key, tile);
    while (this.#tiles.size > this.#maxTiles) {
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
    drawTerrain(ctx, layout, this.#src, {
      hexes,
      vignette: false,
      grainSeed: hash32(hashString(this.#src.seed), tx * 7919 + level, ty),
    });
    return canvas;
  }
}
