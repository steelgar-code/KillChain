import { describe, expect, it } from 'vitest';
import { goalFor, goalTargetFor, isPinned, moveEnemies } from '../src/core/ai.ts';
import { createCtx, type Ctx } from '../src/core/context.ts';
import { getGrid, hexDistance } from '../src/core/hex.ts';
import { enemyCostField, findPath } from '../src/core/pathfinding.ts';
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
});

describe('goal selection (original spec; DESIGN.md 2.7)', () => {
  it('infantry heads for the warehouse', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 5] }],
      enemies: [{ kind: 'infantry', at: [5, 3] }],
    });
    for (const e of s.enemies) expect(goalFor(s, BASE_RULES, grid, e)).toBe(s.map.warehouse);
  });

  it('AA teams and EW trucks escort the nearest infantry within 6 (DESIGN.md 5.24)', () => {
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
        { kind: 'aa', at: [7, 3] },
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

  it('raids villages for 3 turns', () => {
    const rows = openMap();
    rows[4] = '.....V.....';
    rows[3] = '...........';
    const ctx = move({
      map: rows,
      enemies: [{ kind: 'raider', at: [5, 2] }],
      // A recon wing beside the village lures the raider through it.
      units: [{ kind: 'recon', at: [5, 5] }],
    });
    expect(ctx.s.raided[hexOf(ctx.s, 5, 4)]).toBe(3);
    expect(eventsOf(ctx.events, 'villageRaided')[0]).toMatchObject({
      hex: hexOf(ctx.s, 5, 4),
      turns: 3,
      enemyKind: 'raider',
    });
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
          uav: { status: 'flying', center: hexOf(base, 5, 4), turnsLeft: 6, taskedTurn: null },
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
