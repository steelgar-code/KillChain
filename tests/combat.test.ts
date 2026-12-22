import { describe, expect, it } from 'vitest';
import {
  aaFire,
  addDanger,
  fpvHitChance,
  outpostCombat,
  strikeChance,
  streakBonus,
} from '../src/core/combat.ts';
import { checkAction, type RejectReason } from '../src/core/actions.ts';
import { createCtx } from '../src/core/context.ts';
import { getGrid } from '../src/core/hex.ts';
import { legalActions } from '../src/core/legal.ts';
import { BASE_RULES, type Rules } from '../src/data/index.ts';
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
      streakBonus: 0,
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

describe('FPV streak protection (spec "(v1)"; DESIGN.md 5.23)', () => {
  /** Strikes `n` times from spot 1 at enemy 3 with the given roll, one turn each. */
  const strikeTurns = (state: ReturnType<typeof scenario>, rolls: readonly number[]) => {
    let s = state;
    const events = [];
    for (const roll of rolls) {
      const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([roll]));
      events.push(r.events[0]);
      const spot = r.state.units[0];
      if (spot?.kind !== 'fpv') throw new Error('no spot');
      spot.launches = 0; // a new turn
      s = r.state;
    }
    return { state: s, events };
  };

  it('after 2 duds in a row the next strike gets +15% (shown and real)', () => {
    const s = scenario(strikeSpec({ units: [{ kind: 'fpv', at: [5, 9], stock: 4 }] }));
    const { state, events } = strikeTurns(s, [0.99, 0.99]);
    expect(events.map((e) => e && 'streakBonus' in e && e.streakBonus)).toEqual([0, 0]);
    expect(state.units[0]).toMatchObject({ dudStreak: 2 });
    // 0.85 misses at 75% but hits at 90%.
    const r = act(state, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([0.85]));
    expect(r.events[0]).toMatchObject({ chance: 0.9, streakBonus: 0.15, outcome: 'kill' });
    expect(r.state.units[0]).toMatchObject({ dudStreak: 0 });
  });

  it('the bonus lasts until a strike hits, and does not stack', () => {
    const s = scenario(
      strikeSpec({ units: [{ kind: 'fpv', at: [5, 9], stock: 4, dudStreak: 2 }] }),
    );
    const { state, events } = strikeTurns(s, [0.99, 0.99]);
    expect(events).toMatchObject([
      { chance: 0.9, streakBonus: 0.15, outcome: 'dud' },
      { chance: 0.9, streakBonus: 0.15, outcome: 'dud' },
    ]);
    expect(state.units[0]).toMatchObject({ dudStreak: 4 });
  });

  it('a hit before the second dud resets the streak', () => {
    const s = scenario(
      strikeSpec({
        units: [{ kind: 'fpv', at: [5, 9], stock: 4 }],
        enemies: [{ kind: 'armor', at: [5, 6], detected: true }],
      }),
    );
    const { state } = strikeTurns(s, [0.99, 0, 0.99]);
    expect(state.units[0]).toMatchObject({ dudStreak: 1 });
  });

  it('streaks belong to one spot', () => {
    const s = scenario(
      strikeSpec({
        units: [
          { kind: 'fpv', at: [5, 9], dudStreak: 2 },
          { kind: 'fpv', at: [6, 9] },
        ],
      }),
    );
    const target = hexOf(s, 5, 6);
    const [a, b] = s.units;
    if (a?.kind !== 'fpv' || b?.kind !== 'fpv') throw new Error('no spots');
    expect(fpvHitChance(s, BASE_RULES, grid, a, target, true)).toBe(0.9);
    expect(fpvHitChance(s, BASE_RULES, grid, b, target, true)).toBe(0.75);
    expect(streakBonus(BASE_RULES, a)).toBe(0.15);
    expect(streakBonus(BASE_RULES, b)).toBe(0);
  });

  it('applies to the jammed chance (40% -> 55%) and keeps possible-jamming hints', () => {
    const s = scenario(
      strikeSpec({
        units: [{ kind: 'fpv', at: [5, 9], dudStreak: 2 }],
        enemies: [
          { kind: 'infantry', at: [5, 6], detected: true },
          { kind: 'ew', at: [5, 3], detected: false },
        ],
      }),
    );
    const spot = s.units[0];
    if (spot?.kind !== 'fpv') throw new Error('no spot');
    expect(fpvHitChance(s, BASE_RULES, grid, spot, hexOf(s, 5, 6), true)).toBe(0.9);
    expect(fpvHitChance(s, BASE_RULES, grid, spot, hexOf(s, 5, 6), false)).toBe(0.55);
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([0.6]));
    expect(r.events[0]).toMatchObject({
      chance: 0.9,
      streakBonus: 0.15,
      outcome: 'dud',
      possibleJamming: true,
    });
  });

  it('never lifts a chance above the cap, and the cap never lowers a chance', () => {
    const withHit = (hitChance: number): Rules => ({
      ...BASE_RULES,
      units: { ...BASE_RULES.units, fpv: { ...BASE_RULES.units.fpv, hitChance } },
    });
    const s = scenario(strikeSpec({ units: [{ kind: 'fpv', at: [5, 9], dudStreak: 3 }] }));
    const spot = s.units[0];
    if (spot?.kind !== 'fpv') throw new Error('no spot');
    const target = hexOf(s, 5, 6);
    expect(fpvHitChance(s, withHit(0.9), grid, spot, target, true)).toBe(0.95);
    expect(fpvHitChance(s, withHit(0.97), grid, spot, target, true)).toBe(0.97);
    // Float sums are rounded: 0.55 + 0.15 is exactly 0.7.
    expect(fpvHitChance(s, withHit(0.55), grid, spot, target, true)).toBe(0.7);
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
    expect(hit.s.units[0]).toMatchObject({ revealed: true, hp: 2 });
    expect(eventsOf(hit.events, 'outpostRevealed')).toEqual([
      {
        type: 'outpostRevealed',
        unitId: 1,
        hex: hexOf(hit.s, 5, 5),
        cause: 'fired',
        enemyId: null,
      },
    ]);
    expect(eventsOf(hit.events, 'outpostFired')[0]).toMatchObject({
      outcome: 'kill',
      chance: 0.55,
    });
    expect(eventsOf(hit.events, 'enemyKilled')[0]).toMatchObject({ by: 'outpost' });
    const miss = combat(spec, scripted([justOver(0.55), justUnder(0.65)]));
    expect(miss.s.enemies).toHaveLength(1);
    expect(eventsOf(miss.events, 'outpostFired')[0]).toMatchObject({ outcome: 'miss' });
    // The surviving infantry hits back for 1, 65% of the time (DESIGN.md 6.12).
    expect(miss.s.units[0]).toMatchObject({ hp: 1 });
    expect(eventsOf(miss.events, 'outpostDamaged')[0]).toMatchObject({ damage: 1, chance: 0.65 });
    const both = combat(spec, scripted([justOver(0.55), justOver(0.65)]));
    expect(both.s.units[0]).toMatchObject({ hp: 2 });
    expect(eventsOf(both.events, 'outpostDamaged')).toHaveLength(0);
    expect(eventsOf(both.events, 'outpostMissed')).toEqual([
      {
        type: 'outpostMissed',
        unitId: 1,
        hex: hexOf(both.s, 5, 5),
        chance: 0.65,
        enemyId: both.s.enemies[0]?.id,
        enemyKind: 'infantry',
      },
    ]);
  });

  it('hits armor at 30%, and armor hits back at 65% for 2: a full outpost is destroyed', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [{ kind: 'armor', at: [6, 5] }],
    };
    const hit = combat(spec, scripted([justUnder(0.3), justUnder(0.65)]));
    expect(hit.s.enemies[0]?.hp).toBe(2);
    expect(eventsOf(hit.events, 'outpostFired')[0]).toMatchObject({ outcome: 'hit', chance: 0.3 });
    expect(hit.s.units).toHaveLength(0);
    expect(eventsOf(hit.events, 'outpostDamaged')[0]).toMatchObject({ hp: 0 });
    const miss = combat(spec, scripted([justOver(0.3), justOver(0.65)]));
    expect(miss.s.enemies[0]?.hp).toBe(3);
    expect(miss.s.units[0]).toMatchObject({ hp: 2 });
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
      scripted([0, 0]),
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
    expect(ctx.s.units[0]).toMatchObject({ hp: 2, revealed: false });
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
      // AA teams do not attack, so only the armor rolls.
      scripted([justOver(0.55), justUnder(0.65)]),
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
      scripted([justOver(0.55), justOver(0.55), justUnder(0.65)]),
    );
    expect(ctx.s.units.map((u) => (u.kind === 'outpost' ? u.hp : 0))).toEqual([1, 2]);
  });
});

describe('AA fire (turn step 2)', () => {
  const flying = (s: ReturnType<typeof scenario>, c: number, r: number) => ({
    status: 'flying' as const,
    center: hexOf(s, c, r),
    turnsLeft: 4,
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
      // The launch switches to By hand (DESIGN.md 6.15).
      { type: 'autoLaunchSet', unitId: 1, autoLaunch: false, cause: 'uavDown' },
    ]);
    const safe = createCtx(scenario(spec), scripted([justOver(0.3)]));
    aaFire(safe);
    expect(safe.s.units[0]).toMatchObject({ uav: { status: 'flying' } });
  });

  it('with Auto-order UAV on, the replacement waits for the next End turn (DESIGN.md 6.10)', () => {
    const base = scenario();
    const ctx = createCtx(
      scenario({
        units: [{ kind: 'recon', at: [5, 10], uav: flying(base, 5, 5), autoOrder: true }],
        enemies: [{ kind: 'aa', at: [5, 2] }],
      }),
      scripted([justUnder(0.3)]),
    );
    aaFire(ctx);
    expect(ctx.s.units[0]).toMatchObject({ uav: { status: 'lost', ordered: false } });
    expect(ctx.events).toEqual([
      { type: 'uavDown', unitId: 1, center: hexOf(base, 5, 5), enemyId: 3 },
      // The launch switches to By hand (DESIGN.md 6.15).
      { type: 'autoLaunchSet', unitId: 1, autoLaunch: false, cause: 'uavDown' },
    ]);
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

describe('surprise attack of a hidden outpost (DESIGN.md 6.10)', () => {
  const spec: ScenarioSpec = {
    units: [{ kind: 'outpost', at: [5, 5], holdFire: true }],
    enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
    // Keeps the wave going.
    queue: [{ kind: 'infantry', sector: 'N' }],
  };
  const attack = { type: 'attack', unitId: 1, enemyId: 3 } as const;

  it('hits at 55% + 20%, reveals the outpost and turns Hold fire off', () => {
    const r = act(scenario(spec), attack, scripted([justUnder(0.75)]));
    expect(r.state.enemies).toHaveLength(0);
    expect(r.state.units[0]).toMatchObject({ revealed: true, holdFire: false, attacked: true });
    expect(r.events.map((e) => e.type)).toEqual([
      'outpostRevealed',
      'holdFireToggled',
      'outpostFired',
      'enemyKilled',
    ]);
    expect(eventsOf(r.events, 'outpostFired')[0]).toMatchObject({ chance: 0.75, surprise: true });
    const miss = act(scenario(spec), attack, scripted([justOver(0.75)]));
    expect(miss.state.enemies).toHaveLength(1);
  });

  it('is 50% against armor', () => {
    const armor = { ...spec, enemies: [{ kind: 'armor', at: [5, 6], detected: true }] } as const;
    const r = act(scenario(armor), attack, scripted([justUnder(0.5)]));
    expect(eventsOf(r.events, 'outpostFired')[0]?.chance).toBe(0.5);
    expect(r.state.enemies[0]?.hp).toBe(2);
  });

  it('does not fire again in that turn’s combat, but is shot at; it fires the turn after', () => {
    const after = act(scenario(spec), attack, scripted([0.99])).state;
    // The infantry is pinned; only its own attack rolls.
    const combatOnly = createCtx(after, scripted([justUnder(0.65)]));
    outpostCombat(combatOnly);
    expect(eventsOf(combatOnly.events, 'outpostFired')).toHaveLength(0);
    expect(eventsOf(combatOnly.events, 'outpostDamaged')).toHaveLength(1);
    expect(combatOnly.s.units[0]).toMatchObject({ attacked: false, hp: 1 });
    const next = createCtx(combatOnly.s, scripted([0.99, 0.99]));
    outpostCombat(next);
    expect(eventsOf(next.events, 'outpostFired')[0]).toMatchObject({
      chance: 0.55,
      surprise: false,
    });
  });

  it('ends the wave when it destroys the last fighting enemy unit', () => {
    const last = act(scenario({ ...spec, queue: [] }), attack, scripted([0], 0.99));
    expect(last.state.phase).toBe('planning');
    expect(last.state.units[0]).toMatchObject({ attacked: false });
  });

  it.each<[string, ScenarioSpec, RejectReason]>([
    [
      'a revealed outpost',
      { units: [{ kind: 'outpost', at: [5, 5], revealed: true }] },
      'outpostNotHidden',
    ],
    ['an FPV spot', { units: [{ kind: 'fpv', at: [5, 5] }] }, 'wrongUnitKind'],
    ['an unseen enemy unit', { enemies: [{ kind: 'infantry', at: [5, 6] }] }, 'enemyNotVisible'],
    [
      'one two hexes away',
      { enemies: [{ kind: 'infantry', at: [5, 7], detected: true }] },
      'notAdjacent',
    ],
    ['a scout drone', { enemies: [{ kind: 'scout', at: [5, 6], detected: true }] }, 'targetFlies'],
    ['planning', { phase: 'planning' }, 'notInWave'],
  ])('is refused for %s', (_label, change, reason) => {
    const s = scenario({ ...spec, ...change });
    expect(checkAction(s, attack)).toBe(reason);
    expect(legalActions(s).some((a) => a.type === 'attack')).toBe(false);
  });
});
