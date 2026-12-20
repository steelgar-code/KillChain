import { describe, expect, it } from 'vitest';
import {
  cubeToOffset,
  getGrid,
  hexCol,
  hexDistance,
  hexesWithin,
  hexIndex,
  hexRow,
  hexToOffset,
  inBounds,
  isHexIndex,
  neighbours,
  offsetDistance,
  offsetToCube,
} from '../src/core/hex.ts';

const grid = getGrid(11, 15);
const at = (c: number, r: number) => hexIndex(grid, c, r);

describe('offset and cube coordinates', () => {
  it('follows the spec formula q = col - (row - (row & 1)) / 2', () => {
    expect(offsetToCube(0, 0)).toEqual({ q: 0, r: 0, s: -0 });
    expect(offsetToCube(3, 1)).toEqual({ q: 3, r: 1, s: -4 });
    expect(offsetToCube(3, 2)).toEqual({ q: 2, r: 2, s: -4 });
    expect(offsetToCube(5, 13)).toEqual({ q: -1, r: 13, s: -12 });
  });

  it('round-trips every hex of the grid', () => {
    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 11; c++) {
        const cube = offsetToCube(c, r);
        expect(cube.q + cube.r + cube.s).toBe(0);
        expect(cubeToOffset(cube)).toEqual({ col: c, row: r });
      }
    }
  });

  it('converts between index and offset', () => {
    expect(at(5, 13)).toBe(13 * 11 + 5);
    expect(hexToOffset(grid, at(5, 13))).toEqual({ col: 5, row: 13 });
    expect(hexCol(grid, at(7, 2))).toBe(7);
    expect(hexRow(grid, at(7, 2))).toBe(2);
    expect(() => hexIndex(grid, 11, 0)).toThrow(RangeError);
    expect(() => hexIndex(grid, 0, -1)).toThrow(RangeError);
  });

  it('checks bounds and index validity', () => {
    expect(inBounds(grid, 0, 0)).toBe(true);
    expect(inBounds(grid, 10, 14)).toBe(true);
    expect(inBounds(grid, 11, 14)).toBe(false);
    expect(inBounds(grid, 1.5, 2)).toBe(false);
    expect(isHexIndex(grid, 0)).toBe(true);
    expect(isHexIndex(grid, 164)).toBe(true);
    expect(isHexIndex(grid, 165)).toBe(false);
    expect(isHexIndex(grid, -1)).toBe(false);
    expect(isHexIndex(grid, 2.5)).toBe(false);
    expect(isHexIndex(grid, '3')).toBe(false);
  });
});

describe('distance', () => {
  it('is 0 to itself and 1 to every neighbour', () => {
    for (let h = 0; h < grid.size; h++) {
      expect(hexDistance(grid, h, h)).toBe(0);
      for (const n of neighbours(grid, h)) {
        expect(hexDistance(grid, h, n)).toBe(1);
      }
    }
  });

  it('matches known distances on odd-row offset layout', () => {
    expect(hexDistance(grid, at(0, 0), at(1, 0))).toBe(1);
    expect(hexDistance(grid, at(0, 0), at(0, 1))).toBe(1);
    expect(hexDistance(grid, at(1, 0), at(0, 1))).toBe(1);
    expect(hexDistance(grid, at(0, 0), at(0, 2))).toBe(2);
    expect(hexDistance(grid, at(5, 13), at(5, 0))).toBe(13);
    expect(hexDistance(grid, at(0, 0), at(10, 0))).toBe(10);
    expect(hexDistance(grid, at(0, 0), at(10, 14))).toBe(17);
    expect(offsetDistance({ col: 2, row: 3 }, { col: 4, row: 6 })).toBe(
      hexDistance(grid, at(2, 3), at(4, 6)),
    );
  });

  it('is symmetric and satisfies the triangle inequality', () => {
    for (let a = 0; a < grid.size; a += 7) {
      for (let b = 0; b < grid.size; b += 5) {
        expect(hexDistance(grid, a, b)).toBe(hexDistance(grid, b, a));
        const c = (a * 3 + b) % grid.size;
        expect(hexDistance(grid, a, b)).toBeLessThanOrEqual(
          hexDistance(grid, a, c) + hexDistance(grid, c, b),
        );
      }
    }
  });
});

describe('neighbours', () => {
  it('gives 6 neighbours in the interior, in E NE NW W SW SE order', () => {
    // Even row: NE and NW are in the column itself and the one to the left.
    expect(neighbours(grid, at(5, 4))).toEqual([
      at(6, 4),
      at(5, 3),
      at(4, 3),
      at(4, 4),
      at(4, 5),
      at(5, 5),
    ]);
    // Odd row: shifted right.
    expect(neighbours(grid, at(5, 5))).toEqual([
      at(6, 5),
      at(6, 4),
      at(5, 4),
      at(4, 5),
      at(5, 6),
      at(6, 6),
    ]);
  });

  it('drops out-of-bounds neighbours at edges and corners', () => {
    expect(neighbours(grid, at(0, 0))).toHaveLength(2);
    expect(neighbours(grid, at(10, 0))).toHaveLength(3);
    expect(neighbours(grid, at(0, 1))).toHaveLength(5);
    expect(neighbours(grid, at(10, 1))).toHaveLength(3);
    expect(neighbours(grid, at(5, 0))).toHaveLength(4);
    expect(neighbours(grid, at(0, 7))).toHaveLength(5);
    expect(neighbours(grid, at(10, 14))).toHaveLength(3);
    expect(neighbours(grid, -1)).toEqual([]);
  });

  it('is symmetric', () => {
    for (let h = 0; h < grid.size; h++) {
      for (const n of neighbours(grid, h)) {
        expect(neighbours(grid, n)).toContain(h);
      }
    }
  });
});

describe('hexesWithin', () => {
  it('returns 1, 7, 19 hexes for radius 0, 1, 2 in the interior', () => {
    expect(hexesWithin(grid, at(5, 7), 0)).toEqual([at(5, 7)]);
    expect(hexesWithin(grid, at(5, 7), 1)).toHaveLength(7);
    expect(hexesWithin(grid, at(5, 7), 2)).toHaveLength(19);
  });

  it('clips at the map edge', () => {
    expect(hexesWithin(grid, at(0, 0), 1)).toHaveLength(3);
    const all = hexesWithin(grid, at(5, 7), 6);
    for (const h of all) {
      expect(hexDistance(grid, at(5, 7), h)).toBeLessThanOrEqual(6);
    }
  });
});

describe('getGrid', () => {
  it('caches per size and supports other sizes', () => {
    expect(getGrid(11, 15)).toBe(grid);
    const small = getGrid(4, 3);
    expect(small.size).toBe(12);
    expect(neighbours(small, 0)).toEqual([1, 4]);
  });

  it('rejects invalid sizes', () => {
    expect(() => getGrid(0, 5)).toThrow();
    expect(() => getGrid(2.5, 5)).toThrow();
  });
});
