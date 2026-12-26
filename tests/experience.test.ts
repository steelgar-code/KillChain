/**
 * Unit experience (DESIGN.md 6.32): ranks and their factors, how units gain
 * experience, landing accidents, and what survives a wave.
 */
import { describe, expect, it } from 'vitest';
import { createCtx } from '../src/core/context.ts';
import { chanceAgainst, nextRank, ownChance, rankOf } from '../src/core/experience.ts';
import { findChance } from '../src/core/scouting.ts';
import { view } from '../src/core/view.ts';
import { aaFire, outpostHitChance, outpostRisk } from '../src/core/combat.ts';
import { runDetection } from '../src/core/detection.ts';
import { endCheck } from '../src/core/turn.ts';
import { landUav } from '../src/core/uav.ts';
import {
  BASE_RULES as R,
  UNIT_KINDS,
  UNIT_RANKS,
  type UnitKind,
  type UnitRank,
} from '../src/data/index.ts';
import {
  act,
  ALWAYS,
  eventsOf,
  hexOf,
  justOver,
  justUnder,
  NEVER,
  scenario,
  scripted,
  type ScenarioSpec,
} from './helpers/scenario.ts';

/** Far away, so that the wave goes on. */
const queue = [{ kind: 'infantry', sector: 'N' }] as const;
const perRank = (f: (rank: UnitRank) => number): number[] => UNIT_RANKS.map(f);

describe('ranks', () => {
  it('come with experience, the first one fast and each later one more slowly', () => {
    for (const kind of UNIT_KINDS) {
      const t = R.experience.thresholds[kind];
      expect(rankOf(R, { kind, xp: 0 })).toBe('newbie');
      for (const rank of ['trained', 'veteran', 'elite'] as const) {
        expect(rankOf(R, { kind, xp: t[rank] - 1 })).not.toBe(rank);
        expect(rankOf(R, { kind, xp: t[rank] })).toBe(rank);
      }
      expect(t.veteran - t.trained).toBeGreaterThan(t.trained);
      expect(t.elite - t.veteran).toBeGreaterThan(t.veteran - t.trained);
      expect(nextRank(R, { kind, xp: 0 })).toEqual({ rank: 'trained', xp: t.trained });
      expect(nextRank(R, { kind, xp: t.elite + 5 })).toBeNull();
    }
  });

  it('a Veteran has the chances of the data tables, the others a share of them', () => {
    expect(perRank((r) => ownChance(R, r, 0.75))).toEqual([0.53, 0.71, 0.75, 0.78]);
    expect(perRank((r) => ownChance(R, r, 0.9))).toEqual([0.63, 0.85, 0.9, 0.94]);
    expect(perRank((r) => ownChance(R, r, 0.55))).toEqual([0.39, 0.52, 0.55, 0.57]);
    expect(perRank((r) => ownChance(R, r, 0.4))).toEqual([0.28, 0.38, 0.4, 0.42]);
    expect(perRank((r) => chanceAgainst(R, r, 0.65))).toEqual([0.85, 0.68, 0.65, 0.62]);
    expect(perRank((r) => chanceAgainst(R, r, 0.3))).toEqual([0.39, 0.32, 0.3, 0.29]);
  });

  it('never raise a chance above 95%, nor lower one that is already above it', () => {
    expect(ownChance(R, 'elite', 0.93)).toBe(0.95);
    expect(ownChance(R, 'elite', 0.97)).toBe(0.97);
    expect(chanceAgainst(R, 'newbie', 0.9)).toBe(0.95);
  });

  it('each step changes less than the one before', () => {
    const { ranks } = R.experience;
    const own = perRank((r) => ranks[r].own);
    const against = perRank((r) => ranks[r].against);
    for (const list of [own, against]) {
      const steps = list.slice(1).map((x, i) => Math.abs(x - (list[i] ?? 0)));
      expect(steps).toEqual([...steps].sort((a, b) => b - a));
    }
  });
});

describe('FPV spots', () => {
  const spec = (rank: UnitRank, more: ScenarioSpec = {}): ScenarioSpec => ({
    units: [{ kind: 'fpv', at: [5, 9], stock: 4, rank }],
    enemies: [{ kind: 'armor', at: [5, 6], detected: true }],
    queue,
    ...more,
  });
  const strike = (s: ReturnType<typeof scenario>, roll: number) =>
    act(s, { type: 'strike', unitId: 1, enemyId: 3 }, scripted([roll]));

  it('roll the chance of their rank, which is the one shown', () => {
    for (const [rank, chance] of [
      ['newbie', 0.53],
      ['trained', 0.71],
      ['veteran', 0.75],
      ['elite', 0.78],
    ] as const) {
      const s = scenario(spec(rank));
      expect(view(s).enemies[0]?.strikerChances).toEqual([chance]);
      const hit = strike(s, justUnder(chance));
      expect(eventsOf(hit.events, 'strike')[0]).toMatchObject({ chance, outcome: 'hit' });
      const miss = strike(s, justOver(chance));
      expect(eventsOf(miss.events, 'strike')[0]).toMatchObject({ chance, outcome: 'dud' });
    }
  });

  it('count cover and jamming first, then the rank, then the bonus after misses', () => {
    const map = Array.from({ length: 15 }, (_, r) => (r === 6 ? '.....V.....' : '.'.repeat(11)));
    const village = scenario(spec('newbie', { map }));
    expect(view(village).enemies[0]?.strikerChances).toEqual([0.39]);
    const streak = scenario(
      spec('newbie', { units: [{ kind: 'fpv', at: [5, 9], rank: 'newbie', dudStreak: 2 }] }),
    );
    expect(view(streak).enemies[0]?.strikerChances).toEqual([0.68]);
  });

  it('gain 1 for a turn with a launch, hit or miss, and report a new rank', () => {
    let s = scenario(spec('newbie'));
    s = strike(s, justOver(0.53)).state;
    expect(s.units[0]?.xp).toBe(1);
    const u = s.units[0];
    if (u?.kind !== 'fpv') throw new Error('no FPV spot');
    u.xp = 7;
    u.launches = 0;
    const r = strike(s, 0);
    expect(eventsOf(r.events, 'unitPromoted')).toEqual([
      { type: 'unitPromoted', unitId: 1, rank: 'trained' },
    ]);
    expect(view(r.state).units[0]).toMatchObject({
      rank: 'trained',
      nextRank: { rank: 'veteran', xp: 30 },
    });
  });

  it('gain half a point for a quiet turn in position, never on top of a launch', () => {
    const quiet = scenario(spec('newbie'));
    const one = act(quiet, { type: 'endTurn' }, NEVER).state;
    expect(one.units[0]?.xp).toBe(0.5);
    expect(act(one, { type: 'endTurn' }, NEVER).state.units[0]?.xp).toBe(1);
    // With a launch the turn is worth 1 in all.
    const launched = strike(quiet, justOver(0.53)).state;
    expect(act(launched, { type: 'endTurn' }, NEVER).state.units[0]?.xp).toBe(1);
    // Without drones it still learns; on the road it does not.
    const units = [
      { kind: 'fpv', at: [5, 9], rank: 'newbie', stock: 0 },
      { kind: 'fpv', at: [3, 9], rank: 'newbie', deploy: 'travelling', to: [3, 3] },
    ] as const;
    const after = act(scenario(spec('newbie', { units })), { type: 'endTurn' }, NEVER).state;
    expect(after.units.map((u) => u.xp)).toEqual([0.5, 0]);
  });

  it('search with the chance of their rank, and learn from it too', () => {
    expect(perRank((r) => findChance(R, 'infantry', 'field', false, false, r))).toEqual([
      0.35, 0.47, 0.5, 0.52,
    ]);
    const s = scenario(spec('newbie', { enemies: [{ kind: 'infantry', at: [5, 6] }] }));
    const action = { type: 'scout', unitId: 1, hex: hexOf(s, 5, 6) } as const;
    const none = act(s, action, scripted([justOver(0.35)]));
    expect(eventsOf(none.events, 'fpvScouted')[0]?.found).toBe(0);
    expect(none.state.units[0]?.xp).toBe(1);
    // Finding and striking is still one launch.
    const found = act(s, action, scripted([justUnder(0.35), justUnder(0.53)]));
    expect(eventsOf(found.events, 'enemyKilled')).toHaveLength(1);
    expect(found.state.units[0]?.xp).toBe(1);
  });

  it('learn from clearing a mine', () => {
    const s = scenario(spec('newbie', { mines: [{ at: [5, 7], revealed: true }] }));
    const action = { type: 'strikeMine', unitId: 1, hex: hexOf(s, 5, 7) } as const;
    const r = act(s, action, scripted([justUnder(0.53)]));
    expect(eventsOf(r.events, 'mineStrike')[0]).toMatchObject({ chance: 0.53 });
    expect(r.state.units[0]?.xp).toBe(1);
  });
});

describe('recon wings', () => {
  const wing = (rank: UnitRank, turnsLeft = 3, more: ScenarioSpec = {}): ScenarioSpec => {
    const center = hexOf(scenario(), 5, 5);
    return {
      units: [
        {
          kind: 'recon',
          at: [5, 9],
          rank,
          uav: { status: 'flying', center, turnsLeft },
          autoLaunch: false,
        },
      ],
      trucks: 0,
      queue,
      ...more,
    };
  };

  it('spot with the chance of their rank', () => {
    for (const [rank, chance] of [
      ['newbie', 0.63],
      ['trained', 0.85],
      ['elite', 0.94],
    ] as const) {
      const s = scenario(wing(rank, 3, { enemies: [{ kind: 'infantry', at: [5, 5] }] }));
      for (const [roll, seen] of [
        [justUnder(chance), true],
        [justOver(chance), false],
      ] as const) {
        const ctx = createCtx(s, scripted([roll]));
        runDetection(ctx);
        expect(ctx.s.enemies[0]?.detected).toBe(seen);
      }
    }
  });

  it('lose an inexperienced UAV to AA fire more easily', () => {
    for (const [rank, chance] of [
      ['newbie', 0.39],
      ['elite', 0.29],
    ] as const) {
      const s = scenario(wing(rank, 3, { enemies: [{ kind: 'aa', at: [5, 4] }] }));
      const down = createCtx(s, scripted([justUnder(chance)]));
      aaFire(down);
      expect(eventsOf(down.events, 'uavDown')).toHaveLength(1);
      const safe = createCtx(s, scripted([justOver(chance)]));
      aaFire(safe);
      expect(eventsOf(safe.events, 'uavDown')).toHaveLength(0);
    }
  });

  it('gain 1 for every turn the UAV is in the air', () => {
    const r = act(scenario(wing('newbie')), { type: 'endTurn' }, NEVER);
    expect(r.state.units[0]?.xp).toBe(1);
    const ready = scenario({
      ...wing('newbie'),
      units: [{ kind: 'recon', at: [5, 9], rank: 'newbie', autoLaunch: false }],
    });
    expect(act(ready, { type: 'endTurn' }, NEVER).state.units[0]?.xp).toBe(0);
  });

  it('may lose the UAV of a Newbie or a Trained wing when it lands', () => {
    for (const [rank, risk] of [
      ['newbie', 0.15],
      ['trained', 0.03],
    ] as const) {
      const s = scenario(wing(rank, 1));
      const land = (roll: number) => {
        const ctx = createCtx(s, scripted([roll]));
        const u = ctx.s.units[0];
        if (u?.kind !== 'recon') throw new Error('no wing');
        landUav(ctx, u);
        return ctx;
      };
      const lost = land(justUnder(risk));
      expect(lost.events).toEqual([
        { type: 'uavCrashed', unitId: 1, hex: hexOf(s, 5, 9), center: hexOf(s, 5, 5) },
      ]);
      expect(lost.s.units[0]).toMatchObject({ uav: { status: 'lost', ordered: false } });
      // A new one is ordered at the next End turn, as after AA fire.
      const next = act(lost.s, { type: 'endTurn' }, NEVER);
      expect(eventsOf(next.events, 'uavOrdered')).toEqual([
        { type: 'uavOrdered', unitId: 1, auto: true },
      ]);
      const fine = land(justOver(risk));
      expect(eventsOf(fine.events, 'uavLanded')).toHaveLength(1);
    }
  });

  it('a Veteran lands without a roll', () => {
    for (const rank of ['veteran', 'elite'] as const) {
      const r = act(scenario(wing(rank, 1)), { type: 'endTurn' }, ALWAYS);
      expect(eventsOf(r.events, 'uavLanded')).toHaveLength(1);
      expect(eventsOf(r.events, 'uavCrashed')).toHaveLength(0);
    }
  });

  it('a recall is a landing too', () => {
    const s = act(scenario(wing('newbie')), { type: 'recallUav', unitId: 1 }).state;
    const lost = act(s, { type: 'endTurn' }, scripted([justUnder(0.15)], 0.999999));
    expect(eventsOf(lost.events, 'uavCrashed')).toHaveLength(1);
    expect(eventsOf(lost.events, 'uavRecalled')).toHaveLength(0);
    const fine = act(s, { type: 'endTurn' }, scripted([justOver(0.15)], 0.999999));
    expect(eventsOf(fine.events, 'uavRecalled')).toHaveLength(1);
  });

  it('nothing is lost when the wave ends', () => {
    const ctx = createCtx(scenario(wing('newbie', 3, { queue: [] })), ALWAYS);
    endCheck(ctx);
    expect(ctx.s.phase).toBe('planning');
    expect(ctx.s.units[0]).toMatchObject({ uav: { status: 'ready' }, xp: 0 });
  });
});

describe('outposts', () => {
  const spec = (rank: UnitRank, more: ScenarioSpec = {}): ScenarioSpec => ({
    units: [{ kind: 'outpost', at: [5, 8], rank }],
    enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    trucks: 0,
    queue,
    ...more,
  });

  it('shoot and are hit with the chances of their rank', () => {
    expect(perRank((r) => outpostHitChance(R, 'infantry', 'field', false, r))).toEqual([
      0.39, 0.52, 0.55, 0.57,
    ]);
    expect(perRank((r) => outpostHitChance(R, 'infantry', 'field', true, r))).toEqual([
      0.53, 0.71, 0.75, 0.78,
    ]);
    expect(perRank((r) => outpostRisk(R, 'infantry', 'field', r))).toEqual([
      0.85, 0.68, 0.65, 0.62,
    ]);
    const r = act(scenario(spec('newbie')), { type: 'endTurn' }, NEVER);
    expect(eventsOf(r.events, 'outpostFired')[0]).toMatchObject({ chance: 0.39 });
    expect(eventsOf(r.events, 'outpostMissed')[0]).toMatchObject({ chance: 0.85 });
  });

  it('gain 1 for a turn in position and 10 more for a turn of fighting', () => {
    const quiet = act(scenario(spec('newbie', { enemies: [] })), { type: 'endTurn' }, NEVER);
    expect(quiet.state.units[0]?.xp).toBe(1);
    const fight = act(scenario(spec('newbie')), { type: 'endTurn' }, NEVER);
    expect(fight.state.units[0]?.xp).toBe(11);
    expect(eventsOf(fight.events, 'unitPromoted')).toEqual([
      { type: 'unitPromoted', unitId: 1, rank: 'trained' },
    ]);
  });

  it('gain nothing on hold fire but the turn, nor on the road', () => {
    const hold = scenario(
      spec('newbie', {
        units: [{ kind: 'outpost', at: [5, 8], rank: 'newbie', holdFire: true }],
        enemies: [{ kind: 'infantry', at: [5, 6] }],
      }),
    );
    expect(act(hold, { type: 'endTurn' }, NEVER).state.units[0]?.xp).toBe(1);
    const digging = scenario(
      spec('newbie', {
        units: [{ kind: 'outpost', at: [5, 8], rank: 'newbie', deploy: 'travelling', to: [5, 3] }],
        enemies: [],
      }),
    );
    expect(act(digging, { type: 'endTurn' }, NEVER).state.units[0]?.xp).toBe(0);
  });

  it('a surprise attack counts as one turn of fighting', () => {
    const s = scenario(
      spec('newbie', {
        units: [{ kind: 'outpost', at: [5, 8], rank: 'newbie', holdFire: true }],
      }),
    );
    const shot = act(s, { type: 'attack', unitId: 1, enemyId: 2 }, scripted([justOver(0.53)]));
    expect(eventsOf(shot.events, 'outpostFired')[0]).toMatchObject({ chance: 0.53 });
    expect(act(shot.state, { type: 'endTurn' }, NEVER).state.units[0]?.xp).toBe(11);
  });
});

describe('a unit', () => {
  it('starts as Trained before wave 1, and as a Newbie when bought later', () => {
    const place = (spec: ScenarioSpec, unit: UnitKind) => {
      const s = scenario({ queue, ...spec });
      const r = act(s, { type: 'place', unit, hex: view(s).buildable[0] ?? 0 });
      // The rank it starts with is no promotion.
      expect(eventsOf(r.events, 'unitPromoted')).toEqual([]);
      return view(r.state).units[0];
    };
    for (const kind of UNIT_KINDS) {
      const xp = R.experience.thresholds[kind].trained;
      expect(place({ phase: 'planning', wave: 1 }, kind)).toMatchObject({ xp, rank: 'trained' });
      const newbie = { xp: 0, rank: 'newbie' };
      expect(place({ phase: 'wave', wave: 1 }, kind)).toMatchObject(newbie);
      expect(place({ phase: 'planning', wave: 2 }, kind)).toMatchObject(newbie);
    }
  });

  it('keeps its experience when it moves, and into the next wave', () => {
    const units = [
      { kind: 'outpost', at: [5, 8], rank: 'trained', deploy: 'travelling', to: [5, 3] },
    ] as const;
    const ctx = createCtx(scenario({ units }), NEVER);
    endCheck(ctx);
    expect(ctx.s.phase).toBe('planning');
    expect(ctx.s.units[0]).toMatchObject({
      hex: hexOf(ctx.s, 5, 3),
      xp: R.experience.thresholds.outpost.trained,
    });
  });
});
