import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ctx2D } from '../../src/client/render/draw.ts';
import type { Camera } from '../../src/client/render/camera.ts';
import { FrameStats } from '../../src/client/render/frame-stats.ts';
import { sourceKey, TILE, TerrainCache } from '../../src/client/render/terrain-cache.ts';

/** A 2D context that does nothing but record what `drawImage` was given. */
function fakeContext(images: { width: number }[]): Ctx2D {
  const target: Record<string, unknown> = {
    drawImage: (img: { width: number }) => images.push(img),
    createPattern: () => null,
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  };
  return new Proxy(target, {
    get: (t, key) =>
      typeof key === 'string' && key in t ? t[key] : () => ({ addColorStop: () => undefined }),
    set: () => true,
  }) as unknown as Ctx2D;
}

class FakeCanvas {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext(): Ctx2D {
    return fakeContext([]);
  }
}

describe('terrain cache: little painting while the camera moves (docs/RENDERING.md)', () => {
  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const cache = (): TerrainCache =>
    new TerrainCache({
      cols: 25,
      rows: 34,
      terrain: Array.from({ length: 25 * 34 }, () => 'field'),
      seed: 's',
    });
  const near: Camera = { size: 40, x: -200, y: -200 };
  const zoomed: Camera = { size: 58, x: -400, y: -400 };
  /** Draws a phone screen; returns whether it was complete and how many tiles were drawn. */
  const draw = (c: TerrainCache, cam: Camera, maxPaint?: number, budgetMs = 1e9) => {
    const images: { width: number }[] = [];
    const limits = maxPaint === undefined ? { budgetMs } : { maxPaint, budgetMs };
    const done = c.draw(fakeContext(images), cam, 390, 844, 2, limits);
    return { done, tiles: images.filter((i) => i.width === TILE).length, all: images.length };
  };

  it('paints nothing at 0, one tile at 1, and everything without a limit', () => {
    const c = cache();
    expect(draw(c, near, 0)).toEqual({ done: false, tiles: 0, all: 1 }); // the overview only
    expect(c.paintedCount).toBe(0);
    expect(draw(c, near, 1)).toEqual({ done: false, tiles: 1, all: 2 });
    const full = draw(c, near);
    expect(full.done).toBe(true);
    expect(full.tiles).toBe(c.paintedCount);
    // A complete level needs no overview and is not painted again.
    expect(draw(c, near)).toEqual({ done: true, tiles: full.tiles, all: full.tiles });
    expect(c.paintedCount).toBe(full.tiles);
  });

  it('paints both looks, and a new look is a new source', () => {
    const src = {
      cols: 11,
      rows: 15,
      terrain: Array.from({ length: 165 }, () => 'forest'),
      seed: 's',
    };
    const classic = new TerrainCache({ ...src, look: 'classic' });
    expect(draw(classic, near).done).toBe(true);
    expect(draw(new TerrainCache(src), near).done).toBe(true);
    expect(classic.key).not.toBe(sourceKey(src));
  });

  it('shows the last complete zoom level until the new one is painted', () => {
    const c = cache();
    draw(c, near);
    const painted = c.paintedCount;
    const moving = draw(c, zoomed, 0);
    expect(moving.done).toBe(false);
    expect(moving.tiles).toBeGreaterThan(0);
    expect(c.paintedCount).toBe(painted);
    expect(draw(c, zoomed).done).toBe(true);
    // Zooming back repaints nothing.
    const after = c.paintedCount;
    expect(draw(c, near, 0).done).toBe(true);
    expect(c.paintedCount).toBe(after);
  });

  it('stops at the time budget, after at least one tile', () => {
    const c = cache();
    expect(draw(c, near, undefined, 0)).toMatchObject({ done: false, tiles: 1 });
  });
});

describe('frame statistics (Speed readout)', () => {
  it('sums up the last second', () => {
    const s = new FrameStats();
    expect(s.summary()).toEqual({ fps: 0, worstMs: 0, drawMs: 0, tiles: 0 });
    for (let t = 0; t <= 1000; t += 20) {
      s.tick(t);
      if (t === 500) s.drew(12, 3);
      if (t === 600) s.drew(7, 5);
    }
    expect(s.summary()).toEqual({ fps: 50, worstMs: 20, drawMs: 12, tiles: 5 });
    s.tick(1100); // a slow frame
    expect(s.summary()).toMatchObject({ worstMs: 100 });
    s.tick(2150);
    expect(s.summary()).toEqual({ fps: 1, worstMs: 1050, drawMs: 0, tiles: 0 });
    s.drew(4, 2); // a new map counts its tiles from zero
    expect(s.summary()).toMatchObject({ drawMs: 4, tiles: 2 });
  });
});
