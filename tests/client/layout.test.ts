/**
 * Hex <-> pixel maths of the client (src/client/render/layout.ts), checked
 * against the engine's own grid (neighbours, distances).
 */
import { describe, expect, it } from 'vitest';
import { getGrid, hexDistance, neighbours } from '../../src/core/index.ts';
import { topLabelStarts } from '../../src/client/render/overlays.ts';
import {
  SQRT3,
  alongPath,
  edgeNeighbour,
  fieldSize,
  fitLayout,
  hexCenter,
  hexCorner,
  hexCorners,
  layoutForSize,
  offsetCenter,
  pixelToHex,
  pixelToOffset,
} from '../../src/client/render/layout.ts';

const COLS = 11;
const ROWS = 15;
const SIZES = [8, 13.5, 24, 41.25, 60];

describe('hex <-> pixel', () => {
  it.each(SIZES)('round-trips every hex centre at size %d', (size) => {
    const layout = layoutForSize(COLS, ROWS, size, 7);
    for (let hex = 0; hex < COLS * ROWS; hex++) {
      const c = hexCenter(layout, hex);
      expect(pixelToHex(layout, c.x, c.y)).toBe(hex);
    }
  });

  it.each(SIZES)('maps points well inside a hex to that hex at size %d', (size) => {
    const layout = layoutForSize(COLS, ROWS, size);
    // The inscribed circle has radius sqrt(3)/2 * size; stay inside it.
    const r = (SQRT3 / 2) * size * 0.95;
    for (let hex = 0; hex < COLS * ROWS; hex += 7) {
      const c = hexCenter(layout, hex);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        expect(pixelToHex(layout, c.x + r * Math.cos(a), c.y + r * Math.sin(a))).toBe(hex);
      }
    }
  });

  it('maps points just inside each corner to the hex', () => {
    const layout = layoutForSize(COLS, ROWS, 30);
    const hex = 5 * COLS + 4;
    const c = hexCenter(layout, hex);
    for (const p of hexCorners(c, 30 * 0.9)) {
      expect(pixelToHex(layout, p.x, p.y)).toBe(hex);
    }
  });

  it('returns null outside the grid', () => {
    const layout = layoutForSize(COLS, ROWS, 20);
    expect(pixelToHex(layout, -5, -5)).toBeNull();
    expect(pixelToHex(layout, layout.width + 10, 40)).toBeNull();
    expect(pixelToHex(layout, 40, layout.height + 10)).toBeNull();
    // Left of an even row's first hex (odd rows are shifted right).
    const c = offsetCenter(layout, 0, 2);
    expect(pixelToHex(layout, c.x - SQRT3 * 20, c.y)).toBeNull();
  });

  it('uses odd-row offset coordinates like the engine', () => {
    const layout = layoutForSize(COLS, ROWS, 10, 0);
    const even = offsetCenter(layout, 3, 2);
    const odd = offsetCenter(layout, 3, 3);
    expect(odd.x - even.x).toBeCloseTo((SQRT3 * 10) / 2);
    expect(odd.y - even.y).toBeCloseTo(15);
    expect(pixelToOffset(layout, odd.x, odd.y)).toEqual({ col: 3, row: 3 });
  });

  it('agrees with the engine about adjacency and distance', () => {
    const grid = getGrid(COLS, ROWS);
    const layout = layoutForSize(COLS, ROWS, 16);
    const step = SQRT3 * 16;
    for (let hex = 0; hex < COLS * ROWS; hex++) {
      const c = hexCenter(layout, hex);
      for (const n of neighbours(grid, hex)) {
        const d = hexCenter(layout, n);
        expect(Math.hypot(d.x - c.x, d.y - c.y)).toBeCloseTo(step);
      }
    }
    // Pixel distance grows with hex distance along a row.
    expect(hexDistance(grid, 0, 5)).toBe(5);
    expect(hexCenter(layout, 5).x - hexCenter(layout, 0).x).toBeCloseTo(5 * step);
  });

  it('finds the neighbour across each edge', () => {
    const grid = getGrid(COLS, ROWS);
    const layout = layoutForSize(COLS, ROWS, 16);
    for (const hex of [0, 12, 60, 61, COLS * ROWS - 1]) {
      const across = [0, 1, 2, 3, 4, 5]
        .map((k) => edgeNeighbour(layout, hex, k))
        .filter((n): n is number => n !== null)
        .sort((a, b) => a - b);
      expect(across).toEqual([...neighbours(grid, hex)].sort((a, b) => a - b));
    }
    // Edge 0 faces east.
    expect(edgeNeighbour(layout, 12, 0)).toBe(13);
    expect(edgeNeighbour(layout, 10, 0)).toBeNull();
  });

  it('puts corner 0 at the upper right, at the hex radius', () => {
    const c0 = hexCorner({ x: 0, y: 0 }, 10, 0);
    expect(c0.x).toBeCloseTo(SQRT3 * 5);
    expect(c0.y).toBeCloseTo(-5);
    for (const p of hexCorners({ x: 3, y: 4 }, 10)) {
      expect(Math.hypot(p.x - 3, p.y - 4)).toBeCloseTo(10);
    }
  });
});

describe('layout sizing', () => {
  it('measures the field including the odd-row shift', () => {
    const f = fieldSize(COLS, ROWS, 10);
    expect(f.w).toBeCloseTo(SQRT3 * 10 * 11.5);
    expect(f.h).toBeCloseTo(10 * (1.5 * 15 + 0.5));
  });

  it('keeps every hex inside the drawing area', () => {
    for (const size of SIZES) {
      const layout = layoutForSize(COLS, ROWS, size, 5);
      const right = offsetCenter(layout, COLS - 1, 1).x + (SQRT3 / 2) * size;
      const bottom = offsetCenter(layout, 0, ROWS - 1).y + size;
      expect(right).toBeCloseTo(layout.width - 5);
      expect(bottom).toBeCloseTo(layout.height - 5);
      expect(offsetCenter(layout, 0, 0).x - (SQRT3 / 2) * size).toBeCloseTo(5);
      expect(offsetCenter(layout, 0, 0).y - size).toBeCloseTo(5);
    }
  });

  it('fits the width on a phone and the height on a desktop', () => {
    const phone = fitLayout(COLS, ROWS, 358, 900, { pad: 8 });
    expect(phone.width).toBeCloseTo(358);
    expect(phone.height).toBeLessThanOrEqual(900);

    const desktop = fitLayout(COLS, ROWS, 1000, 800, { pad: 8 });
    expect(desktop.height).toBeCloseTo(800);
    expect(desktop.width).toBeLessThanOrEqual(1000);
  });

  it('clamps the hex size', () => {
    expect(fitLayout(COLS, ROWS, 50, 50).size).toBe(10);
    expect(fitLayout(COLS, ROWS, 5000, 5000).size).toBe(60);
    expect(fitLayout(COLS, ROWS, 5000, 5000, { maxSize: 30 }).size).toBe(30);
    expect(fitLayout(COLS, ROWS, Number.NaN, 400).size).toBe(10);
  });
});

describe('alongPath', () => {
  const layout = layoutForSize(COLS, ROWS, 20);

  it('interpolates between hex centres', () => {
    const a = hexCenter(layout, 0);
    const b = hexCenter(layout, 1);
    const c = hexCenter(layout, 2);
    expect(alongPath(layout, [0, 1, 2], 0)).toEqual(a);
    expect(alongPath(layout, [0, 1, 2], 1)).toEqual(c);
    const mid = alongPath(layout, [0, 1, 2], 0.25);
    expect(mid?.x).toBeCloseTo((a.x + b.x) / 2);
    expect(alongPath(layout, [0, 1, 2], 0.5)?.x).toBeCloseTo(b.x);
  });

  it('clamps t and handles short paths', () => {
    expect(alongPath(layout, [], 0.5)).toBeNull();
    expect(alongPath(layout, [4], 0.7)).toEqual(hexCenter(layout, 4));
    expect(alongPath(layout, [0, 1], -1)).toEqual(hexCenter(layout, 0));
    expect(alongPath(layout, [0, 1], 2)).toEqual(hexCenter(layout, 1));
  });
});

describe('labels of the likely directions on the top edge', () => {
  it('start right of their arrows, clear of the event feed toggle', () => {
    expect(topLabelStarts([{ at: 200, width: 50 }], 104, 384)).toEqual([212]);
    expect(topLabelStarts([{ at: 70, width: 50 }], 104, 384)).toEqual([104]);
  });

  it('turn to the left of the arrow near the right end', () => {
    expect(topLabelStarts([{ at: 330, width: 80 }], 104, 384)).toEqual([238]);
  });

  it('never cover each other, for all three directions on a narrow phone', () => {
    const labels = [
      { at: 65, width: 82 },
      { at: 180, width: 38 },
      { at: 295, width: 76 },
    ];
    const starts = topLabelStarts(labels, 104, 354);
    labels.forEach((label, i) => {
      const from = starts[i] ?? 0;
      expect(from).toBeGreaterThanOrEqual(104);
      expect(from + label.width).toBeLessThanOrEqual(354);
      const next = starts[i + 1];
      if (next !== undefined) expect(next).toBeGreaterThan(from + label.width);
    });
  });
});
