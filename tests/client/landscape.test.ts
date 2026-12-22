import { describe, expect, it } from 'vitest';
import { newGame, view } from '../../src/core/index.ts';
import {
  addHull,
  hexAt,
  makeNoise,
  riverRuns,
  type RiverRun,
} from '../../src/client/render/landscape.ts';
import { edgeNeighbour, layoutForSize, pixelToHex } from '../../src/client/render/layout.ts';
import type { Point } from '../../src/client/render/layout.ts';

const v = view(newGame('landscape-1'));
const layout = layoutForSize(v.width, v.height, 1, 0);

describe('the ground', () => {
  it('finds the hex under a point, also beyond the border of the map', () => {
    for (let i = 0; i < 400; i++) {
      // Off the corners, where three hexes are equally near.
      const x = ((i * 37) % 200) / 10 - 0.487;
      const y = ((i * 53) % 230) / 10 - 0.491;
      const hex = pixelToHex(layout, layout.originX + x, layout.originY + y);
      if (hex !== null) expect(hexAt(v.width, v.height, x, y)).toBe(hex);
    }
    expect(hexAt(v.width, v.height, -9, -9)).toBe(0);
    expect(hexAt(v.width, v.height, 99, 99)).toBe(v.width * v.height - 1);
  });

  it('varies smoothly and the same way for the same seed', () => {
    const [a, b, other] = [makeNoise(5), makeNoise(5), makeNoise(6)];
    let differs = false;
    for (let i = 0; i < 200; i++) {
      const [x, y] = [i * 0.31 - 20, i * 0.17 - 9];
      const n = a(x, y);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      expect(b(x, y)).toBe(n);
      expect(Math.abs(a(x + 0.01, y) - n)).toBeLessThan(0.03);
      differs ||= other(x, y) !== n;
    }
    expect(differs).toBe(true);
  });
});

describe('the river', () => {
  const wet = v.terrain.flatMap((t, h) => (t === 'river' || t === 'ford' ? [h] : []));
  const ends = (r: RiverRun): Point[] => [r.a, r.b];
  const near = (p: Point, q: Point): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 1e-9;

  it('joins the curves of neighbouring water hexes without a gap or a bend', () => {
    let joints = 0;
    for (const h of wet) {
      const runs = riverRuns(layout, v.terrain, h, 7);
      for (let k = 0; k < 6; k++) {
        const n = edgeNeighbour(layout, h, k);
        if (n === null || !wet.includes(n)) continue;
        const theirs = riverRuns(layout, v.terrain, n, 7);
        const mine = runs[0];
        const other = theirs[0];
        if (!mine || !other) throw new Error('no run');
        // Both leave towards the middle between their own points.
        const joint = { x: (mine.mid.x + other.mid.x) / 2, y: (mine.mid.y + other.mid.y) / 2 };
        expect(runs.some((r) => ends(r).some((p) => near(p, joint)))).toBe(true);
        expect(theirs.some((r) => ends(r).some((p) => near(p, joint)))).toBe(true);
        joints++;
      }
    }
    expect(joints).toBeGreaterThan(10);
  });

  it('puts the run with the widest span first, for the bridge', () => {
    for (const h of wet) {
      const spans = riverRuns(layout, v.terrain, h, 7).map((r) =>
        Math.hypot(r.a.x - r.b.x, r.a.y - r.b.y),
      );
      expect(spans).toEqual([...spans].sort((a, b) => b - a));
    }
  });
});

it('draws the outline of a shadow the same way round whatever the order of its points', () => {
  const outline = (pts: Point[]): Point[] => {
    const out: Point[] = [];
    const add = (x: number, y: number): void => void out.push({ x, y });
    addHull({ moveTo: add, lineTo: add, closePath: () => undefined }, pts);
    return out;
  };
  const square = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 2 },
    { x: 0, y: 2 },
    { x: 1, y: 1 },
  ];
  expect(outline(square)).toHaveLength(4);
  expect(outline([...square].reverse())).toEqual(outline(square));
});
