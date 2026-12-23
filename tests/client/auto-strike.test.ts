/**
 * Auto-strike (src/client/auto-strike.ts, DESIGN.md 6.22): which strike comes
 * next, and which enemy units could reach the warehouse on their next move.
 */
import { describe, expect, it } from 'vitest';
import {
  autoTargets,
  nextAutoStrike,
  nextMoveReach,
  warehouseThreats,
} from '../../src/client/auto-strike.ts';
import { getGrid, hexIndex, view, type PlayerView } from '../../src/core/index.ts';
import type { EnemyKind } from '../../src/data/index.ts';
import { openMap, scenario, type At, type ScenarioSpec } from '../helpers/scenario.ts';

/** The view of a wave with one more enemy unit to come. */
function wave(spec: ScenarioSpec): PlayerView {
  return view(scenario({ queue: [{ kind: 'infantry', sector: 'N' }], ...spec }));
}

const seen = (kind: EnemyKind, at: At) => ({ kind, at, detected: true });
const hexAt = (col: number, row: number): number => hexIndex(getGrid(11, 15), col, row);

/** The enemy unit's kind in the next strike. */
function nextKind(v: PlayerView, last: number | null = null): EnemyKind | undefined {
  const id = nextAutoStrike(v, last)?.enemyId;
  return v.enemies.find((e) => e.id === id)?.kind;
}

describe('auto-strike: the order of the targets', () => {
  const all = [
    seen('infantry', [5, 5]),
    seen('aa', [4, 6]),
    seen('raider', [6, 7]),
    seen('ew', [5, 6]),
  ];

  it('EW truck, then who can reach a game unit, then AA team, then the rest', () => {
    let left = [...all];
    const order: (EnemyKind | undefined)[] = [];
    while (left.length > 0) {
      const v = wave({ units: [{ kind: 'fpv', at: [5, 9] }], enemies: left });
      expect(autoTargets(v)).toHaveLength(left.length);
      const kind = nextKind(v);
      order.push(kind);
      left = left.filter((e) => e.kind !== kind);
    }
    expect(order).toEqual(['ew', 'raider', 'aa', 'infantry']);
  });

  it('stays on the target it struck last until that is destroyed', () => {
    const v = wave({ units: [{ kind: 'fpv', at: [5, 9] }], enemies: all });
    const infantry = v.enemies.find((e) => e.kind === 'infantry');
    expect(nextKind(v, infantry?.id ?? null)).toBe('infantry');
    expect(nextKind(v, 999)).toBe('ew');
  });

  it('strikes spotted enemy units in reach only: no mines, no hidden outposts, no planning', () => {
    const quiet = wave({
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'fpv', at: [5, 8], stock: 0 },
        { kind: 'outpost', at: [2, 3] },
      ],
      enemies: [seen('infantry', [2, 2]), { kind: 'infantry', at: [5, 7] }],
      mines: [{ at: [5, 7], revealed: true }],
    });
    expect(autoTargets(quiet)).toEqual([]);
    expect(nextAutoStrike(quiet, null)).toBeNull();
    const planning = wave({ phase: 'planning', units: [{ kind: 'fpv', at: [5, 9] }] });
    expect(nextAutoStrike(planning, null)).toBeNull();
    expect(warehouseThreats(planning)).toEqual([]);
  });
});

describe('auto-strike: the FPV spot', () => {
  it('the one with the fewest other targets, then the most drones', () => {
    // Spot 1 reaches both enemy units, spots 2 and 3 only the raider.
    const v = wave({
      units: [
        { kind: 'fpv', at: [5, 9], stock: 4 },
        { kind: 'fpv', at: [2, 9], stock: 1 },
        { kind: 'fpv', at: [2, 8], stock: 3 },
      ],
      enemies: [seen('raider', [4, 7]), seen('infantry', [8, 7])],
    });
    expect(v.enemies.map((e) => [...e.strikers].sort())).toEqual([[1, 2, 3], [1]]);
    expect(nextAutoStrike(v, null)).toEqual({ unitId: 3, enemyId: v.enemies[0]?.id });
  });
});

describe('who can reach the warehouse next', () => {
  // The warehouse of the 11 x 15 test map is at (5, 13).
  const threats = (spec: ScenarioSpec): EnemyKind[] =>
    warehouseThreats(wave(spec)).map((e) => e.kind);

  it('counts the move points an enemy unit may have saved', () => {
    expect(threats({ enemies: [seen('infantry', [5, 11])] })).toEqual(['infantry']);
    expect(threats({ enemies: [seen('infantry', [5, 10])] })).toEqual([]);
    expect(threats({ enemies: [seen('raider', [5, 10])] })).toEqual(['raider']);
  });

  it('not units that do no damage, nor any the player does not see', () => {
    expect(threats({ enemies: [seen('aa', [5, 12]), { kind: 'raider', at: [5, 11] }] })).toEqual(
      [],
    );
  });

  it('a firing outpost stops ground units next to it, a quiet one blocks only its hex', () => {
    const near = (holdFire: boolean): ScenarioSpec => ({
      units: [{ kind: 'outpost', at: [4, 12], holdFire }],
      enemies: [seen('infantry', [5, 12])],
    });
    expect(threats(near(true))).toEqual(['infantry']);
    expect(threats(near(false))).toEqual([]);
  });

  it('a river without a crossing is in the way', () => {
    const map = openMap().map((row, i) => (i === 9 ? '~'.repeat(11) : row));
    const v = wave({ map, enemies: [seen('raider', [5, 8])] });
    const enemy = v.enemies[0];
    if (!enemy) throw new Error('no enemy unit in view');
    const reach = nextMoveReach(v, enemy);
    expect(reach.has(hexAt(5, 7))).toBe(true);
    expect(reach.has(hexAt(5, 9))).toBe(false);
    expect(reach.has(hexAt(5, 10))).toBe(false);
    expect(reach.has(enemy.hex)).toBe(false);
  });
});
