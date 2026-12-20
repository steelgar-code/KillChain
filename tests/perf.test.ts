/**
 * Performance guard (original spec, "(v1) improvements": precompute
 * distance fields so waves of 30+ enemies stay fast; DESIGN.md 5.26).
 *
 * The bounds are deliberately generous (typical times are 10 to 20 times
 * lower) so the test only fails on a real regression, e.g. a return to one
 * Dijkstra per enemy step on large maps, not on a slow CI machine.
 */
import { describe, expect, it } from 'vitest';
import { applyWithRandom } from '../src/core/actions.ts';
import type { GameState } from '../src/core/state.ts';
import type { EnemyKind } from '../src/data/index.ts';
import { openMap, scenario, type EnemySpec, type UnitSpec } from './helpers/scenario.ts';

const MIX: readonly EnemyKind[] = ['infantry', 'infantry', 'raider', 'armor', 'aa', 'ew'];

/** `count` enemies of a mixed wave packed into the top rows (2 per hex). */
function wave(count: number, width: number): EnemySpec[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: MIX[i % MIX.length] ?? 'infantry',
    at: [Math.floor(i / 2) % width, Math.floor(i / (2 * width))] as const,
  }));
}

/** Median time (ms) of `runs` successive end turns, after warm-up turns. */
function medianTurnMs(start: GameState, runs: number): number {
  let s = start;
  const turn = (): void => {
    const r = applyWithRandom(s, { type: 'endTurn' }, () => 0.5);
    if (!r.ok) throw new Error(r.reason);
    s = r.state;
  };
  for (let i = 0; i < 2; i++) turn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    turn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] ?? Infinity;
}

const defence = (row: number): UnitSpec[] => [
  { kind: 'outpost', at: [3, row] },
  { kind: 'outpost', at: [7, row] },
  { kind: 'fpv', at: [5, row + 3] },
  { kind: 'recon', at: [2, row + 4] },
];

describe('enemy turn performance', () => {
  it('a 40-enemy turn on the standard 11 x 15 map takes well under 50 ms', () => {
    const rows = openMap();
    rows[7] = '~~=~~~=~~=~';
    const s = scenario({ map: rows, units: defence(9), enemies: wave(40, 11) });
    expect(s.enemies).toHaveLength(40);
    expect(medianTurnMs(s, 7)).toBeLessThan(50);
  });

  it('an 80-enemy turn on a 21 x 29 map stays fast', () => {
    const rows = openMap(21, 29).map((r, i) =>
      i % 5 === 2 ? r.replace(/\./g, (c, j: number) => (j % 3 === 0 ? 'F' : c)) : r,
    );
    rows[14] = Array.from({ length: 21 }, (_, j) => (j % 6 === 3 ? '=' : '~')).join('');
    const s = scenario({ map: rows, units: defence(17), enemies: wave(80, 21) });
    expect(s.enemies).toHaveLength(80);
    expect(medianTurnMs(s, 5)).toBeLessThan(200);
  });
});
