import { describe, expect, it } from 'vitest';
import { goalFor, goalTargetFor, isPinned, moveEnemies } from '../src/core/ai.ts';
import { createCtx, type Ctx } from '../src/core/context.ts';
import { newGame } from '../src/core/game.ts';
import { getGrid, hexDistance } from '../src/core/hex.ts';
import { enemyCostField, findPath } from '../src/core/pathfinding.ts';
import { rngFrom, seedToState, stateRandom } from '../src/core/rng.ts';
import type { GameState } from '../src/core/state.ts';
import { BASE_RULES, type Rules } from '../src/data/index.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  openMap,
  scenario,
  type ScenarioSpec,
} from './helpers/scenario.ts';

const grid = getGrid(11, 15);

function move(spec: ScenarioSpec, rules?: Rules): Ctx {
  const base = createCtx(scenario(spec), NEVER);
  const ctx: Ctx = rules ? { ...base, rules } : base;
  moveEnemies(ctx);
  return ctx;
}

const forestMap = (): string[] => openMap().map((r) => r.replace(/\./g, 'F'));

describe('hunter oscillation (simulator finding)', () => {
  it('ignores a target that is within 6 hexes in a line but far by road', () => {
    const map = openMap().map((r, row) => (row === 6 ? '~'.repeat(11) : r));
    const s = scenario({
      map,
      units: [{ kind: 'fpv', at: [5, 8] }],
      enemies: [{ kind: 'raider', at: [5, 3] }],
    });
    const raider = s.enemies[0];
    if (!raider) throw new Error('no raider');
    const cost = enemyCostField(s, BASE_RULES, grid, 'raider');
    expect(goalFor(s, BASE_RULES, grid, raider)).toBe(hexOf(s, 5, 8));
    expect(goalFor(s, BASE_RULES, grid, raider, cost)).toBe(s.map.warehouse);
  });

  it('a raider does not walk back and forth between two hexes (DESIGN.md 6.30)', () => {
    // Simulator game "ci-107": from (5,3) its way led over (6,3), from there
    // the other FPV spot looked better and led it back, every turn.
    const s = scenario({
      map: [
        '...........',
        '...........',
        'F..........',
        'FFF....FF..',
        'FFF..FFFVF.',
        'RF...FFFR..',
        '~=~~~=~~=..',
        '........=~~',
        'R...FRR....',
        'R.FFFF.V...',
        '..FFFFF....',
        '...F......V',
        '...........',
        'V..........',
        '...........',
      ],
      units: [
        { kind: 'outpost', at: [4, 10], revealed: true },
        { kind: 'outpost', at: [4, 9], revealed: true },
        { kind: 'fpv', at: [3, 9] },
        { kind: 'outpost', at: [3, 8], revealed: true },
        { kind: 'outpost', at: [5, 10], revealed: true },
        { kind: 'fpv', at: [6, 10] },
        { kind: 'outpost', at: [4, 8] },
      ],
      enemies: [{ kind: 'raider', at: [5, 3] }],
      danger: [
        [1, 5, 0.425],
        [2, 5, 0.425],
        [3, 5, 0.78625],
        [4, 5, 0.36124999999999996],
        [5, 5, 0.36124999999999996],
        [1, 6, 0.425],
        [2, 6, 1.275],
        [3, 6, 1.63625],
        [4, 6, 1.5087499999999998],
        [5, 6, 1.4449999999999998],
        [6, 6, 0.7224999999999999],
        [7, 6, 0.36124999999999996],
        [0, 7, 0.85],
        [1, 7, 1.7],
        [2, 7, 3.3362499999999997],
        [3, 7, 2.3587499999999997],
        [4, 7, 3.315],
        [5, 7, 2.52875],
        [6, 7, 1.80625],
        [7, 7, 0.36124999999999996],
        [0, 8, 0.425],
        [1, 8, 1.7],
        [2, 8, 2.91125],
        [3, 8, 2.4225],
        [4, 8, 2.5925],
        [5, 8, 3.2512499999999998],
        [6, 8, 4.1125],
        [7, 8, 1.9449999999999998],
        [8, 8, 0.86125],
        [0, 9, 1.275],
        [1, 9, 3.3362499999999997],
        [2, 9, 2.78375],
        [3, 9, 2.65625],
        [4, 9, 2.5925],
        [5, 9, 4.9624999999999995],
        [6, 9, 4.5175],
        [7, 9, 2.6475],
        [8, 9, 0.5],
        [0, 10, 0.425],
        [1, 10, 1.63625],
        [2, 10, 2.3587499999999997],
        [3, 10, 2.5925],
        [4, 10, 1.87],
        [5, 10, 4.00625],
        [6, 10, 5.495],
        [7, 10, 5.422499999999999],
        [8, 10, 1.925],
        [9, 10, 0.5],
        [0, 11, 0.425],
        [1, 11, 0.78625],
        [2, 11, 1.9337499999999999],
        [3, 11, 2.3587499999999997],
        [4, 11, 3.2725],
        [5, 11, 5.11125],
        [6, 11, 6.61125],
        [7, 11, 4.125],
        [8, 11, 1.85],
        [2, 12, 0.78625],
        [3, 12, 2.06125],
        [4, 12, 3.3362499999999997],
        [5, 12, 3.9],
        [6, 12, 4.9],
        [7, 12, 5.475],
        [8, 12, 3.7],
        [9, 12, 0.925],
        [1, 13, 0.425],
        [2, 13, 1.7],
        [3, 13, 3.8249999999999997],
        [4, 13, 4.75],
        [5, 13, 4.975],
        [6, 13, 5.55],
        [7, 13, 6.475],
        [8, 13, 2.775],
        [9, 13, 0.925],
        [2, 14, 0.425],
        [3, 14, 1.7],
        [4, 14, 3.05],
        [5, 14, 3.2],
        [6, 14, 4.35],
        [7, 14, 4.275],
        [8, 14, 3.275],
        [9, 14, 0.925],
      ],
    });
    const ctx = createCtx(s, NEVER);
    const raider = ctx.s.enemies[0];
    if (!raider) throw new Error('no raider');
    const held = (): boolean => isPinned(ctx.s, BASE_RULES, grid, raider);
    // It may turn round once, when it picks a target; never twice for the same one.
    const visited = [`${raider.hex} for ${raider.targetId}`];
    while (!held() && visited.length < 20) {
      moveEnemies(ctx);
      const now = `${raider.hex} for ${raider.targetId}`;
      expect(visited).not.toContain(now);
      visited.push(now);
    }
    // It ends in front of the outposts that guard the FPV spots.
    expect(held()).toBe(true);
  });

  it('keeps its target when another one comes closer, until it is gone', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [2, 6] },
        { kind: 'fpv', at: [8, 9] },
      ],
      enemies: [{ kind: 'raider', at: [2, 2] }],
    });
    const [raider] = s.enemies;
    const [near, far] = s.units;
    if (!raider || !near || !far) throw new Error('incomplete scenario');
    const cost = enemyCostField(s, BASE_RULES, grid, 'raider');
    expect(goalFor(s, BASE_RULES, grid, raider, cost)).toBe(near.hex);
    raider.targetId = far.id;
    expect(goalFor(s, BASE_RULES, grid, raider, cost)).toBe(far.hex);
    s.units.pop();
    expect(goalFor(s, BASE_RULES, grid, raider, cost)).toBe(near.hex);
  });

  it('on random maps no raider ever comes back to where it was', () => {
    for (let seed = 0; seed < 300; seed++) {
      const s = newGame(`hunt-${seed}`, {});
      const rng = rngFrom(stateRandom({ rng: seedToState(`units-${seed}`) }));
      const pick = (n: number): number => rng.intBetween(0, n - 1);
      const base = scenario({
        units: Array.from({ length: 7 }, (_, i) => ({
          kind: i < 3 ? ('fpv' as const) : ('outpost' as const),
          at: [pick(11), 5 + pick(6)] as const,
          ...(i < 3 ? {} : { revealed: true, holdFire: true }),
        })),
        enemies: [{ kind: 'raider', at: [pick(11), pick(3)] }],
        danger: Array.from({ length: 20 }, () => [pick(11), 3 + pick(9), 1 + pick(5)] as const),
      });
      const ctx = createCtx({ ...base, map: s.map }, NEVER);
      const seen = new Set<string>();
      for (let turn = 0; turn < 60 && ctx.s.enemies.length > 0; turn++) {
        moveEnemies(ctx);
        const e = ctx.s.enemies[0];
        // Held by a firing outpost: the fight decides, not the way.
        if (!e || isPinned(ctx.s, BASE_RULES, grid, e)) break;
        const key = JSON.stringify([
          e.hex,
          e.bank,
          ctx.s.units.map((u) => [u.id, 'hp' in u ? u.hp : 0]),
        ]);
        expect(seen.has(key), `hunt-${seed} repeats at ${e.hex}`).toBe(false);
        seen.add(key);
      }
    }
  });
});

describe('walk rule for escorts and sappers (DESIGN.md 5.29)', () => {
  // A river across row 6 with a single ford at its east end, or none.
  const map = openMap().map((r, row) => (row === 6 ? '~~~~~~~~~~=' : r));

  it('an escort ignores a leader that is close in a line but out of reach by road', () => {
    const s = scenario({
      map: map.map((r) => r.replace('=', '~')),
      enemies: [
        { kind: 'aa', at: [5, 4] },
        { kind: 'infantry', at: [5, 8] },
      ],
    });
    const aa = s.enemies[0];
    if (!aa) throw new Error('no aa');
    const cost = enemyCostField(s, BASE_RULES, grid, 'aa');
    expect(goalFor(s, BASE_RULES, grid, aa)).toBe(hexOf(s, 5, 8));
    expect(goalFor(s, BASE_RULES, grid, aa, cost)).toBe(s.map.warehouse);
  });

  it('a sapper ignores a truck hex that is close in a line but far by road', () => {
    const s = scenario({
      map,
      enemies: [{ kind: 'sapper', at: [5, 4] }],
      truckTraffic: [[5, 8, 1]],
    });
    const sapper = s.enemies[0];
    if (!sapper) throw new Error('no sapper');
    const cost = enemyCostField(s, BASE_RULES, grid, 'sapper');
    expect(goalFor(s, BASE_RULES, grid, sapper)).toBe(hexOf(s, 5, 8));
    expect(goalFor(s, BASE_RULES, grid, sapper, cost)).toBe(s.map.warehouse);
  });
});

describe('goal selection (original spec; DESIGN.md 2.7)', () => {
  it('infantry heads for the warehouse', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [5, 6] }, // 3 hexes away
        { kind: 'outpost', at: [5, 4], holdFire: true }, // not a target
      ],
      enemies: [{ kind: 'infantry', at: [5, 3] }],
    });
    for (const e of s.enemies) expect(goalFor(s, BASE_RULES, grid, e)).toBe(s.map.warehouse);
  });

  it('AA teams and EW trucks escort the nearest infantry within 12 (DESIGN.md 5.24)', () => {
    const s = scenario({
      enemies: [
        { kind: 'infantry', at: [2, 3] }, // id 2
        { kind: 'infantry', at: [8, 3] }, // id 3
        { kind: 'raider', at: [5, 4] }, // id 4: not a leader
        { kind: 'aa', at: [5, 3] }, // id 5: 3 from both infantry
        { kind: 'ew', at: [7, 3] }, // id 6
      ],
    });
    const [, , , aa, ew] = s.enemies;
    if (!aa || !ew) throw new Error('missing enemies');
    // A tie goes to the lowest id.
    expect(goalTargetFor(s, BASE_RULES, grid, aa)).toEqual({
      hex: hexOf(s, 2, 3),
      stopWithin: 1,
    });
    expect(goalTargetFor(s, BASE_RULES, grid, ew)).toEqual({
      hex: hexOf(s, 8, 3),
      stopWithin: 1,
    });
    // Without infantry in range, escorts fall back to the warehouse.
    s.enemies = s.enemies.filter((e) => e.kind !== 'infantry');
    expect(goalTargetFor(s, BASE_RULES, grid, aa)).toEqual({
      hex: s.map.warehouse,
      stopWithin: 0,
    });
    const far = scenario({
      enemies: [
        { kind: 'infantry', at: [0, 0] },
        { kind: 'aa', at: [10, 12] },
      ],
    });
    const farAa = far.enemies[1];
    if (!farAa) throw new Error('no aa');
    expect(goalFor(far, BASE_RULES, grid, farAa)).toBe(far.map.warehouse);
  });

  it('a raider hunts the nearest FPV spot, recon wing or truck in transit within 6', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'recon', at: [5, 7] },
        { kind: 'outpost', at: [4, 3], revealed: true },
      ],
      trucks: [{ at: [8, 5], status: 'returning' }],
      enemies: [{ kind: 'raider', at: [5, 3] }],
    });
    const raider = s.enemies[0];
    if (!raider) throw new Error('no raider');
    // Distances: recon 4, truck 4 (tie: lower id, the recon), FPV 6, outpost ignored.
    expect(goalFor(s, BASE_RULES, grid, raider)).toBe(hexOf(s, 5, 7));
    s.units = s.units.filter((u) => u.kind !== 'recon');
    expect(goalFor(s, BASE_RULES, grid, raider)).toBe(hexOf(s, 8, 5));
    s.trucks = [];
    expect(goalFor(s, BASE_RULES, grid, raider)).toBe(hexOf(s, 5, 9));
    s.units = s.units.filter((u) => u.kind !== 'fpv');
    expect(goalFor(s, BASE_RULES, grid, raider)).toBe(s.map.warehouse);
  });

  it('a raider ignores targets beyond 6 hexes and idle trucks at the warehouse', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 10] }],
      enemies: [{ kind: 'raider', at: [5, 3] }],
    });
    const raider = s.enemies[0];
    if (!raider) throw new Error('no raider');
    expect(goalFor(s, BASE_RULES, grid, raider)).toBe(s.map.warehouse);
    const near = scenario({ enemies: [{ kind: 'raider', at: [5, 9] }] });
    const r2 = near.enemies[0];
    if (!r2) throw new Error('no raider');
    expect(near.trucks[0]?.status).toBe('idle');
    expect(goalFor(near, BASE_RULES, grid, r2)).toBe(near.map.warehouse);
  });

  it('armor hunts the nearest revealed outpost within 6, else the warehouse', () => {
    const s = scenario({
      units: [
        { kind: 'outpost', at: [5, 5], revealed: false },
        { kind: 'outpost', at: [7, 7], revealed: true },
        { kind: 'fpv', at: [5, 4] },
      ],
      enemies: [{ kind: 'armor', at: [5, 3] }],
    });
    const armor = s.enemies[0];
    if (!armor) throw new Error('no armor');
    expect(goalFor(s, BASE_RULES, grid, armor)).toBe(hexOf(s, 7, 7));
    const hidden = scenario({
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [{ kind: 'armor', at: [5, 3] }],
    });
    const a2 = hidden.enemies[0];
    if (!a2) throw new Error('no armor');
    expect(goalFor(hidden, BASE_RULES, grid, a2)).toBe(hidden.map.warehouse);
  });
});

describe('movement and the move-point bank', () => {
  it('infantry moves 1 hex per turn toward the warehouse', () => {
    const ctx = move({ enemies: [{ kind: 'infantry', at: [5, 3] }] });
    const e = ctx.s.enemies[0];
    expect(e?.bank).toBe(0);
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(1);
    expect(e?.hex).not.toBe(hexOf(ctx.s, 5, 3));
  });

  it('a raider moves 2 hexes per turn on open ground', () => {
    const ctx = move({ enemies: [{ kind: 'raider', at: [5, 1] }] });
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(2);
  });

  it('a vehicle with 1 move point moves every other turn through forest', () => {
    let s = scenario({
      map: forestMap(),
      enemies: [{ kind: 'ew', at: [5, 1] }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const moved: number[] = [];
    for (let turn = 0; turn < 6; turn++) {
      const ctx = createCtx(s, NEVER);
      moveEnemies(ctx);
      moved.push(eventsOf(ctx.events, 'enemyMoved').length);
      s = ctx.s;
    }
    expect(moved).toEqual([0, 1, 0, 1, 0, 1]);
  });

  it('caps the bank at move points + 1', () => {
    const blocked = move({
      enemies: [{ kind: 'infantry', at: [0, 0], bank: 2 }],
      map: ['. ~', '~ ~', ...openMap(2, 2)],
    });
    expect(blocked.s.enemies[0]?.bank).toBe(2);
    const raider = move({ enemies: [{ kind: 'raider', at: [5, 1], bank: 1 }] });
    expect(eventsOf(raider.events, 'enemyMoved')).toHaveLength(3);
  });

  it('takes at most 4 steps per turn', () => {
    const fast: Rules = {
      ...BASE_RULES,
      enemies: { ...BASE_RULES.enemies, raider: { ...BASE_RULES.enemies.raider, movePoints: 10 } },
    };
    const ctx = move({ enemies: [{ kind: 'raider', at: [5, 1] }] }, fast);
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(4);
    expect(ctx.s.enemies[0]?.bank).toBe(6);
  });

  it('pays ford and ruin costs from the bank', () => {
    const ctx = move({
      map: ['. . .', '= = =', '= = =', '. . .', '. . .'],
      enemies: [{ kind: 'infantry', at: [1, 0] }],
    });
    // Ford costs 1.5: infantry with 1 move point waits a turn.
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(0);
    expect(ctx.s.enemies[0]?.bank).toBe(1);
  });

  it('avoids hexes with danger memory', () => {
    const lanes = ['. . . . .', '. . . . .', '. . . . .', '. . . . .', '. . . . .'];
    const s = scenario({ map: lanes, enemies: [{ kind: 'infantry', at: [2, 0] }] });
    const g = getGrid(5, 5);
    const target = s.map.warehouse;
    const plain = findPath(g, hexOf(s, 2, 0), target, enemyCostField(s, BASE_RULES, g, 'infantry'));
    const first = plain?.[0];
    if (first === undefined) throw new Error('no path');
    s.danger[first] = 5;
    const avoided = findPath(
      g,
      hexOf(s, 2, 0),
      target,
      enemyCostField(s, BASE_RULES, g, 'infantry'),
    );
    expect(avoided?.[0]).not.toBe(first);
  });
});

describe('escorts (spec "(v1) improvements"; DESIGN.md 5.24)', () => {
  /** Runs `turns` enemy movement steps and returns the state after each. */
  const run = (spec: ScenarioSpec, turns: number) => {
    let ctx = createCtx(scenario(spec), NEVER);
    const states = [];
    for (let t = 0; t < turns; t++) {
      moveEnemies(ctx);
      states.push(ctx.s);
      ctx = createCtx(ctx.s, NEVER);
    }
    return states;
  };

  it('an AA team trails its infantry 1 to 2 hexes behind, never in its hex', () => {
    const states = run(
      {
        enemies: [
          { kind: 'aa', at: [5, 1] }, // moves first, so it waits for the infantry
          { kind: 'infantry', at: [5, 2] },
        ],
      },
      8,
    );
    for (const s of states) {
      const [aa, inf] = s.enemies;
      if (!aa || !inf) throw new Error('missing enemies');
      const d = hexDistance(grid, aa.hex, inf.hex);
      expect(d).toBeGreaterThanOrEqual(1);
      expect(d).toBeLessThanOrEqual(2);
      // Behind = farther from the warehouse than its leader.
      expect(hexDistance(grid, aa.hex, s.map.warehouse)).toBeGreaterThan(
        hexDistance(grid, inf.hex, s.map.warehouse),
      );
    }
    // It did follow (it is not still at its start).
    expect(states.at(-1)?.enemies[0]?.hex).not.toBe(hexOf(states[0] ?? scenario(), 5, 1));
  });

  it('an escort next to its leader waits while the leader is pinned', () => {
    const states = run(
      {
        units: [{ kind: 'outpost', at: [5, 6] }],
        enemies: [
          { kind: 'infantry', at: [5, 5] }, // pinned by the outpost
          { kind: 'ew', at: [5, 4] },
        ],
      },
      3,
    );
    for (const s of states) expect(s.enemies[1]?.hex).toBe(hexOf(s, 5, 4));
  });

  it('with its leader gone, an escort heads for the warehouse', () => {
    const [s] = run({ enemies: [{ kind: 'aa', at: [5, 3] }] }, 1);
    const aa = s?.enemies[0];
    if (!s || !aa) throw new Error('no aa');
    expect(hexDistance(grid, aa.hex, s.map.warehouse)).toBe(
      hexDistance(grid, hexOf(s, 5, 3), s.map.warehouse) - 1,
    );
  });
});

describe('escorts keep one leader each (DESIGN.md 6.10)', () => {
  const targets = (ctx: { s: GameState }): (number | null)[] =>
    ctx.s.enemies.map((e) => e.targetId);

  it('follows armor too, with at most one AA team and one EW truck per leader', () => {
    const ctx = move({
      enemies: [
        { kind: 'armor', at: [5, 5] }, // id 2
        { kind: 'infantry', at: [1, 5] }, // id 3
        { kind: 'aa', at: [5, 3] }, // id 4: the nearest leader is the armor
        { kind: 'aa', at: [6, 3] }, // id 5: the armor is taken
        { kind: 'ew', at: [6, 2] }, // id 6: another kind may share it
        { kind: 'aa', at: [7, 2] }, // id 7: no leader is free
      ],
    });
    expect(targets(ctx)).toEqual([null, null, 2, 3, 2, null]);
  });

  it('keeps its leader when another one comes closer, until the leader is destroyed', () => {
    const first = move({
      enemies: [
        { kind: 'infantry', at: [5, 5] }, // id 2
        { kind: 'aa', at: [5, 3] }, // id 3
      ],
    });
    const s = first.s;
    const aa = s.enemies[1];
    const infantry = s.enemies[0];
    if (!aa || !infantry) throw new Error('missing enemies');
    expect(aa.targetId).toBe(2);
    s.enemies.push({ ...infantry, id: 40, kind: 'armor', hex: aa.hex, targetId: null });
    expect(goalFor(s, BASE_RULES, grid, aa)).toBe(infantry.hex);
    s.enemies = s.enemies.filter((e) => e.id !== 2);
    expect(goalFor(s, BASE_RULES, grid, aa)).toBe(aa.hex);
  });
});

describe('infantry goes for nearby game units (DESIGN.md 6.10)', () => {
  const goal = (spec: ScenarioSpec, targetId: number | null = null): number => {
    const s = scenario(spec);
    const e = s.enemies[0];
    if (!e) throw new Error('no enemy');
    e.targetId = targetId;
    const cost = enemyCostField(s, BASE_RULES, grid, e.kind);
    return goalFor(s, BASE_RULES, grid, e, cost);
  };
  const s0 = scenario();

  it.each(['fpv', 'recon'] as const)('locks on to a %s within 2 steps on its way', (kind) => {
    const enemies = [{ kind: 'infantry', at: [5, 5] }] as const;
    expect(goal({ units: [{ kind, at: [5, 7] }], enemies })).toBe(hexOf(s0, 5, 7));
    expect(goal({ units: [{ kind, at: [5, 8] }], enemies })).toBe(s0.map.warehouse);
  });

  it('ignores one that would cost more than 3 extra steps', () => {
    // Two hexes behind it: 2 steps there and 2 back.
    const units = [{ kind: 'fpv', at: [5, 3] }] as const;
    expect(goal({ units, enemies: [{ kind: 'infantry', at: [5, 5] }] })).toBe(s0.map.warehouse);
    expect(goal({ units, enemies: [{ kind: 'infantry', at: [5, 4] }] })).toBe(hexOf(s0, 5, 3));
  });

  it('keeps a target up to 4 hexes away, then lets go', () => {
    const units = [{ kind: 'fpv', at: [5, 4] }] as const;
    expect(goal({ units, enemies: [{ kind: 'infantry', at: [5, 8] }] }, 1)).toBe(hexOf(s0, 5, 4));
    expect(goal({ units, enemies: [{ kind: 'infantry', at: [5, 9] }] }, 1)).toBe(s0.map.warehouse);
  });

  it('lets go of a target it can no longer reach', () => {
    const map = openMap().map((r, row) => (row === 6 ? '~'.repeat(11) : r));
    const units = [{ kind: 'fpv', at: [5, 7] }] as const;
    const spec: ScenarioSpec = { map, units, enemies: [{ kind: 'infantry', at: [5, 5] }] };
    expect(goal(spec, 1)).toBe(s0.map.warehouse);
  });

  it('overruns it and then heads on for the warehouse', () => {
    const ctx = move({
      units: [{ kind: 'fpv', at: [5, 6] }],
      enemies: [{ kind: 'infantry', at: [5, 5] }],
    });
    expect(eventsOf(ctx.events, 'unitOverrun')).toHaveLength(1);
    const e = ctx.s.enemies[0];
    if (!e) throw new Error('no enemy');
    expect(goalFor(ctx.s, BASE_RULES, grid, e)).toBe(ctx.s.map.warehouse);
  });

  it('raiders and armor do not lock on', () => {
    expect(BASE_RULES.enemies.raider.goal.kind).toBe('hunt');
    expect(BASE_RULES.enemies.armor.goal.kind).toBe('hunt');
  });
});

describe('no permanent stalls (simulator finding; DESIGN.md 5.30)', () => {
  /** A one-hex-wide corridor down column 5 to the warehouse at (5, 13). */
  const corridor = openMap().map((r) => `${'~'.repeat(5)}${r[5] ?? '.'}${'~'.repeat(5)}`);
  const maxPerHex = (s: GameState): number => {
    const n = new Map<number, number>();
    for (const e of s.enemies) n.set(e.hex, (n.get(e.hex) ?? 0) + 1);
    return Math.max(0, ...n.values());
  };

  it('a leader swaps places with an escort waiting on its next hex', () => {
    const ctx = move({
      map: corridor,
      enemies: [
        { kind: 'infantry', at: [5, 5] }, // id 2
        { kind: 'aa', at: [5, 6] }, // id 3, waiting ahead of its leader
        { kind: 'ew', at: [5, 6] }, // id 4
      ],
    });
    expect(eventsOf(ctx.events, 'enemyMoved')).toEqual([
      expect.objectContaining({ enemyId: 2, from: hexOf(ctx.s, 5, 5), to: hexOf(ctx.s, 5, 6) }),
      expect.objectContaining({ enemyId: 3, from: hexOf(ctx.s, 5, 6), to: hexOf(ctx.s, 5, 5) }),
    ]);
    expect(ctx.s.enemies.map((e) => e.hex)).toEqual([
      hexOf(ctx.s, 5, 6),
      hexOf(ctx.s, 5, 5),
      hexOf(ctx.s, 5, 6),
    ]);
    // Making way costs the escort nothing.
    expect(ctx.s.enemies[1]?.bank).toBe(1);
  });

  it('escorts never stall their leader: it reaches the warehouse', () => {
    let s = scenario({
      map: corridor,
      enemies: [
        { kind: 'infantry', at: [5, 5] },
        { kind: 'aa', at: [5, 6] },
        { kind: 'ew', at: [5, 6] },
      ],
    });
    let hit = false;
    for (let t = 0; t < 12 && !hit; t++) {
      const ctx = createCtx(s, NEVER);
      moveEnemies(ctx);
      hit = eventsOf(ctx.events, 'warehouseHit').some((e) => e.enemyKind === 'infantry');
      s = ctx.s;
      expect(maxPerHex(s)).toBeLessThanOrEqual(BASE_RULES.ai.maxEnemiesPerHex);
    }
    expect(hit).toBe(true);
  });

  it('armor waits behind other armor, but shares a hex with another kind (DESIGN.md 6.26)', () => {
    const follow = (kind: 'armor' | 'infantry'): Ctx =>
      move({
        map: corridor,
        // Whatever stands on (5, 6) is pinned by the outpost.
        units: [{ kind: 'outpost', at: [5, 7] }],
        enemies: [
          { kind: 'armor', at: [5, 5] },
          { kind, at: [5, 6] },
        ],
      });
    const behind = follow('armor');
    expect(behind.s.enemies.map((e) => e.hex)).toEqual([
      hexOf(behind.s, 5, 5),
      hexOf(behind.s, 5, 6),
    ]);
    const beside = follow('infantry');
    expect(beside.s.enemies[0]?.hex).toBe(hexOf(beside.s, 5, 6));
  });

  it('an escort makes way for armor only where no other armor is', () => {
    const swap = (kind: 'armor' | 'infantry'): Ctx =>
      move({
        map: corridor,
        enemies: [
          { kind: 'armor', at: [5, 5] }, // id 2
          { kind, at: [5, 6] }, // id 3
          { kind: 'aa', at: [5, 6] }, // id 4, waiting for its leader
        ],
      });
    const moved = (ctx: Ctx): number[] => eventsOf(ctx.events, 'enemyMoved').map((e) => e.enemyId);
    expect(moved(swap('infantry')).slice(0, 2)).toEqual([2, 4]);
    expect(moved(swap('armor'))).not.toContain(2);
  });

  it('two pairs meeting head-on pass each other', () => {
    const ctx = move({
      map: corridor,
      units: [{ kind: 'fpv', at: [5, 2] }],
      enemies: [
        { kind: 'infantry', at: [5, 5] }, // id 3, heading south to the warehouse
        { kind: 'infantry', at: [5, 5] }, // id 4
        { kind: 'raider', at: [5, 6] }, // id 5, hunting the FPV spot to the north
        { kind: 'raider', at: [5, 6] }, // id 6
      ],
    });
    const [i1, i2, r1, r2] = ctx.s.enemies;
    expect([i1?.hex, i2?.hex]).toEqual([hexOf(ctx.s, 5, 6), hexOf(ctx.s, 5, 6)]);
    for (const r of [r1, r2]) {
      expect(Math.floor((r?.hex ?? 0) / 11)).toBeLessThan(5);
    }
    expect(maxPerHex(ctx.s)).toBeLessThanOrEqual(2);
  });

  it('enemies that would move on anyway do not make way', () => {
    // Two infantry queue behind two others that are blocked further ahead:
    // nobody swaps, everyone waits for the front to clear.
    const ctx = move({
      map: corridor,
      units: [{ kind: 'outpost', at: [5, 9], holdFire: true }],
      enemies: [
        { kind: 'infantry', at: [5, 7] },
        { kind: 'infantry', at: [5, 7] },
        { kind: 'infantry', at: [5, 6] },
        { kind: 'infantry', at: [5, 6] },
        { kind: 'infantry', at: [5, 8] },
        { kind: 'infantry', at: [5, 8] },
      ],
    });
    // The front pair bumps the outpost; the pairs behind cannot move up.
    expect(ctx.s.enemies.slice(2, 4).map((e) => e.hex)).toEqual([
      hexOf(ctx.s, 5, 6),
      hexOf(ctx.s, 5, 6),
    ]);
    expect(maxPerHex(ctx.s)).toBeLessThanOrEqual(2);
  });
});

describe('stacking, pinning and bumping', () => {
  it('a hex holding 2 enemies blocks the step', () => {
    const s = scenario({ enemies: [{ kind: 'infantry', at: [5, 8] }] });
    const path = findPath(
      grid,
      hexOf(s, 5, 8),
      s.map.warehouse,
      enemyCostField(s, BASE_RULES, grid, 'infantry'),
    );
    const next = path?.[0];
    if (next === undefined) throw new Error('no path');
    const nc = next % 11;
    const nr = Math.floor(next / 11);
    const ctx = move({
      enemies: [
        { kind: 'infantry', at: [5, 8] },
        { kind: 'infantry', at: [nc, nr] },
        { kind: 'infantry', at: [nc, nr] },
      ],
      // Pin the blockers so they stay put.
      units: [{ kind: 'outpost', at: [nc, nr + 1] }],
    });
    expect(ctx.s.enemies[0]?.hex).toBe(hexOf(s, 5, 8));
    expect(ctx.s.enemies[0]?.bank).toBe(1);
  });

  it('a pinned enemy does not move or gain move points', () => {
    const ctx = move({
      units: [{ kind: 'outpost', at: [5, 6] }],
      enemies: [{ kind: 'raider', at: [5, 5], bank: 0 }],
    });
    expect(ctx.s.enemies[0]).toMatchObject({ hex: hexOf(ctx.s, 5, 5), bank: 0 });
    expect(isPinned(ctx.s, BASE_RULES, grid, ctx.s.enemies[0] ?? ({} as never))).toBe(true);
  });

  it('an enemy stops when it steps next to a firing outpost', () => {
    const ctx = move({
      units: [{ kind: 'outpost', at: [5, 4] }],
      enemies: [{ kind: 'raider', at: [5, 1] }],
    });
    const raider = ctx.s.enemies[0];
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(2);
    expect(raider && isPinned(ctx.s, BASE_RULES, grid, raider)).toBe(true);
    expect(raider?.bank).toBe(0);
  });

  it('enemies walk past an outpost holding fire', () => {
    const ctx = move({
      units: [{ kind: 'outpost', at: [4, 2], holdFire: true }],
      enemies: [{ kind: 'raider', at: [5, 1] }],
    });
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(2);
    expect(ctx.s.units[0]).toMatchObject({ holdFire: true, revealed: false });
  });

  it('bumping into a hidden outpost reveals it, switches it to firing and stops the enemy', () => {
    const s = scenario({ enemies: [{ kind: 'raider', at: [5, 8] }] });
    const path = findPath(
      grid,
      hexOf(s, 5, 8),
      s.map.warehouse,
      enemyCostField(s, BASE_RULES, grid, 'raider'),
    );
    const next = path?.[0];
    if (next === undefined) throw new Error('no path');
    const ctx = move({
      units: [{ kind: 'outpost', at: [next % 11, Math.floor(next / 11)], holdFire: true }],
      enemies: [{ kind: 'raider', at: [5, 8] }],
    });
    expect(ctx.s.enemies[0]).toMatchObject({ hex: hexOf(s, 5, 8), bank: 0 });
    expect(ctx.s.units[0]).toMatchObject({ holdFire: false, revealed: true });
    expect(ctx.events.map((e) => e.type)).toEqual([
      'outpostBumped',
      'outpostRevealed',
      'holdFireToggled',
    ]);
  });

  it('armor seeks a revealed outpost and bumps into it, pinned from then on', () => {
    const ctx = move({
      units: [{ kind: 'outpost', at: [5, 5], revealed: true, holdFire: true }],
      enemies: [{ kind: 'armor', at: [5, 4], bank: 1 }],
    });
    expect(eventsOf(ctx.events, 'outpostBumped')).toHaveLength(1);
    expect(ctx.s.units[0]).toMatchObject({ holdFire: false });
    const armor = ctx.s.enemies[0];
    expect(armor && isPinned(ctx.s, BASE_RULES, grid, armor)).toBe(true);
  });
});

describe('entering hexes', () => {
  it('the warehouse takes a hit and the enemy is removed', () => {
    const ctx = move({ enemies: [{ kind: 'infantry', at: [5, 12] }] });
    expect(ctx.s.enemies).toHaveLength(0);
    expect(ctx.s.warehouseHits).toBe(2);
    expect(eventsOf(ctx.events, 'warehouseHit')[0]).toMatchObject({
      hex: ctx.s.map.warehouse,
      enemyKind: 'infantry',
      hitsLeft: 2,
    });
  });

  it('overruns FPV spots and recon wings, and the enemy keeps moving', () => {
    const ctx = move({
      units: [
        { kind: 'fpv', at: [5, 3] },
        { kind: 'recon', at: [9, 9] },
      ],
      enemies: [{ kind: 'raider', at: [5, 1] }],
    });
    expect(ctx.s.units.map((u) => u.kind)).toEqual(['recon']);
    expect(eventsOf(ctx.events, 'unitOverrun')[0]).toMatchObject({
      unitKind: 'fpv',
      hex: hexOf(ctx.s, 5, 3),
      enemyKind: 'raider',
    });
    expect(ctx.s.stats.unitsLost).toBe(1);
  });

  it('destroys trucks in transit it runs into, but not trucks at the warehouse', () => {
    const ctx = move({
      trucks: [{ at: [5, 3], status: 'returning', cargo: 1 }, {}],
      enemies: [
        { kind: 'raider', at: [5, 1] },
        { kind: 'infantry', at: [5, 12] },
      ],
    });
    expect(ctx.s.trucks).toHaveLength(1);
    expect(ctx.s.trucks[0]?.hex).toBe(ctx.s.map.warehouse);
    expect(eventsOf(ctx.events, 'truckOverrun')[0]).toMatchObject({
      hex: hexOf(ctx.s, 5, 3),
      cargoLost: 1,
    });
    expect(ctx.s.stats.trucksLost).toBe(1);
  });

  it('walks through villages without raiding them (DESIGN.md 6.1)', () => {
    const rows = openMap();
    rows[4] = '.....V.....';
    rows[3] = '...........';
    const ctx = move({
      map: rows,
      enemies: [{ kind: 'raider', at: [5, 2] }],
      // A recon wing beside the village lures the raider through it.
      units: [{ kind: 'recon', at: [5, 5] }],
    });
    const steps = eventsOf(ctx.events, 'enemyMoved').map((e) => e.to);
    expect(steps).toContain(hexOf(ctx.s, 5, 4));
    expect(ctx.events.map((e) => e.type)).not.toContain('villageRaided');
    expect(ctx.s.supply).toBe(30);
  });
});

describe('turn order', () => {
  it('AA fires before enemies move: a UAV out of range at the start of the turn is safe', () => {
    const base = scenario();
    let s = scenario({
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          uav: { status: 'flying', center: hexOf(base, 5, 4), turnsLeft: 6 },
        },
      ],
      enemies: [{ kind: 'aa', at: [5, 0] }],
      queue: [{ kind: 'infantry', sector: 'W' }],
    });
    const r1 = act(s, { type: 'endTurn' }, ALWAYS);
    expect(eventsOf(r1.events, 'uavDown')).toHaveLength(0);
    s = r1.state;
    // Now within 3 hexes: the next AA fire step downs it.
    const r2 = act(s, { type: 'endTurn' }, ALWAYS);
    expect(eventsOf(r2.events, 'uavDown')).toHaveLength(1);
  });
});
