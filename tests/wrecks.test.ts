import { describe, expect, it } from 'vitest';
import { view } from '../src/core/view.ts';
import { ALWAYS, NEVER, act, hexOf, scenario } from './helpers/scenario.ts';

describe('marks of destroyed units and trucks (DESIGN.md 6.9)', () => {
  // The raider overruns the FPV spot; the infantry far away keeps the wave going.
  const start = scenario({
    units: [{ kind: 'fpv', at: [5, 6] }],
    enemies: [
      { kind: 'raider', at: [5, 5] },
      { kind: 'infantry', at: [0, 1] },
    ],
  });

  it('burn on the turn after the loss, then stay as wrecks', () => {
    const lost = act(start, { type: 'endTurn' }, NEVER).state;
    const hex = hexOf(start, 5, 6);
    expect(lost.wrecks).toEqual([{ hex, kind: 'fpv', fresh: true }]);
    expect(view(lost).wrecks).toEqual(lost.wrecks);
    const later = act(lost, { type: 'endTurn' }, NEVER).state;
    expect(later.wrecks).toEqual([{ hex, kind: 'fpv', fresh: false }]);
  });

  it('are gone when the wave ends', () => {
    const s = scenario({ enemies: [{ kind: 'aa', at: [5, 3] }] });
    s.wrecks = [{ hex: 40, kind: 'outpost', fresh: true }];
    expect(act(s, { type: 'endTurn' }, NEVER).state).toMatchObject({
      phase: 'planning',
      wrecks: [],
    });
  });

  it('mark destroyed outposts and trucks too, the latest per hex', () => {
    const s = scenario({
      units: [{ kind: 'outpost', at: [5, 6] }],
      trucks: [{ at: [3, 6], status: 'returning' }],
      enemies: [
        { kind: 'armor', at: [5, 5] },
        { kind: 'raider', at: [3, 5] },
      ],
    });
    s.wrecks = [{ hex: hexOf(s, 5, 6), kind: 'fpv', fresh: true }];
    const after = act(s, { type: 'endTurn' }, ALWAYS).state;
    expect(after.wrecks).toContainEqual({ hex: hexOf(s, 5, 6), kind: 'outpost', fresh: true });
    expect(after.wrecks).toContainEqual({ hex: hexOf(s, 3, 6), kind: 'truck', fresh: true });
    expect(after.wrecks).toHaveLength(2);
  });
});
