import { describe, expect, it } from 'vitest';
import { getGrid, hexIndex } from '../src/core/hex.ts';
import { truckCostField } from '../src/core/knowledge.ts';
import {
  descend,
  descentPath,
  dijkstra,
  distanceField,
  enemyCostField,
  findPath,
  pathCost,
  pathFrom,
  pathSteps,
  terrainCostField,
  withinWalk,
} from '../src/core/pathfinding.ts';
import { botRandom } from './helpers/bots.ts';
import { BASE_RULES, type EnemyKind } from '../src/data/index.ts';
import { hexOf, openMap, scenario } from './helpers/scenario.ts';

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

describe('distance fields (DESIGN.md 5.26)', () => {
  const grid = getGrid(9, 7);

  /** A random cost field with some impassable hexes. */
  function randomCosts(seed: number): Float64Array {
    const random = botRandom(seed);
    const f = new Float64Array(grid.size);
    for (let h = 0; h < grid.size; h++) {
      f[h] = random() < 0.15 ? Infinity : 1 + Math.floor(random() * 4) * 0.5;
    }
    return f;
  }

  it('gives every hex its cheapest cost to the goal (same as forward Dijkstra)', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const cost = randomCosts(seed);
      const goal = (seed * 7) % grid.size;
      cost[goal] = 1;
      const dist = distanceField(grid, goal, cost);
      expect(dist[goal]).toBe(0);
      for (let from = 0; from < grid.size; from++) {
        const forward = dijkstra(grid, from, cost, goal).dist[goal] ?? Infinity;
        expect(dist[from]).toBeCloseTo(forward, 9);
      }
    }
  });

  it('descending the field follows a cheapest path to the goal', () => {
    for (let seed = 20; seed < 32; seed++) {
      const cost = randomCosts(seed);
      const goal = (seed * 11) % grid.size;
      cost[goal] = 1;
      const dist = distanceField(grid, goal, cost);
      for (let from = 0; from < grid.size; from += 3) {
        const path = descentPath(grid, from, cost, dist);
        const best = findPath(grid, from, goal, cost);
        if (from === goal || best === null) {
          expect(path).toEqual([]);
          continue;
        }
        expect(path.at(-1)).toBe(goal);
        expect(pathCost(path, cost)).toBeCloseTo(pathCost(best, cost), 9);
      }
    }
  });

  it('has no next step at the goal or when the goal is unreachable', () => {
    const flat = new Float64Array(grid.size).fill(1);
    const dist = distanceField(grid, 0, flat);
    expect(descend(grid, 0, flat, dist)).toBeNull();
    const walled = new Float64Array(flat);
    for (const h of grid.neighbours[0] ?? []) walled[h] = Infinity;
    const cut = distanceField(grid, 0, walled);
    expect(cut[grid.size - 1]).toBe(Infinity);
    expect(descend(grid, grid.size - 1, walled, cut)).toBeNull();
    expect(descentPath(grid, grid.size - 1, walled, cut)).toEqual([]);
  });

  it('an impassable goal cannot be reached', () => {
    const cost = new Float64Array(grid.size).fill(1);
    cost[10] = Infinity;
    const dist = distanceField(grid, 10, cost);
    expect(dist[11]).toBe(Infinity);
    expect(dist[10]).toBe(0);
  });

  it('breaks ties toward the lowest hex index', () => {
    const flat = new Float64Array(grid.size).fill(1);
    const goal = hexIndex(grid, 4, 4);
    const from = hexIndex(grid, 4, 2);
    // Both (3,3) and (4,3) are one step from the goal: the lower index wins.
    const next = descend(grid, from, flat, distanceField(grid, goal, flat));
    expect(next).toBe(hexIndex(grid, 3, 3));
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

describe('walk lengths (DESIGN.md 5.29)', () => {
  // A river across row 6 with a single ford at its east end.
  const map = openMap().map((r, row) => (row === 6 ? '~~~~~~~~~~=' : r));
  const s = scenario({ map });
  const g = getGrid(11, 15);
  const cost = terrainCostField(s.map.terrain, BASE_RULES, 'foot');
  const from = hexOf(s, 5, 4);

  it('counts the steps of the cheapest path', () => {
    const paths = dijkstra(g, from, cost);
    expect(pathSteps(paths, from)).toBe(0);
    expect(pathSteps(paths, hexOf(s, 5, 5))).toBe(1);
    const across = hexOf(s, 5, 8);
    const steps = pathSteps(paths, across);
    expect(steps).toBe(findPath(g, from, across, cost)?.length);
    expect(steps).toBeGreaterThan(6);
    expect(pathSteps(paths, across, 6)).toBe(Infinity);
    expect(pathSteps(paths, hexOf(s, 3, 6))).toBe(Infinity); // river
  });

  it('keeps only candidates within range by road, in order', () => {
    const near = { id: 1, hex: hexOf(s, 3, 4) };
    const acrossRiver = { id: 2, hex: hexOf(s, 5, 8) };
    const far = { id: 3, hex: hexOf(s, 5, 14) };
    expect(withinWalk(g, from, [acrossRiver, near, far], 6, cost)).toEqual([near]);
    expect(withinWalk(g, from, [far], 6, cost)).toEqual([]);
  });
});
