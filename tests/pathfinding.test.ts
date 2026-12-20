import { describe, expect, it } from 'vitest';
import { getGrid, hexIndex } from '../src/core/hex.ts';
import { truckCostField } from '../src/core/knowledge.ts';
import {
  dijkstra,
  enemyCostField,
  findPath,
  pathCost,
  pathFrom,
  terrainCostField,
} from '../src/core/pathfinding.ts';
import { BASE_RULES, type EnemyKind } from '../src/data/index.ts';
import { hexOf, scenario } from './helpers/scenario.ts';

const rules = BASE_RULES;

describe('dijkstra', () => {
  const grid = getGrid(5, 3);
  const flat = new Float64Array(grid.size).fill(1);

  it('finds the cheapest path, excluding the start', () => {
    const path = findPath(grid, hexIndex(grid, 0, 1), hexIndex(grid, 4, 1), flat);
    expect(path).toHaveLength(4);
    expect(path?.at(-1)).toBe(hexIndex(grid, 4, 1));
    expect(findPath(grid, 3, 3, flat)).toEqual([]);
  });

  it('respects impassable hexes and reports unreachable targets', () => {
    const wall = new Float64Array(flat);
    for (let r = 0; r < 3; r++) wall[hexIndex(grid, 2, r)] = Infinity;
    expect(findPath(grid, hexIndex(grid, 0, 1), hexIndex(grid, 4, 1), wall)).toBeNull();
    const paths = dijkstra(grid, hexIndex(grid, 0, 1), wall);
    expect(paths.dist[hexIndex(grid, 4, 1)]).toBe(Infinity);
    expect(pathFrom(paths, hexIndex(grid, 4, 1))).toBeNull();
  });

  it('detours around expensive hexes when cheaper', () => {
    const costs = new Float64Array(flat);
    costs[hexIndex(grid, 2, 1)] = 10;
    const path = findPath(grid, hexIndex(grid, 0, 1), hexIndex(grid, 4, 1), costs) ?? [];
    expect(path).not.toContain(hexIndex(grid, 2, 1));
    expect(pathCost(path, costs)).toBe(path.length);
  });

  it('is deterministic on ties', () => {
    const a = findPath(grid, 0, grid.size - 1, flat);
    const b = findPath(grid, 0, grid.size - 1, flat);
    expect(a).toEqual(b);
  });

  it('returns distances from the source', () => {
    const { dist, prev } = dijkstra(grid, 0, flat);
    expect(dist[0]).toBe(0);
    expect(prev[0]).toBe(-1);
    expect(dist[1]).toBe(1);
  });
});

describe('terrain move costs', () => {
  const terrain = ['field', 'forest', 'ruins', 'river', 'ford', 'village'] as const;

  it('foot: 1, 1, 1, impassable, 1.5, 1', () => {
    expect([...terrainCostField(terrain, rules, 'foot')]).toEqual([1, 1, 1, Infinity, 1.5, 1]);
  });

  it('vehicle: 1, 2, 1.5, impassable, 1.5, 1', () => {
    expect([...terrainCostField(terrain, rules, 'vehicle')]).toEqual([1, 2, 1.5, Infinity, 1.5, 1]);
  });
});

describe('enemy path cost: move + pref + w * danger + avoid', () => {
  const map = ['. F R ~ = V', '. . . . . .', '. . . . . .', '. . . . . .', '. . . . . .'];

  it('infantry pays +0.6 off forest and ruins', () => {
    const s = scenario({ map });
    const f = enemyCostField(s, rules, getGrid(6, 5), 'infantry');
    expect(f[hexOf(s, 0, 0)]).toBeCloseTo(1.6);
    expect(f[hexOf(s, 1, 0)]).toBe(1);
    expect(f[hexOf(s, 2, 0)]).toBe(1);
    expect(f[hexOf(s, 3, 0)]).toBe(Infinity);
    expect(f[hexOf(s, 4, 0)]).toBeCloseTo(2.1);
    expect(f[hexOf(s, 5, 0)]).toBeCloseTo(1.6);
  });

  it('vehicles use vehicle costs without preference', () => {
    const s = scenario({ map });
    const f = enemyCostField(s, rules, getGrid(6, 5), 'raider');
    expect([...f.slice(0, 6)]).toEqual([1, 2, 1.5, Infinity, 1.5, 1]);
  });

  it.each<[EnemyKind, number]>([
    ['infantry', 1.0],
    ['raider', 0.6],
    ['armor', 0.3],
    ['aa', 0.8],
    ['ew', 0.8],
  ])('weights danger memory for %s by %d', (kind, weight) => {
    const s = scenario({ map, danger: [[0, 2, 5]] });
    const base = enemyCostField(scenario({ map }), rules, getGrid(6, 5), kind);
    const f = enemyCostField(s, rules, getGrid(6, 5), kind);
    const h = hexOf(s, 0, 2);
    expect((f[h] ?? 0) - (base[h] ?? 0)).toBeCloseTo(5 * weight);
  });

  it('adds +3 per revealed outpost within 1 hex, except for armor', () => {
    const units = [
      { kind: 'outpost', at: [2, 2], revealed: true },
      { kind: 'outpost', at: [3, 2], revealed: true },
      { kind: 'outpost', at: [0, 4], revealed: false },
    ] as const;
    const s = scenario({ map, units: [...units] });
    const grid = getGrid(6, 5);
    const raider = enemyCostField(s, rules, grid, 'raider');
    // (2,1) on an odd row is adjacent to both (2,2) and (3,2).
    expect(raider[hexOf(s, 2, 1)]).toBe(1 + 3 + 3);
    expect(raider[hexOf(s, 1, 2)]).toBe(1 + 3);
    expect(raider[hexOf(s, 2, 2)]).toBe(1 + 3 + 3);
    expect(raider[hexOf(s, 5, 2)]).toBe(1);
    // An unrevealed outpost is unknown to the enemy.
    expect(raider[hexOf(s, 1, 4)]).toBe(1);
    const armor = enemyCostField(s, rules, grid, 'armor');
    expect(armor[hexOf(s, 2, 1)]).toBe(1);
  });

  it('makes infantry prefer a forest lane', () => {
    const s = scenario({
      map: ['. . . . .', 'F . . . .', 'F . . . .', 'F . . . .', '. . . . .'],
    });
    const grid = getGrid(5, 5);
    const path = findPath(
      grid,
      hexOf(s, 0, 0),
      hexOf(s, 0, 4),
      enemyCostField(s, rules, grid, 'infantry'),
    );
    expect(path).toEqual([hexOf(s, 0, 1), hexOf(s, 0, 2), hexOf(s, 0, 3), hexOf(s, 0, 4)]);
    const raiderPath = findPath(
      grid,
      hexOf(s, 0, 0),
      hexOf(s, 0, 4),
      enemyCostField(s, rules, grid, 'raider'),
    );
    expect(raiderPath).not.toContain(hexOf(s, 0, 2));
  });
});

describe('truck route cost (DESIGN.md 2.4)', () => {
  const map = ['. . . . . .', '. F R = . .', '. . . . . .', '. . . . . .', '. . ~ . . .'];

  it('uses vehicle terrain costs; river is impassable', () => {
    const s = scenario({ map });
    const f = truckCostField(s, rules, getGrid(6, 5));
    expect(f[hexOf(s, 1, 1)]).toBe(2);
    expect(f[hexOf(s, 2, 1)]).toBe(1.5);
    expect(f[hexOf(s, 3, 1)]).toBe(1.5);
    expect(f[hexOf(s, 2, 4)]).toBe(Infinity);
  });

  it('blocks detected enemies and adds +3 once next to them', () => {
    const s = scenario({
      map,
      enemies: [
        { kind: 'infantry', at: [2, 2], detected: true },
        { kind: 'infantry', at: [4, 2], detected: true },
      ],
    });
    const f = truckCostField(s, rules, getGrid(6, 5));
    expect(f[hexOf(s, 2, 2)]).toBe(Infinity);
    expect(f[hexOf(s, 4, 2)]).toBe(Infinity);
    expect(f[hexOf(s, 1, 2)]).toBe(4);
    // (3,2) is next to both enemies: still +3 only once.
    expect(f[hexOf(s, 3, 2)]).toBe(4);
    expect(f[hexOf(s, 0, 0)]).toBe(1);
  });

  it('adds +1.5 on last-seen markers and ignores undetected enemies', () => {
    const s = scenario({
      map,
      turn: 5,
      enemies: [
        { kind: 'raider', at: [5, 0], detected: false, lastSeen: { at: [4, 3], turn: 4 } },
        { kind: 'raider', at: [0, 3], detected: false, lastSeen: { at: [1, 3], turn: 2 } },
      ],
    });
    const f = truckCostField(s, rules, getGrid(6, 5));
    expect(f[hexOf(s, 4, 3)]).toBe(2.5);
    // The marker from turn 2 is 3 turns old and has faded.
    expect(f[hexOf(s, 1, 3)]).toBe(1);
    // Real positions of undetected enemies are not known.
    expect(f[hexOf(s, 5, 0)]).toBe(1);
    expect(f[hexOf(s, 0, 3)]).toBe(1);
  });
});
