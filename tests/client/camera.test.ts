/**
 * The map camera (src/client/render/camera.ts) on the generated map size and
 * on much larger synthetic maps (DESIGN.md 6.7): fitting, zooming around a
 * point, clamping, revealing a hex clear of the chrome, and the range of
 * hexes on screen, and where the approach glow goes. Also the terrain tile
 * levels.
 */
import { describe, expect, it } from 'vitest';
import {
  cameraLayout,
  clampCamera,
  COMFORT_SIZE,
  EMPTY_RANGE,
  fieldBox,
  fieldOnScreen,
  rightEdge,
  fitCamera,
  freeRect,
  hexInView,
  hexWorld,
  hexesInRange,
  MAX_SIZE,
  MIN_TAP_SIZE,
  openingCamera,
  OVERSCROLL,
  panBy,
  revealHex,
  showHexes,
  toScreen,
  toWorld,
  visibleRange,
  zoomAt,
  zoomLimits,
  type Camera,
  type Viewport,
} from '../../src/client/render/camera.ts';
import { hexCenter, pixelToHex } from '../../src/client/render/layout.ts';
import { levelFor, levelSize } from '../../src/client/render/terrain-cache.ts';

/** A phone in portrait with the top bar and a bottom sheet over the map. */
const PHONE: Viewport = {
  width: 390,
  height: 844,
  insets: { top: 56, right: 0, bottom: 300, left: 0 },
};
/** A desktop with the side panel on the right. */
const DESKTOP: Viewport = {
  width: 1440,
  height: 900,
  insets: { top: 58, right: 360, bottom: 0, left: 0 },
};
const SIZES: readonly (readonly [number, number])[] = [
  [11, 15],
  [40, 48],
  [120, 80],
];

/** The field's screen rectangle under a camera. */
function fieldRect(cols: number, rows: number, cam: Camera) {
  const b = fieldBox(cols, rows, cam.size);
  return { x: cam.x + b.x, y: cam.y + b.y, w: b.w, h: b.h };
}

describe('camera', () => {
  for (const vp of [PHONE, DESKTOP]) {
    for (const [cols, rows] of SIZES) {
      it(`fits a ${cols}x${rows} map into the free area (${vp.width} px)`, () => {
        const cam = fitCamera(cols, rows, vp);
        const f = fieldRect(cols, rows, cam);
        const r = freeRect(vp);
        expect(f.x).toBeGreaterThanOrEqual(r.x - 1e-6);
        expect(f.y).toBeGreaterThanOrEqual(r.y - 1e-6);
        expect(f.x + f.w).toBeLessThanOrEqual(r.x + r.w + 1e-6);
        expect(f.y + f.h).toBeLessThanOrEqual(r.y + r.h + 1e-6);
        // It fills one dimension, less the margin.
        const fillW = f.w / (r.w - 20);
        const fillH = f.h / (r.h - 20);
        expect(Math.max(fillW, fillH)).toBeCloseTo(1, 6);
      });
    }
  }

  it('zooms around a point: the world point under it stays put', () => {
    const cam: Camera = { size: 20, x: 37, y: 91 };
    const p = { x: 210, y: 400 };
    const before = toWorld(cam, p);
    const next = zoomAt(cam, 1.7, p, { min: 5, max: MAX_SIZE });
    expect(next.size).toBeCloseTo(34);
    const after = toWorld(next, p);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('keeps the zoom within the limits', () => {
    const limits = zoomLimits(120, 80, PHONE);
    const cam: Camera = { size: 30, x: 0, y: 0 };
    expect(zoomAt(cam, 100, { x: 0, y: 0 }, limits).size).toBe(limits.max);
    expect(zoomAt(cam, 0.0001, { x: 0, y: 0 }, limits).size).toBe(limits.min);
    // Out far enough to see the whole map.
    expect(limits.min).toBeLessThanOrEqual(fitCamera(120, 80, PHONE).size);
  });

  for (const [cols, rows] of SIZES) {
    it(`never lets a ${cols}x${rows} map be dragged away`, () => {
      const r = freeRect(PHONE);
      for (const size of [10, 26, 60]) {
        for (const [dx, dy] of [
          [-1e5, 0],
          [1e5, 0],
          [0, -1e5],
          [0, 1e5],
          [1e5, -1e5],
        ] as const) {
          const cam = clampCamera(panBy({ size, x: 0, y: 0 }, dx, dy), cols, rows, PHONE);
          const f = fieldRect(cols, rows, cam);
          if (f.w <= r.w) {
            expect(f.x).toBeGreaterThanOrEqual(r.x - 1e-6);
            expect(f.x + f.w).toBeLessThanOrEqual(r.x + r.w + 1e-6);
          } else {
            expect(f.x).toBeLessThanOrEqual(r.x + OVERSCROLL + 1e-6);
            expect(f.x + f.w).toBeGreaterThanOrEqual(r.x + r.w - OVERSCROLL - 1e-6);
          }
          if (f.h <= r.h) {
            expect(f.y).toBeGreaterThanOrEqual(r.y - 1e-6);
            expect(f.y + f.h).toBeLessThanOrEqual(r.y + r.h + 1e-6);
          } else {
            expect(f.y).toBeLessThanOrEqual(r.y + OVERSCROLL + 1e-6);
            expect(f.y + f.h).toBeGreaterThanOrEqual(r.y + r.h - OVERSCROLL - 1e-6);
          }
        }
      }
    });
  }

  it('leaves a camera that is in range alone', () => {
    const cam = clampCamera({ size: 26, x: 0, y: 0 }, 120, 80, PHONE);
    expect(clampCamera(cam, 120, 80, PHONE)).toEqual(cam);
  });

  it('reveals a hex clear of the chrome with the least pan', () => {
    const cols = 120;
    const cam = clampCamera({ size: 26, x: 0, y: 70 }, cols, 80, PHONE);
    const far = 60 * cols + 90;
    expect(hexInView(cam, cols, far, PHONE)).toBe(false);
    const next = revealHex(cam, cols, far, PHONE, 40);
    expect(next.size).toBe(cam.size);
    expect(hexInView(next, cols, far, PHONE, 39.99)).toBe(true);
    // Just inside the padded edge, not centred.
    const p = toScreen(next, hexWorld(cols, far));
    const r = freeRect(PHONE);
    expect(p.x).toBeCloseTo(r.x + r.w - 40);
    expect(p.y).toBeCloseTo(r.y + r.h - 40);
    // Already in view: the same camera.
    expect(revealHex(next, cols, far, PHONE, 40)).toBe(next);
  });

  it('opens a small map whole and a large one on the focus', () => {
    const small = openingCamera(11, 15, DESKTOP, hexWorld(11, 160));
    expect(small).toEqual(fitCamera(11, 15, DESKTOP));
    const focus = 70 * 120 + 60;
    const big = openingCamera(120, 80, PHONE, hexWorld(120, focus));
    expect(big.size).toBe(COMFORT_SIZE);
    expect(hexInView(big, 120, focus, PHONE)).toBe(true);
  });

  it('turns into a layout whose hex centres match the camera', () => {
    const cam: Camera = { size: 31, x: -400, y: 55 };
    const layout = cameraLayout(40, 48, cam, 390, 844);
    for (const hex of [0, 41, 40 * 20 + 7, 40 * 48 - 1]) {
      const c = hexCenter(layout, hex);
      const s = toScreen(cam, hexWorld(40, hex));
      expect(c.x).toBeCloseTo(s.x, 9);
      expect(c.y).toBeCloseTo(s.y, 9);
      expect(pixelToHex(layout, c.x, c.y)).toBe(hex);
    }
  });

  for (const [cols, rows] of SIZES) {
    it(`finds the hexes on screen of a ${cols}x${rows} map`, () => {
      const w = 390;
      const h = 844;
      const cam: Camera = { size: 22, x: -333, y: -151 };
      const range = visibleRange(cam, cols, rows, w, h, 0);
      const inRange = new Set(hexesInRange(range, cols));
      const layout = cameraLayout(cols, rows, cam, w, h);
      let onScreen = 0;
      for (let hex = 0; hex < cols * rows; hex++) {
        const c = hexCenter(layout, hex);
        if (c.x >= 0 && c.x <= w && c.y >= 0 && c.y <= h) {
          onScreen++;
          expect(inRange.has(hex)).toBe(true);
        }
      }
      // Culling: only a screenful (plus a rim) is drawn, however large the map.
      expect(inRange.size).toBeLessThanOrEqual(onScreen + 2 * (24 + 40) + 4);
    });
  }

  it('finds no hexes when the map is off screen', () => {
    const range = visibleRange({ size: 20, x: 5000, y: 5000 }, 40, 48, 390, 844);
    expect(range).toEqual(EMPTY_RANGE);
    expect(hexesInRange(range, 40)).toEqual([]);
  });

  it('puts the approach glow on the map edges, inside the free area', () => {
    // A small map fitted on a desktop: the glow hugs the field, not the screen.
    const fit = fitCamera(11, 15, DESKTOP);
    const edge = fieldOnScreen(fit, 11, 15, DESKTOP);
    const field = fieldRect(11, 15, fit);
    const free = freeRect(DESKTOP);
    expect(edge.x).toBeCloseTo(Math.max(free.x, field.x));
    expect(edge.x + edge.w).toBeCloseTo(Math.min(free.x + free.w, field.x + field.w));
    expect(edge.w).toBeLessThan(free.w);
    // A large map at a comfortable zoom covers the whole free area.
    for (const [cols, rows] of [
      [40, 48],
      [120, 80],
    ] as const) {
      const cam = clampCamera({ size: COMFORT_SIZE, x: -200, y: -200 }, cols, rows, PHONE);
      expect(fieldOnScreen(cam, cols, rows, PHONE)).toEqual(freeRect(PHONE));
    }
    // Off screen: the free area.
    expect(fieldOnScreen({ size: 20, x: 5000, y: 5000 }, 40, 48, PHONE)).toEqual(freeRect(PHONE));
  });
});

describe('the marker of the east side', () => {
  const SIDEWAYS: Viewport = {
    width: 800,
    height: 360,
    insets: { top: 50, right: 316, bottom: 0, left: 0, gap: { from: 8, to: 190 } },
  };
  const covered: Viewport = {
    ...SIDEWAYS,
    insets: { ...SIDEWAYS.insets, gap: { from: 8, to: 40 } },
  };
  const zoomed = { size: 60, x: -100, y: -200 };

  it('stands at the edge of the screen when the map runs on beside the panels', () => {
    expect(rightEdge(zoomed, 11, 15, SIDEWAYS)).toEqual({ at: 800, from: 8, to: 190 });
  });

  it('stands at the edge of the map when that ends inside the column', () => {
    const cam = { size: 40, x: -40, y: -100 };
    const field = fieldRect(11, 15, cam);
    const end = field.x + field.w;
    expect(end).toBeGreaterThan(800 - 316);
    expect(end).toBeLessThan(800);
    expect(rightEdge(cam, 11, 15, SIDEWAYS)).toMatchObject({ from: 8, to: 190 });
    expect(rightEdge(cam, 11, 15, SIDEWAYS).at).toBeCloseTo(end);
    // Only just inside the column it stays below the top bar.
    const near = { ...cam, x: cam.x - (end - 500) };
    expect(rightEdge(near, 11, 15, SIDEWAYS)).toMatchObject({ from: 50, to: 190 });
    expect(rightEdge(near, 11, 15, SIDEWAYS).at).toBeCloseTo(500);
  });

  it('stands at the panels when they cover the column, or the map ends before it', () => {
    expect(rightEdge(zoomed, 11, 15, covered)).toEqual({ at: 484, from: 50, to: 360 });
    const fit = fitCamera(11, 15, SIDEWAYS);
    const edge = fieldOnScreen(fit, 11, 15, SIDEWAYS);
    expect(rightEdge(fit, 11, 15, SIDEWAYS).at).toBeCloseTo(edge.x + edge.w);
  });

  it('stands at the edge of the screen with the panels below the map', () => {
    expect(rightEdge(zoomed, 11, 15, PHONE).at).toBe(PHONE.width);
  });
});

describe('terrain tile levels', () => {
  it('picks the level nearest the zoom and scales by at most about 19 %', () => {
    for (let dev = 8; dev < 400; dev *= 1.07) {
      const ls = levelSize(levelFor(dev));
      expect(Math.abs(Math.log2(dev / ls))).toBeLessThanOrEqual(0.25 + 1e-9);
    }
    expect(levelSize(0)).toBe(16);
    expect(levelSize(2)).toBe(32);
  });
});

describe('showing a group of hexes (a wing’s reach)', () => {
  const vp: Viewport = { ...PHONE, insets: { top: 56, right: 0, bottom: 70, left: 0 } };
  const cols = 40;
  const at = (c: number, r: number): number => r * cols + c;

  it('leaves the camera alone when they are all in view', () => {
    const cam = openingCamera(cols, 48, vp, hexWorld(cols, at(20, 20)));
    expect(showHexes(cam, cols, [at(20, 20), at(21, 20)], vp)).toBe(cam);
  });

  it('zooms out only as far as needed and centres them', () => {
    const cam = openingCamera(cols, 48, vp, hexWorld(cols, at(5, 5)));
    const group = [at(16, 20), at(24, 20), at(20, 14), at(20, 26)];
    const next = showHexes(cam, cols, group, vp);
    expect(next.size).toBeLessThan(cam.size);
    for (const h of group) expect(hexInView(next, cols, h, vp)).toBe(true);
    // One hex far away: it pans without zooming.
    expect(showHexes(cam, cols, [at(30, 40)], vp).size).toBe(cam.size);
  });

  it('keeps hexes large enough to tap', () => {
    const cam = openingCamera(cols, 48, vp, hexWorld(cols, at(5, 5)));
    expect(showHexes(cam, cols, [at(0, 0), at(39, 47)], vp).size).toBe(MIN_TAP_SIZE);
  });
});
