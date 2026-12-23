/**
 * FPV scouting on the client (DESIGN.md 6.24): the odds shown before a search
 * and which spot is offered for a hex.
 */
import { describe, expect, it } from 'vitest';
import { rangeText, searchOdds, searcherFor } from '../../src/client/scouting.ts';
import { getGrid, hexIndex, view } from '../../src/core/index.ts';
import { openMap, scenario, type ScenarioSpec } from '../helpers/scenario.ts';

const at = (col: number, row: number): number => hexIndex(getGrid(11, 15), col, row);
const wave = (spec: ScenarioSpec = {}) =>
  view(
    scenario({
      units: [{ kind: 'fpv', at: [5, 9] }],
      queue: [{ kind: 'infantry', sector: 'N' }],
      ...spec,
    }),
  );
/** Open ground with a village, a forest and a river hex around (5, 6). */
const mixed = openMap().map((r, i) => (i === 6 ? '....VFV....' : i === 5 ? '.....~.....' : r));

describe('the odds of a search', () => {
  it('per hex of the area, for infantry; none on a river', () => {
    const odds = searchOdds(wave({ map: mixed }), 1, at(5, 6));
    expect(odds.marker).toBeNull();
    expect(odds.find.get(at(5, 6))).toBe(0.2);
    expect(odds.find.get(at(4, 6))).toBe(0.35);
    expect(odds.find.get(at(5, 7))).toBe(0.5);
    expect(odds.find.has(at(5, 5))).toBe(false);
    expect(odds.find.size).toBe(6);
    expect(odds.findRange).toEqual([0.2, 0.5]);
    expect(odds.hitRange).toEqual([0.55, 0.75]);
    expect(rangeText(odds.findRange)).toBe('20–50%');
    expect(rangeText([0.5, 0.5])).toBe('50%');
  });

  it('not where a game unit or the warehouse stands: no enemy unit hides there', () => {
    const v = wave({
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'outpost', at: [5, 11] },
      ],
    });
    const odds = searchOdds(v, 1, at(5, 12));
    expect(odds.find.has(at(5, 11))).toBe(false);
    expect(odds.find.has(at(5, 13))).toBe(false);
    expect(odds.find.has(at(5, 12))).toBe(true);
  });

  it('for the unit whose last-seen marker is in the area', () => {
    const v = wave({
      turn: 3,
      enemies: [{ kind: 'raider', at: [1, 1], lastSeen: { at: [5, 5], turn: 2 } }],
    });
    const odds = searchOdds(v, 1, at(5, 6));
    expect(odds.marker).toBe('raider');
    expect(odds.findRange).toEqual([0.75, 0.75]);
    expect(searchOdds(v, 1, at(5, 9)).marker).toBeNull();
  });

  it('count only EW trucks in sight, and the spot’s streak bonus', () => {
    const v = (detected: boolean) =>
      wave({
        units: [{ kind: 'fpv', at: [5, 9], dudStreak: 2 }],
        enemies: [{ kind: 'ew', at: [5, 5], detected }],
      });
    expect(searchOdds(v(false), 1, at(5, 6))).toMatchObject({
      findRange: [0.5, 0.5],
      hitRange: [0.9, 0.9],
    });
    expect(searchOdds(v(true), 1, at(5, 6))).toMatchObject({
      findRange: [0.3, 0.3],
      hitRange: [0.55, 0.55],
    });
  });
});

describe('the spot offered for a hex', () => {
  const two: ScenarioSpec = {
    units: [
      { kind: 'fpv', at: [5, 9], stock: 1 },
      { kind: 'fpv', at: [6, 9], stock: 3 },
      { kind: 'outpost', at: [5, 5] },
    ],
  };

  it('the one with the most drones that reaches it, only where nothing is seen', () => {
    expect(searcherFor(wave(two), at(8, 8))).toBe(2);
    expect(searcherFor(wave(two), at(2, 8))).toBe(1);
    // The outpost sees this hex.
    expect(searcherFor(wave(two), at(5, 6))).toBeNull();
    // Out of range.
    expect(searcherFor(wave(two), at(8, 2))).toBeNull();
  });

  it('also on a watched hex with a last-seen marker', () => {
    const v = wave({
      ...two,
      turn: 3,
      enemies: [{ kind: 'infantry', at: [1, 1], lastSeen: { at: [5, 6], turn: 2 } }],
    });
    expect(searcherFor(v, at(5, 6))).toBe(2);
  });

  it('none in planning, without drones or after its launch', () => {
    expect(searcherFor(wave({ ...two, phase: 'planning' }), at(8, 8))).toBeNull();
    const used = wave({ units: [{ kind: 'fpv', at: [5, 9], launches: 1 }] });
    expect(searcherFor(used, at(5, 6))).toBeNull();
    const empty = wave({ units: [{ kind: 'fpv', at: [5, 9], stock: 0 }] });
    expect(searcherFor(empty, at(5, 6))).toBeNull();
  });
});
