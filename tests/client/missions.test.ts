import { describe, expect, it } from 'vitest';
import { view } from '../../src/core/index.ts';
import { nextArea, nextAreaMark, reconWing } from '../../src/client/missions.ts';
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
