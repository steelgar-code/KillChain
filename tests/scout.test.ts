/**
 * Scout drones (original spec, "Enemy units" and "Detection and fog of war",
 * (v1); DESIGN.md 5.27).
 */
import { describe, expect, it } from 'vitest';
import { goalTargetFor, moveEnemies } from '../src/core/ai.ts';
import { outpostCombat } from '../src/core/combat.ts';
import { createCtx, type Ctx } from '../src/core/context.ts';
import { runDetection } from '../src/core/detection.ts';
import { visibleEvents } from '../src/core/events.ts';
import { getGrid, hexDistance } from '../src/core/hex.ts';
import { truckCostField } from '../src/core/knowledge.ts';
import { moveTrucks, plannedRoute } from '../src/core/logistics.ts';
import { MovePlanner } from '../src/core/planner.ts';
import { groundEnemiesAt } from '../src/core/queries.ts';
import { exitHex, isLeaving, revealAround, sweepTargetHex } from '../src/core/scout.ts';
import type { GameState } from '../src/core/state.ts';
import { spawnEnemies } from '../src/core/waves.ts';
import { BASE_RULES, ENEMY_KINDS } from '../src/data/index.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  openMap,
  scenario,
  scripted,
  type ScenarioSpec,
  type UnitSpec,
} from './helpers/scenario.ts';

const grid = getGrid(11, 15);
const SCOUT = BASE_RULES.enemies.scout;

function move(spec: ScenarioSpec): Ctx {
  const ctx = createCtx(scenario(spec), NEVER);
  moveEnemies(ctx);
  return ctx;
}

/** The first step a scout at (col, row) takes toward its goal. */
function firstStep(s: GameState, col: number, row: number): readonly [number, number] {
  const ctx = createCtx(s, NEVER);
  const scout = s.enemies.find((e) => e.hex === hexOf(s, col, row));
  if (!scout) throw new Error('no scout');
  const goal = goalTargetFor(s, BASE_RULES, grid, scout);
  const next = new MovePlanner(ctx).nextStep('scout', scout.hex, goal.hex);
  if (next === null) throw new Error('no step');
  return [next % 11, Math.floor(next / 11)];
}

describe('scout drone data', () => {
  it('is registered with HP 1, 3 move points, letter S, flying and harmless', () => {
    expect(ENEMY_KINDS).toContain('scout');
    expect(SCOUT).toMatchObject({
      letter: 'S',
      maxHp: 1,
      movePoints: 3,
      damage: 0,
      movement: 'air',
      revealer: { radius: 2 },
      goal: { kind: 'sweep', targets: ['fpv', 'recon'] },
      antiAir: null,
      jammer: null,
    });
    // Flying costs 1 on every terrain, river included.
    for (const t of Object.values(BASE_RULES.terrain)) expect(t.moveCost.air).toBe(1);
  });
});

describe('scout movement (DESIGN.md 5.27)', () => {
  it('flies 3 hexes a turn, over forest and river alike', () => {
    const rows = openMap().map((r) => r.replace(/\./g, 'F'));
    rows[3] = '~'.repeat(11);
    const ctx = move({ map: rows, enemies: [{ kind: 'scout', at: [5, 1] }] });
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(3);
    const scout = ctx.s.enemies[0];
    expect(scout && Math.floor(scout.hex / 11)).toBe(4);
    expect(scout?.bank).toBe(0);
  });

  it('banks up to 4 points and then takes 4 steps', () => {
    const ctx = move({ enemies: [{ kind: 'scout', at: [5, 1], bank: 1 }] });
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(4);
  });

  it('ignores the stacking limit and does not count for it', () => {
    const base = scenario({ enemies: [{ kind: 'scout', at: [5, 1] }] });
    const [c, r] = firstStep(base, 5, 1);
    const ctx = move({
      units: [{ kind: 'outpost', at: [c, r + 1] }], // pins the two infantry
      enemies: [
        { kind: 'scout', at: [5, 1] },
        { kind: 'infantry', at: [c, r] },
        { kind: 'infantry', at: [c, r] },
      ],
    });
    expect(eventsOf(ctx.events, 'enemyMoved').filter((e) => e.enemyKind === 'scout')).toHaveLength(
      3,
    );
    const s = scenario({
      enemies: [
        { kind: 'scout', at: [4, 4] },
        { kind: 'scout', at: [4, 4] },
        { kind: 'infantry', at: [4, 4] },
      ],
    });
    expect(groundEnemiesAt(s, BASE_RULES, hexOf(s, 4, 4))).toHaveLength(1);
  });

  it('is never pinned, flies over outposts without bumping, and outposts ignore it', () => {
    const ctx = move({
      units: [{ kind: 'outpost', at: [5, 3], holdFire: true }],
      enemies: [{ kind: 'scout', at: [5, 2] }],
    });
    expect(eventsOf(ctx.events, 'outpostBumped')).toHaveLength(0);
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(3);
    const combat = createCtx(
      scenario({
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [{ kind: 'scout', at: [5, 6] }],
      }),
      ALWAYS,
    );
    outpostCombat(combat);
    expect(combat.events).toEqual([]);
    expect(combat.s.enemies).toHaveLength(1);
  });

  it('never damages anything: units, trucks and the warehouse are safe', () => {
    const rows = openMap();
    rows[11] = 'V'.repeat(11); // villages are plain terrain (DESIGN.md 6.1)
    let s = scenario({
      map: rows,
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'recon', at: [5, 10] },
      ],
      // A wall of trucks, too.
      trucks: Array.from({ length: 11 }, (_, c) => ({
        at: [c, 12] as const,
        status: 'returning' as const,
      })),
      enemies: [{ kind: 'scout', at: [5, 7] }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const types: string[] = [];
    const visited: number[] = [];
    for (let t = 0; t < 4; t++) {
      const ctx = createCtx(s, NEVER);
      moveEnemies(ctx);
      types.push(...ctx.events.map((e) => e.type));
      visited.push(...eventsOf(ctx.events, 'enemyMoved').map((e) => e.to));
      s = ctx.s;
    }
    const rowsVisited = visited.map((h) => Math.floor(h / 11));
    expect(visited).toEqual(
      expect.arrayContaining([hexOf(s, 5, 9), hexOf(s, 5, 10), s.map.warehouse]),
    );
    expect(rowsVisited).toEqual(expect.arrayContaining([11, 12]));
    for (const t of ['unitOverrun', 'truckOverrun', 'warehouseHit']) {
      expect(types).not.toContain(t);
    }
    expect(s.units).toHaveLength(2);
    expect(s.trucks).toHaveLength(11);
    expect(s.warehouseHits).toBe(3);
    expect(s.enemies[0]?.swept).toEqual([hexOf(s, 5, 9), hexOf(s, 5, 10), s.map.warehouse]);
  });
});

describe('scout reveals outposts (spec "(v1)")', () => {
  it('reveals every outpost within 2 hexes of each hex it enters, holding fire or not', () => {
    const ctx = move({
      units: [
        { kind: 'outpost', at: [6, 3], holdFire: true },
        { kind: 'outpost', at: [7, 3] },
        { kind: 'outpost', at: [5, 8], revealed: true },
      ],
      enemies: [{ kind: 'scout', at: [5, 1] }],
    });
    const [near, far, known] = ctx.s.units;
    // A revealed outpost cannot hold fire (DESIGN.md 6.11).
    expect(near).toMatchObject({ revealed: true, holdFire: false });
    expect(eventsOf(ctx.events, 'holdFireToggled')).toEqual([
      { type: 'holdFireToggled', unitId: 1, holdFire: false },
    ]);
    expect(far).toMatchObject({ revealed: false });
    expect(known).toMatchObject({ revealed: true });
    expect(eventsOf(ctx.events, 'outpostRevealed')).toEqual([
      { type: 'outpostRevealed', unitId: 1, hex: hexOf(ctx.s, 6, 3), cause: 'scouted', enemyId: 5 },
    ]);
  });

  it('only revealers reveal', () => {
    const ctx = createCtx(
      scenario({
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [{ kind: 'infantry', at: [5, 4] }],
      }),
      NEVER,
    );
    const infantry = ctx.s.enemies[0];
    if (!infantry) throw new Error('no infantry');
    expect(revealAround(ctx, infantry)).toBe(false);
    expect(ctx.s.units[0]).toMatchObject({ revealed: false });
  });

  it('reveals on spawning, too', () => {
    const ctx = createCtx(
      scenario({
        units: [{ kind: 'outpost', at: [2, 4] }],
        queue: [{ kind: 'scout', sector: 'W' }],
      }),
      ALWAYS,
    );
    spawnEnemies(ctx);
    expect(ctx.s.enemies[0]?.hex).toBe(hexOf(ctx.s, 0, 3));
    expect(ctx.s.units[0]).toMatchObject({ revealed: true });
  });

  it('armor moving later in the same turn hunts an outpost the scout just revealed', () => {
    const spec = (scout: boolean): ScenarioSpec => ({
      units: [{ kind: 'outpost', at: [6, 3] }],
      enemies: [
        ...(scout ? [{ kind: 'scout' as const, at: [5, 1] as const }] : []),
        { kind: 'armor', at: [9, 4] },
      ],
    });
    const outpost = hexOf(scenario(), 6, 3);
    const armorAfter = (s: GameState): number =>
      hexDistance(grid, s.enemies.find((e) => e.kind === 'armor')?.hex ?? -1, outpost);
    expect(armorAfter(move(spec(false)).s)).toBe(3);
    expect(armorAfter(move(spec(true)).s)).toBe(2);
  });
});

describe('scout sweep and leaving (DESIGN.md 5.27)', () => {
  it('sweeps known FPV spots and recon wings nearest first, then the warehouse, then leaves', () => {
    const s = scenario({
      units: [
        { kind: 'outpost', at: [5, 4] },
        { kind: 'fpv', at: [2, 9] },
        { kind: 'recon', at: [8, 6] },
      ],
      enemies: [{ kind: 'scout', at: [5, 1] }],
    });
    const scout = s.enemies[0];
    if (!scout) throw new Error('no scout');
    // The recon wing is nearer than the FPV spot; outposts are not targets.
    expect(sweepTargetHex(s, BASE_RULES, grid, scout)).toBe(hexOf(s, 8, 6));
    scout.swept.push(hexOf(s, 8, 6));
    expect(sweepTargetHex(s, BASE_RULES, grid, scout)).toBe(hexOf(s, 2, 9));
    scout.swept.push(hexOf(s, 2, 9));
    expect(sweepTargetHex(s, BASE_RULES, grid, scout)).toBe(s.map.warehouse);
    expect(isLeaving(s, BASE_RULES, grid, scout)).toBe(false);
    scout.swept.push(s.map.warehouse);
    expect(sweepTargetHex(s, BASE_RULES, grid, scout)).toBeNull();
    expect(isLeaving(s, BASE_RULES, grid, scout)).toBe(true);
    expect(goalTargetFor(s, BASE_RULES, grid, scout)).toEqual({
      hex: exitHex(s, grid, scout.hex),
      stopWithin: 0,
    });
    // Other kinds never sweep or leave.
    const inf = scenario({ enemies: [{ kind: 'infantry', at: [5, 1] }] });
    const e = inf.enemies[0];
    if (!e) throw new Error('no infantry');
    expect(sweepTargetHex(inf, BASE_RULES, grid, e)).toBeNull();
    expect(isLeaving(inf, BASE_RULES, grid, e)).toBe(false);
  });

  it('a destroyed target drops off the sweep', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 6] }],
      enemies: [{ kind: 'scout', at: [5, 1] }],
    });
    const scout = s.enemies[0];
    if (!scout) throw new Error('no scout');
    s.units = [];
    expect(sweepTargetHex(s, BASE_RULES, grid, scout)).toBe(s.map.warehouse);
  });

  it('leaves the map through the nearest spawn hex', () => {
    const ctx = move({
      enemies: [{ kind: 'scout', at: [1, 4], swept: [[5, 13]], detected: true }],
    });
    expect(ctx.s.enemies).toHaveLength(0);
    expect(eventsOf(ctx.events, 'enemyLeft')).toEqual([
      {
        type: 'enemyLeft',
        enemyId: 2,
        enemyKind: 'scout',
        hex: hexOf(ctx.s, 0, 3), // (0,3), (0,4) and (0,5) tie at 1: lowest index
        tracked: true,
      },
    ]);
    expect(ctx.s.stats.kills).toBe(0);
    expect(ctx.s.danger.every((d) => d === 0)).toBe(true);
  });

  it('a leaving scout already on a spawn hex leaves at once', () => {
    const ctx = move({ enemies: [{ kind: 'scout', at: [0, 4], swept: [[5, 13]] }] });
    expect(ctx.s.enemies).toHaveLength(0);
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(0);
  });

  it('exits through a map edge when a map has no spawn hexes', () => {
    const s = scenario();
    const bare: GameState = {
      ...s,
      map: { ...s.map, sectors: { NW: [], N: [], NE: [], W: [], E: [] } },
    };
    // (4,14), (5,14) and (6,14) tie at 2: lowest index.
    expect(exitHex(bare, grid, hexOf(s, 5, 12))).toBe(hexOf(s, 4, 14));
    expect(exitHex(s, grid, hexOf(s, 1, 4))).toBe(hexOf(s, 0, 3));
    expect(exitHex(s, grid, hexOf(s, 2, 1))).toBe(hexOf(s, 2, 0));
  });

  it('six scouts always leave without a warehouse hit', () => {
    // An infantry unit stuck on an island keeps the wave going: scouts alone
    // do not (DESIGN.md 6.14).
    const map = openMap().map((r, row) =>
      row === 13 || row === 14
        ? `~${r.slice(1)}`
        : row === 12
          ? `.~${r.slice(2)}`
          : row === 11
            ? `~~${r.slice(2)}`
            : r,
    );
    let s = scenario({
      map,
      enemies: [{ kind: 'infantry', at: [0, 12] }],
      units: [
        { kind: 'outpost', at: [5, 6] },
        { kind: 'fpv', at: [3, 9] },
        { kind: 'fpv', at: [7, 9] },
        { kind: 'recon', at: [5, 10] },
      ],
      queue: Array.from({ length: 6 }, (_, i) => ({
        kind: 'scout' as const,
        sector: (['N', 'W', 'E'] as const)[i % 3] ?? 'N',
      })),
    });
    const types: string[] = [];
    for (let t = 0; t < 40 && s.phase === 'wave'; t++) {
      const r = act(s, { type: 'endTurn' }, NEVER);
      types.push(...r.events.map((e) => e.type));
      s = r.state;
    }
    expect(s.enemies.map((e) => e.kind)).toEqual(['infantry']);
    expect(s.queue).toHaveLength(0);
    expect(s.warehouseHits).toBe(3);
    expect(types.filter((t) => t === 'enemyLeft')).toHaveLength(6);
    expect(types).not.toContain('warehouseHit');
    expect(types).not.toContain('unitOverrun');
    expect(s.units).toHaveLength(4);
    expect(s.units[0]).toMatchObject({ revealed: true });
  });
});

describe('scout detection: no cover (DESIGN.md 5.27)', () => {
  const detect = (spec: ScenarioSpec, roll: number): boolean => {
    const ctx = createCtx(scenario(spec), scripted([roll], 0.99));
    runDetection(ctx);
    return ctx.s.enemies[0]?.detected ?? false;
  };
  const forest = openMap().map((r) => r.replace(/\./g, 'F'));
  const uav = (col: number, row: number): UnitSpec[] => [
    {
      kind: 'recon',
      at: [col, row + 4],
      uav: {
        status: 'flying',
        center: hexOf(scenario(), col, row),
        turnsLeft: 3,
      },
    },
  ];

  it('a UAV sees a scout over forest at the open-field chance (90%, not 55%)', () => {
    const base = { map: forest, units: uav(5, 4) };
    expect(detect({ ...base, enemies: [{ kind: 'scout', at: [5, 4] }] }, 0.7)).toBe(true);
    expect(detect({ ...base, enemies: [{ kind: 'infantry', at: [5, 4] }] }, 0.7)).toBe(false);
  });

  it('an outpost sees a scout 2 hexes away at 60% even over forest', () => {
    const base = { map: forest, units: [{ kind: 'outpost' as const, at: [5, 6] as const }] };
    expect(detect({ ...base, enemies: [{ kind: 'scout', at: [5, 4] }] }, 0.45)).toBe(true);
    expect(detect({ ...base, enemies: [{ kind: 'infantry', at: [5, 4] }] }, 0.45)).toBe(false);
  });

  it('jamming still applies (90% x 0.6 = 54%)', () => {
    const base = { units: uav(5, 4) };
    expect(detect({ ...base, enemies: [{ kind: 'scout', at: [5, 4] }] }, 0.6)).toBe(true);
    expect(
      detect(
        {
          ...base,
          enemies: [
            { kind: 'scout', at: [5, 4] },
            { kind: 'ew', at: [5, 2] },
          ],
        },
        0.6,
      ),
    ).toBe(false);
  });

  it('can be struck by an FPV spot like any enemy', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 8] }],
      enemies: [{ kind: 'scout', at: [5, 5], detected: true }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, ALWAYS);
    expect(r.state.enemies).toHaveLength(0);
    expect(eventsOf(r.events, 'enemyKilled')[0]).toMatchObject({ enemyKind: 'scout' });
  });
});

describe('trucks and scouts (DESIGN.md 5.27)', () => {
  it('truck routing ignores detected scouts and their last-seen markers', () => {
    const s = scenario({
      turn: 4,
      enemies: [
        { kind: 'scout', at: [5, 8], detected: true },
        { kind: 'scout', at: [0, 0], lastSeen: { at: [3, 8], turn: 3 } },
      ],
    });
    const f = truckCostField(s, BASE_RULES, grid);
    expect(f[hexOf(s, 5, 8)]).toBe(1);
    expect(f[hexOf(s, 6, 8)]).toBe(1);
    expect(f[hexOf(s, 3, 8)]).toBe(1);
  });

  it('a truck drives under a hidden scout without an ambush', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
      trucks: [{ at: [5, 12], target: [5, 6], cargo: 2 }],
    });
    const truck = s.trucks[0];
    if (!truck) throw new Error('no truck');
    const route = plannedRoute(s, BASE_RULES, grid, truck) ?? [];
    const first = route[0];
    if (first === undefined) throw new Error('no route');
    const withScout = scenario({
      units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
      trucks: [{ at: [5, 12], target: [5, 6], cargo: 2 }],
      enemies: [{ kind: 'scout', at: [first % 11, Math.floor(first / 11)] }],
    });
    const ctx = createCtx(withScout, NEVER);
    moveTrucks(ctx);
    expect(eventsOf(ctx.events, 'truckAmbushed')).toHaveLength(0);
    expect(eventsOf(ctx.events, 'truckMoved')).toHaveLength(3);
    expect(ctx.s.enemies[0]?.detected).toBe(false);
  });

  it('spawning on a truck does not destroy it', () => {
    const ctx = createCtx(
      scenario({
        trucks: [{ at: [0, 3], status: 'returning' }],
        queue: [{ kind: 'scout', sector: 'W' }],
      }),
      ALWAYS,
    );
    spawnEnemies(ctx);
    expect(ctx.s.enemies[0]?.hex).toBe(hexOf(ctx.s, 0, 3));
    expect(ctx.s.trucks).toHaveLength(1);
  });
});

describe('scouts and hidden information', () => {
  it("a hidden scout's reveal is shown without its id; an untracked exit is not shown", () => {
    const s = scenario({
      units: [{ kind: 'outpost', at: [6, 3] }],
      enemies: [{ kind: 'scout', at: [5, 1] }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const r = act(s, { type: 'endTurn' }, NEVER);
    const scout = r.state.enemies.find((e) => e.kind === 'scout');
    expect(scout?.detected).toBe(false);
    const shown = visibleEvents(r.events, r.state);
    expect(eventsOf(shown, 'outpostRevealed')).toEqual([
      { type: 'outpostRevealed', unitId: 1, hex: hexOf(s, 6, 3), cause: 'scouted', enemyId: null },
    ]);
    expect(eventsOf(shown, 'enemyMoved')).toHaveLength(0);

    const leave = scenario({
      enemies: [{ kind: 'scout', at: [1, 4], swept: [[5, 13]] }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const left = act(leave, { type: 'endTurn' }, NEVER);
    expect(eventsOf(left.events, 'enemyLeft')).toHaveLength(1);
    expect(eventsOf(visibleEvents(left.events, left.state), 'enemyLeft')).toHaveLength(0);

    // A tracked scout is seen leaving.
    const seen = scenario({
      enemies: [{ kind: 'scout', at: [1, 4], swept: [[5, 13]], detected: true }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const gone = act(seen, { type: 'endTurn' }, NEVER);
    expect(eventsOf(visibleEvents(gone.events, gone.state), 'enemyLeft')).toHaveLength(1);
  });
});
