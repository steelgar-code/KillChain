import { describe, expect, it } from 'vitest';
import { view } from '../../src/core/index.ts';
import { nextArea, nextAreaMark, reconWing } from '../../src/client/missions.ts';
import { hexCenter, layoutForSize } from '../../src/client/render/layout.ts';
import { drawPlannedUavAreas, drawPointArea } from '../../src/client/render/overlays.ts';
import { scenario } from '../helpers/scenario.ts';

/** One wing with a mission that launches by itself. */
function wingIn(phase: 'planning' | 'wave') {
  const state = scenario({
    units: [{ kind: 'recon', at: [5, 11], uav: { status: 'ready' }, mission: [[5, 7]] }],
    enemies: [{ kind: 'infantry', at: [5, 1] }],
  });
  const v = view({ ...state, phase });
  const id = v.units[0]?.id ?? -1;
  const wing = reconWing(v, id);
  if (!wing) throw new Error('no wing');
  return { v, wing };
}

describe('nextAreaMark', () => {
  it('shows no next area of a mission during planning', () => {
    const { v, wing } = wingIn('planning');
    expect(nextAreaMark(v, wing, null)).toBeNull();
  });

  it('shows a small mark during a wave', () => {
    const { v, wing } = wingIn('wave');
    expect(nextArea(wing)).not.toBeNull();
    expect(nextAreaMark(v, wing, null)).toBe('small');
  });

  it('shows the full area of the selected wing and of an order in both phases', () => {
    for (const phase of ['planning', 'wave'] as const) {
      const { v, wing } = wingIn(phase);
      expect(nextAreaMark(v, wing, wing.id)).toBe('full');
      const ordered = { ...wing, order: { kind: 'launch' as const, hex: 60 } };
      expect(nextAreaMark(v, ordered, null)).toBe('full');
    }
  });
});

describe('the circle while mission points are chosen (DESIGN.md 6.21)', () => {
  /** A canvas context that only notes the centres of the circles drawn. */
  function recorder() {
    const circles: { x: number; y: number }[] = [];
    const arc = (x: number, y: number): void => {
      circles.push({ x, y });
    };
    const own = new Map<string | symbol, unknown>([['arc', arc]]);
    const ctx = new Proxy({} as CanvasRenderingContext2D, {
      get: (_, name) => own.get(name) ?? (() => undefined),
      set: (_, name, value) => {
        own.set(name, value);
        return true;
      },
    });
    return { ctx, circles };
  }

  it('follows the last point, and the next area is not drawn', () => {
    const { v, wing } = wingIn('planning');
    const layout = layoutForSize(v.width, v.height, 20);
    for (const mission of [[60], [60, 82], [60, 82, 49]]) {
      const { ctx, circles } = recorder();
      drawPlannedUavAreas(ctx, layout, v, new Set(), wing.id, true);
      expect(circles).toEqual([]);
      drawPointArea(ctx, layout, v, { ...wing, mission });
      const { x, y } = hexCenter(layout, mission.at(-1) ?? -1);
      expect(circles).toEqual([{ x, y }]);
    }
  });

  it('is not there without a point', () => {
    const { v, wing } = wingIn('planning');
    const { ctx, circles } = recorder();
    drawPointArea(ctx, layoutForSize(v.width, v.height, 20), v, { ...wing, mission: [] });
    expect(circles).toEqual([]);
  });
});
