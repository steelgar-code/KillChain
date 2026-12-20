import { describe, expect, it } from 'vitest';
import { aaFire, addDanger, outpostCombat, strikeChance } from '../src/core/combat.ts';
import { createCtx } from '../src/core/context.ts';
import { getGrid } from '../src/core/hex.ts';
import { BASE_RULES } from '../src/data/index.ts';
import {
  NEVER,
  act,
  eventsOf,
  hexOf,
  justOver,
  justUnder,
  scenario,
  scripted,
  tryAct,
  type ScenarioSpec,
} from './helpers/scenario.ts';

const grid = getGrid(11, 15);

// Ids in these scenarios: units first, then the default truck, then enemies.
const strikeSpec = (extra: Partial<ScenarioSpec> = {}): ScenarioSpec => ({
  units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
  enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
  // A queued enemy keeps the wave going when the target dies.
  queue: [{ kind: 'infantry', sector: 'N' }],
  ...extra,
});

describe('FPV strike (original spec, "FPV spot")', () => {
  it('hits at 75% and kills a 1 HP enemy', () => {
    const s = scenario(strikeSpec());
    const hit = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([justUnder(0.75)]));
    expect(hit.state.enemies).toHaveLength(0);
    expect(hit.events[0]).toEqual({
      type: 'strike',
      unitId: 1,
      from: hexOf(s, 5, 9),
      enemyId: 3,
      enemyKind: 'infantry',
      target: hexOf(s, 5, 6),
      chance: 0.75,
      outcome: 'kill',
      possibleJamming: false,
    });
    expect(eventsOf(hit.events, 'enemyKilled')).toHaveLength(1);
    expect(hit.state.stats.kills).toBe(1);
    const dud = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([justOver(0.75)]));
    expect(dud.state.enemies).toHaveLength(1);
    expect(dud.events[0]).toMatchObject({ outcome: 'dud', possibleJamming: false });
    expect(dud.state.stats.duds).toBe(1);
  });

  it('uses one drone and the launch of the turn', () => {
    const s = scenario(strikeSpec());
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, NEVER);
    expect(r.state.units[0]).toMatchObject({ stock: 1, launches: 1 });
    expect(tryAct(r.state, { type: 'strike', unitId: 1, enemyId: 3 })).toMatchObject({
      ok: false,
      reason: 'alreadyLaunched',
    });
  });

  it('does 1 damage: a hit on armor (3 HP) only wounds it', () => {
    const s = scenario(strikeSpec({ enemies: [{ kind: 'armor', at: [5, 6], detected: true }] }));
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([0]));
    expect(r.state.enemies[0]?.hp).toBe(2);
    expect(r.events[0]).toMatchObject({ outcome: 'hit' });
    expect(eventsOf(r.events, 'enemyKilled')).toHaveLength(0);
  });

  it('drops to 40% within 3 hexes of an EW truck, and shows it only if the EW is detected', () => {
    const seen = scenario(
      strikeSpec({
        enemies: [
          { kind: 'infantry', at: [5, 6], detected: true },
          { kind: 'ew', at: [5, 3], detected: true },
        ],
      }),
    );
    expect(strikeChance(seen, BASE_RULES, grid, hexOf(seen, 5, 6), true)).toBe(0.4);
    const r = act(seen, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([justOver(0.4)]));
    expect(r.events[0]).toMatchObject({ chance: 0.4, outcome: 'dud', possibleJamming: false });
    const hit = act(seen, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([justUnder(0.4)]));
    expect(hit.events[0]).toMatchObject({ outcome: 'kill' });
  });

  it('a dud caused by an undetected EW truck is flagged as possible jamming', () => {
    const s = scenario(
      strikeSpec({
        enemies: [
          { kind: 'infantry', at: [5, 6], detected: true },
          { kind: 'ew', at: [5, 3], detected: false },
        ],
      }),
    );
    expect(strikeChance(s, BASE_RULES, grid, hexOf(s, 5, 6), true)).toBe(0.75);
    expect(strikeChance(s, BASE_RULES, grid, hexOf(s, 5, 6), false)).toBe(0.4);
    // 0.5 would hit at the shown 75% but misses at the real 40%.
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([0.5]));
    expect(r.events[0]).toMatchObject({ chance: 0.75, outcome: 'dud', possibleJamming: true });
  });

  it('EW trucks further than 3 hexes do not jam', () => {
    const s = scenario(
      strikeSpec({
        enemies: [
          { kind: 'infantry', at: [5, 6], detected: true },
          { kind: 'ew', at: [5, 2], detected: true },
        ],
      }),
    );
    expect(strikeChance(s, BASE_RULES, grid, hexOf(s, 5, 6), false)).toBe(0.75);
  });

  it('reaches 4 hexes, not 5', () => {
    const near = scenario(
      strikeSpec({ enemies: [{ kind: 'infantry', at: [5, 5], detected: true }] }),
    );
    expect(tryAct(near, { type: 'strike', unitId: 1, enemyId: 3 }).ok).toBe(true);
    const far = scenario(
      strikeSpec({ enemies: [{ kind: 'infantry', at: [5, 4], detected: true }] }),
    );
    expect(tryAct(far, { type: 'strike', unitId: 1, enemyId: 3 })).toMatchObject({
      ok: false,
      reason: 'outOfRange',
    });
  });

  it('needs a detected target and drones in stock', () => {
    const hidden = scenario(strikeSpec({ enemies: [{ kind: 'infantry', at: [5, 6] }] }));
    expect(tryAct(hidden, { type: 'strike', unitId: 1, enemyId: 3 })).toMatchObject({
      reason: 'enemyNotVisible',
    });
    const empty = scenario(strikeSpec({ units: [{ kind: 'fpv', at: [5, 9], stock: 0 }] }));
    expect(tryAct(empty, { type: 'strike', unitId: 1, enemyId: 3 })).toMatchObject({
      reason: 'noDrones',
    });
  });

  it('a kill leaves danger memory: +3 on the hex, +1.5 at 1, +0.5 at 2', () => {
    const s = scenario(strikeSpec());
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([0]));
    expect(r.state.danger[hexOf(s, 5, 6)]).toBe(3);
    expect(r.state.danger[hexOf(s, 6, 6)]).toBe(1.5);
    expect(r.state.danger[hexOf(s, 5, 4)]).toBe(0.5);
    expect(r.state.danger[hexOf(s, 5, 3)]).toBe(0);
    const total = r.state.danger.reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(3 + 6 * 1.5 + 12 * 0.5);
  });

  it('danger memory accumulates', () => {
    const ctx = createCtx(scenario());
    addDanger(ctx, hexOf(ctx.s, 5, 6));
    addDanger(ctx, hexOf(ctx.s, 5, 6));
    expect(ctx.s.danger[hexOf(ctx.s, 5, 6)]).toBe(6);
  });
});

describe('outpost combat (turn step 4)', () => {
  const combat = (spec: ScenarioSpec, random: () => number) => {
    const ctx = createCtx(scenario(spec), random);
    outpostCombat(ctx);
    return ctx;
  };

  it('a firing outpost reveals itself and hits at 55%', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [{ kind: 'infantry', at: [6, 5] }],
    };
    const hit = combat(spec, scripted([justUnder(0.55)]));
    expect(hit.s.enemies).toHaveLength(0);
    expect(hit.s.units[0]).toMatchObject({ revealed: true, hp: 3 });
    expect(eventsOf(hit.events, 'outpostRevealed')).toEqual([
      { type: 'outpostRevealed', unitId: 1, hex: hexOf(hit.s, 5, 5), cause: 'fired' },
    ]);
    expect(eventsOf(hit.events, 'outpostFired')[0]).toMatchObject({
      outcome: 'kill',
      chance: 0.55,
    });
    expect(eventsOf(hit.events, 'enemyKilled')[0]).toMatchObject({ by: 'outpost' });
    const miss = combat(spec, scripted([justOver(0.55)]));
    expect(miss.s.enemies).toHaveLength(1);
    expect(eventsOf(miss.events, 'outpostFired')[0]).toMatchObject({ outcome: 'miss' });
    // The surviving infantry hits back for 1.
    expect(miss.s.units[0]).toMatchObject({ hp: 2 });
  });

  it('hits armor at 30%, and armor hits back for 2', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [{ kind: 'armor', at: [6, 5] }],
    };
    const hit = combat(spec, scripted([justUnder(0.3)]));
    expect(hit.s.enemies[0]?.hp).toBe(2);
    expect(eventsOf(hit.events, 'outpostFired')[0]).toMatchObject({ outcome: 'hit', chance: 0.3 });
    expect(hit.s.units[0]).toMatchObject({ hp: 1 });
    const miss = combat(spec, scripted([justOver(0.3)]));
    expect(miss.s.enemies[0]?.hp).toBe(3);
  });

  it('shoots the weakest adjacent enemy, ties by spawn order', () => {
    const ctx = combat(
      {
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [
          { kind: 'armor', at: [6, 5], hp: 3 },
          { kind: 'ew', at: [4, 5], hp: 2 },
          { kind: 'ew', at: [5, 4], hp: 2 },
        ],
      },
      scripted([0]),
    );
    expect(eventsOf(ctx.events, 'outpostFired')[0]?.enemyId).toBe(4);
  });

  it('an outpost holding fire neither shoots nor gets hit', () => {
    const ctx = combat(
      {
        units: [{ kind: 'outpost', at: [5, 5], holdFire: true }],
        enemies: [{ kind: 'armor', at: [6, 5] }],
      },
      scripted([]),
    );
    expect(ctx.events).toEqual([]);
    expect(ctx.s.units[0]).toMatchObject({ hp: 3, revealed: false });
  });

  it('is destroyed at 0 HP; enemies with 0 damage do not hurt it', () => {
    const ctx = combat(
      {
        units: [{ kind: 'outpost', at: [5, 5], hp: 2 }],
        enemies: [
          { kind: 'aa', at: [6, 5] },
          { kind: 'armor', at: [4, 5] },
        ],
      },
      scripted([justOver(0.55)]),
    );
    expect(ctx.s.units).toHaveLength(0);
    expect(eventsOf(ctx.events, 'outpostDamaged')).toHaveLength(1);
    expect(eventsOf(ctx.events, 'outpostDestroyed')).toHaveLength(1);
    expect(ctx.s.stats.unitsLost).toBe(1);
  });

  it('each enemy hits only the first adjacent firing outpost', () => {
    const ctx = combat(
      {
        units: [
          { kind: 'outpost', at: [5, 5] },
          { kind: 'outpost', at: [7, 5] },
        ],
        enemies: [{ kind: 'infantry', at: [6, 5] }],
      },
      scripted([justOver(0.55), justOver(0.55)]),
    );
    expect(ctx.s.units.map((u) => (u.kind === 'outpost' ? u.hp : 0))).toEqual([2, 3]);
  });
});

describe('AA fire (turn step 2)', () => {
  const flying = (s: ReturnType<typeof scenario>, c: number, r: number) => ({
    status: 'flying' as const,
    center: hexOf(s, c, r),
    turnsLeft: 4,
    taskedTurn: null,
  });

  it('downs a UAV within 3 hexes of an AA team at 30%', () => {
    const base = scenario();
    const spec: ScenarioSpec = {
      units: [{ kind: 'recon', at: [5, 10], uav: flying(base, 5, 5) }],
      enemies: [{ kind: 'aa', at: [5, 2] }],
    };
    const down = createCtx(scenario(spec), scripted([justUnder(0.3)]));
    aaFire(down);
    expect(down.s.units[0]).toMatchObject({ uav: { status: 'lost', ordered: false } });
    expect(down.events).toEqual([
      { type: 'uavDown', unitId: 1, center: hexOf(base, 5, 5), enemyId: 3 },
    ]);
    const safe = createCtx(scenario(spec), scripted([justOver(0.3)]));
    aaFire(safe);
    expect(safe.s.units[0]).toMatchObject({ uav: { status: 'flying' } });
  });

  it('rolls once per AA team in range; the first success downs it', () => {
    const base = scenario();
    const ctx = createCtx(
      scenario({
        units: [{ kind: 'recon', at: [5, 10], uav: flying(base, 5, 5) }],
        enemies: [
          { kind: 'aa', at: [5, 3] },
          { kind: 'aa', at: [6, 5] },
          { kind: 'aa', at: [0, 0] },
        ],
      }),
      scripted([justOver(0.3), justUnder(0.3)]),
    );
    aaFire(ctx);
    expect(eventsOf(ctx.events, 'uavDown')[0]?.enemyId).toBe(4);
  });

  it('ignores AA teams out of range and UAVs on the ground', () => {
    const base = scenario();
    const ctx = createCtx(
      scenario({
        units: [
          { kind: 'recon', at: [5, 10], uav: flying(base, 5, 5) },
          { kind: 'recon', at: [6, 10] },
        ],
        enemies: [{ kind: 'aa', at: [5, 1] }],
      }),
      scripted([]),
    );
    aaFire(ctx);
    expect(ctx.events).toEqual([]);
  });
});
