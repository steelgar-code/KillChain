import { describe, expect, it } from 'vitest';
import { createCtx } from '../src/core/context.ts';
import { collectIncome } from '../src/core/economy.ts';
import { newGame } from '../src/core/game.ts';
import { prepareWave, spawnEnemies } from '../src/core/waves.ts';
import { BASE_RULES, SECTOR_IDS } from '../src/data/index.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  openMap,
  scenario,
  scripted,
  tryAct,
  unitAt,
} from './helpers/scenario.ts';

const villageMap = (): string[] => {
  const rows = openMap();
  rows[10] = '.V.V.V.....';
  rows[3] = '.V.........';
  return rows;
};

describe('economy (original spec, "Supply and economy"; DESIGN.md 6.1)', () => {
  it('income is a fixed amount per wave turn; villages give nothing', () => {
    expect(BASE_RULES.economy.incomePerTurn).toBe(5);
    for (const map of [villageMap(), openMap()]) {
      const ctx = createCtx(scenario({ map, supply: 0 }));
      collectIncome(ctx);
      expect(ctx.s.supply).toBe(5);
      expect(ctx.events).toEqual([{ type: 'income', amount: 5, gained: 5, wasted: 0, supply: 5 }]);
    }
  });

  it('caps the pool at 30 and counts the waste', () => {
    const ctx = createCtx(scenario({ map: villageMap(), supply: 28 }));
    collectIncome(ctx);
    expect(ctx.s.supply).toBe(30);
    expect(ctx.s.stats.supplyWasted).toBe(3);
    expect(ctx.events).toEqual([{ type: 'income', amount: 5, gained: 2, wasted: 3, supply: 30 }]);
  });

  it('every wave turn pays the income, even with enemies walking through villages', () => {
    const rows = openMap();
    rows[2] = 'VVVVVVVVVVV';
    rows[3] = 'VVVVVVVVVVV';
    let s = scenario({
      map: rows,
      supply: 0,
      queue: [{ kind: 'infantry', sector: 'N' }],
      enemies: [
        { kind: 'infantry', at: [5, 1] },
        { kind: 'raider', at: [3, 1] },
      ],
    });
    const gains: number[] = [];
    const types = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const r = act(s, { type: 'endTurn' });
      gains.push(eventsOf(r.events, 'income')[0]?.gained ?? -1);
      for (const e of r.events) types.add(e.type);
      s = r.state;
    }
    expect(gains).toEqual([5, 5, 5]);
    expect(types.has('villageRaided')).toBe(false);
    expect(Object.keys(s)).not.toContain('raided');
  });

  it('cancelling a placement in planning refunds the full price (DESIGN.md 6.6)', () => {
    const s = scenario({
      phase: 'planning',
      supply: 0,
      units: [
        { kind: 'fpv', at: [5, 5], deploy: 'reserve', to: [5, 5] },
        { kind: 'recon', at: [6, 5], deploy: 'reserve', to: [6, 5] },
        { kind: 'outpost', at: [7, 5], deploy: 'reserve', to: [7, 5] },
      ],
    });
    const refunds = [1, 2, 3].map(
      (id) =>
        eventsOf(act(s, { type: 'cancelUnitOrder', unitId: id }).events, 'placementCancelled')[0]
          ?.refund,
    );
    expect(refunds).toEqual([8, 10, 6]);
    expect(
      tryAct(scenario({ units: [{ kind: 'fpv', at: [5, 5] }] }), { type: 'returnUnit', unitId: 1 }),
    ).toMatchObject({ reason: 'notPlanning' });
  });

  it('placing a unit costs its price', () => {
    const s = scenario({ phase: 'planning', supply: 30 });
    const r = act(s, { type: 'place', unit: 'recon', hex: hexOf(s, 5, 9) });
    expect(r.state.supply).toBe(20);
    expect(r.state.units[0]).toMatchObject({ kind: 'recon', uav: { status: 'ready' } });
    expect(
      act(s, { type: 'place', unit: 'fpv', hex: hexOf(s, 5, 9) }).state.units[0],
    ).toMatchObject({ kind: 'fpv', stock: 2, launches: 0 });
    expect(
      act(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 9) }).state.units[0],
    ).toMatchObject({ kind: 'outpost', hp: 2, holdFire: true, revealed: false });
  });
});

describe('waves, spawning and intel', () => {
  it('builds the queue from the wave table, shuffled, from 1 or 2 sectors', () => {
    for (let seed = 0; seed < 40; seed++) {
      const s = newGame(seed);
      expect(s.queue).toHaveLength(5);
      expect(s.queue.every((q) => q.kind === 'infantry')).toBe(true);
      const sectors = new Set(s.queue.map((q) => q.sector));
      expect(sectors.size).toBeLessThanOrEqual(2);
      for (const sector of sectors) expect(s.intel.sectors).toContain(sector);
    }
  });

  it('intel: count +-1 (min 2), kinds present, sectors in table order', () => {
    const counts = new Set<number>();
    for (let seed = 0; seed < 60; seed++) {
      const s = newGame(seed);
      counts.add(s.intel.estimatedCount);
      expect(s.intel.kinds).toEqual(['infantry']);
      expect(s.intel.wave).toBe(1);
      const order = s.intel.sectors.map((id) => SECTOR_IDS.indexOf(id));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
    expect([...counts].sort()).toEqual([4, 5, 6]);
  });

  it('with one real sector, adds a false second sector 60% of the time', () => {
    // Rolls: 2 sectors? no (>= 0.5); pick sector; false sector? per roll; pick; ...
    const one = (falseRoll: number) => {
      const ctx = createCtx(scenario({ wave: 1 }), scripted([0.9, 0, falseRoll], 0));
      prepareWave(ctx);
      return ctx.s;
    };
    const withFalse = one(0.59);
    expect(withFalse.intel.sectors).toHaveLength(2);
    expect(new Set(withFalse.queue.map((q) => q.sector)).size).toBe(1);
    expect(one(0.61).intel.sectors).toHaveLength(1);
  });

  it('two real sectors are shown without a false one', () => {
    const ctx = createCtx(scenario({ wave: 5 }), scripted([0.1, 0, 0], 0.5));
    prepareWave(ctx);
    expect(ctx.s.intel.sectors).toHaveLength(2);
    expect(ctx.s.queue).toHaveLength(9);
    // Wave 5 brings the AA team (DESIGN.md 6.8).
    expect(ctx.s.intel.kinds).toEqual(['infantry', 'raider', 'aa']);
  });

  it('never estimates fewer than 2', () => {
    const tiny = {
      ...BASE_RULES,
      waves: [{ composition: { infantry: 1 }, note: 'tiny' }],
    };
    const base = createCtx(scenario({ wave: 1 }), NEVER);
    const ctx = { ...base, rules: tiny, rng: { ...base.rng, intBetween: () => -1 } };
    prepareWave(ctx);
    expect(ctx.s.intel.estimatedCount).toBe(2);
  });

  it('spawns up to 2 per turn in the enemy sector, skipping full hexes', () => {
    const s = scenario({
      turn: 2,
      queue: [
        { kind: 'infantry', sector: 'W' },
        { kind: 'raider', sector: 'W' },
        { kind: 'armor', sector: 'W' },
      ],
    });
    const ctx = createCtx(s, scripted([0, 0]));
    spawnEnemies(ctx);
    expect(ctx.s.enemies.map((e) => [e.kind, e.hex, e.hp, e.detected])).toEqual([
      ['infantry', hexOf(s, 0, 3), 1, false],
      ['raider', hexOf(s, 0, 3), 1, false],
    ]);
    expect(ctx.s.queue).toHaveLength(1);
    const next = createCtx(ctx.s, scripted([0]));
    spawnEnemies(next);
    expect(next.s.enemies[2]?.hex).toBe(hexOf(s, 0, 4));
  });

  it('armor never arrives on a hex with other armor (DESIGN.md 6.26)', () => {
    const s = scenario({
      turn: 2,
      queue: [
        { kind: 'armor', sector: 'W' },
        { kind: 'armor', sector: 'W' },
      ],
    });
    const ctx = createCtx(s, scripted([0, 0]));
    spawnEnemies(ctx);
    expect(ctx.s.enemies.map((e) => e.hex)).toEqual([hexOf(s, 0, 3), hexOf(s, 0, 4)]);
  });

  it('wave 1 opens with 3 enemy units, then 2 a turn; other waves 2 (DESIGN.md 6.11)', () => {
    const spawned = (wave: number, turn: number): number => {
      const queue = Array.from({ length: 5 }, () => ({ kind: 'infantry', sector: 'W' }) as const);
      const ctx = createCtx(scenario({ wave, turn, queue }));
      spawnEnemies(ctx);
      return ctx.s.enemies.length;
    };
    expect(spawned(1, 1)).toBe(3);
    expect(spawned(1, 2)).toBe(2);
    expect(spawned(2, 1)).toBe(2);
  });

  it('stops spawning when the head of the queue has no free hex', () => {
    const s = scenario({
      queue: [
        { kind: 'infantry', sector: 'N' },
        { kind: 'infantry', sector: 'W' },
      ],
      enemies: [
        { kind: 'infantry', at: [4, 0] },
        { kind: 'infantry', at: [4, 0] },
        { kind: 'infantry', at: [5, 0] },
        { kind: 'infantry', at: [5, 0] },
        { kind: 'infantry', at: [6, 0] },
        { kind: 'infantry', at: [6, 0] },
      ],
    });
    const ctx = createCtx(s, scripted([]));
    spawnEnemies(ctx);
    expect(ctx.s.queue).toHaveLength(2);
  });

  it('an enemy spawning on a truck destroys it', () => {
    const s = scenario({
      trucks: [{ at: [0, 3], status: 'returning' }],
      queue: [{ kind: 'infantry', sector: 'W' }],
    });
    const ctx = createCtx(s, scripted([0]));
    spawnEnemies(ctx);
    expect(ctx.s.trucks).toHaveLength(0);
    expect(eventsOf(ctx.events, 'truckOverrun')).toHaveLength(1);
  });
});

describe('turn resolution (DESIGN.md 2.5)', () => {
  it('startWave: turn 1, spawn, detection and logistics', () => {
    const s = newGame('start');
    const r = act(s, { type: 'startWave' }, ALWAYS);
    expect(r.state.phase).toBe('wave');
    expect(r.state.turn).toBe(1);
    expect(r.state.enemies.length).toBe(3);
    expect(r.state.queue.length).toBe(2);
    expect(r.events.slice(0, 2)).toEqual([
      { type: 'waveStarted', wave: 1 },
      { type: 'turnStarted', wave: 1, turn: 1 },
    ]);
    expect(eventsOf(r.events, 'income')).toHaveLength(0);
  });

  it('runs the steps in order: AA, movement, combat, turn+1, spawn, upkeep, detection, logistics', () => {
    const s = scenario({
      supply: 10,
      units: [
        { kind: 'outpost', at: [5, 6] },
        { kind: 'fpv', at: [8, 11], stock: 3 },
        { kind: 'outpost', at: [9, 9], holdFire: true },
        {
          kind: 'recon',
          at: [5, 10],
          uav: { status: 'flying', center: hexOf(scenario(), 2, 3), turnsLeft: 3 },
        },
      ],
      enemies: [
        { kind: 'aa', at: [2, 1] },
        { kind: 'infantry', at: [5, 4] },
        // Walks within sight of the quiet outpost at (9, 9).
        { kind: 'infantry', at: [8, 8] },
      ],
      queue: [{ kind: 'infantry', sector: 'E' }],
    });
    const r = act(s, { type: 'endTurn' }, ALWAYS);
    const order = [
      'uavDown',
      'enemyMoved',
      'outpostFired',
      'turnStarted',
      'enemySpawned',
      'income',
      'enemySpotted',
      'truckDispatched',
    ];
    const positions = order.map((t) => r.events.findIndex((e) => e.type === t));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(r.state.turn).toBe(2);
  });

  it('upkeep: UAV timers tick, launch flags reset, recharge completes', () => {
    const base = scenario();
    const s = scenario({
      units: [
        { kind: 'fpv', at: [3, 9], stock: 4, launches: 1 },
        {
          kind: 'recon',
          at: [5, 10],
          uav: { status: 'flying', center: hexOf(base, 5, 8), turnsLeft: 1 },
        },
        { kind: 'recon', at: [7, 10], uav: { status: 'recharging', turnsLeft: 1 } },
        {
          kind: 'recon',
          at: [8, 10],
          uav: { status: 'flying', center: hexOf(base, 8, 8), turnsLeft: 4 },
        },
      ],
      enemies: [{ kind: 'infantry', at: [0, 0] }],
    });
    const r = act(s, { type: 'endTurn' });
    const summary = r.state.units.map((u) =>
      u.kind === 'recon' ? u.uav : u.kind === 'fpv' ? { launches: u.launches } : null,
    );
    expect(summary).toEqual([
      { launches: 0 },
      { status: 'recharging', turnsLeft: 3 },
      { status: 'ready' },
      { status: 'flying', center: hexOf(base, 8, 8), turnsLeft: 3 },
    ]);
    expect(eventsOf(r.events, 'uavLanded')).toEqual([
      { type: 'uavLanded', unitId: 2, rechargeTurns: 3 },
    ]);
    expect(eventsOf(r.events, 'uavReady')).toEqual([{ type: 'uavReady', unitId: 3 }]);
  });

  it('a UAV launched before the wave flies for 6 turns, then recharges 3', () => {
    let s = scenario({
      phase: 'planning',
      // Far from every lane of the east sector, so no enemy overruns it.
      units: [{ kind: 'recon', at: [0, 14] }],
      queue: Array.from({ length: 30 }, () => ({
        kind: 'infantry' as const,
        sector: 'E' as const,
      })),
    });
    s = act(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 2, 9) }).state;
    s = act(s, { type: 'startWave' }).state;
    const states: string[] = [];
    for (let t = 0; t < 10; t++) {
      const u = unitAt(s, 0, 14);
      states.push(u.kind === 'recon' ? u.uav.status : '');
      s = act(s, { type: 'endTurn' }).state;
    }
    expect(states).toEqual([
      'flying',
      'flying',
      'flying',
      'flying',
      'flying',
      'flying',
      'recharging',
      'recharging',
      'recharging',
      'ready',
    ]);
  });

  it('wave cleared: bonus, outposts heal, UAVs ready, danger decays, new intel', () => {
    const base = scenario();
    const s = scenario({
      map: villageMap(),
      supply: 10,
      danger: [[4, 4, 2]],
      units: [
        { kind: 'outpost', at: [5, 5], hp: 1 },
        {
          kind: 'recon',
          at: [5, 10],
          uav: { status: 'flying', center: hexOf(base, 5, 8), turnsLeft: 2 },
        },
        { kind: 'recon', at: [6, 10], uav: { status: 'recharging', turnsLeft: 2 } },
        // Far away: the truck sent with its UAV is still on the road at the clear.
        { kind: 'recon', at: [7, 6], uav: { status: 'lost', ordered: true } },
      ],
      enemies: [{ kind: 'infantry', at: [5, 12] }],
    });
    const r = act(s, { type: 'endTurn' });
    const st = r.state;
    expect(st.phase).toBe('planning');
    expect(st.wave).toBe(2);
    expect(st.turn).toBe(0);
    expect(st.warehouseHits).toBe(2);
    expect(eventsOf(r.events, 'waveCleared')).toEqual([{ type: 'waveCleared', wave: 1, bonus: 5 }]);
    // 10 + 5 income - 4 (UAV crates) + 4 refund + 5 bonus.
    expect(eventsOf(r.events, 'truckDispatched')).toHaveLength(1);
    expect(eventsOf(r.events, 'truckReturned')).toEqual([
      { type: 'truckReturned', truckId: 5, refund: 4 },
    ]);
    expect(st.supply).toBe(20);
    expect(unitAt(st, 5, 5)).toMatchObject({ hp: 2 });
    expect(st.units.map((u) => (u.kind === 'recon' ? u.uav.status : null))).toEqual([
      null,
      'ready',
      'ready',
      'lost',
    ]);
    // Every UAV starts the new wave by the player's hand (DESIGN.md 6.22).
    expect(st.units.map((u) => u.kind === 'recon' && u.autoLaunch)).not.toContain(true);
    expect(st.danger[hexOf(st, 4, 4)]).toBeCloseTo(1.7);
    expect(st.intel.wave).toBe(2);
    expect(st.intel.kinds).toEqual(['infantry', 'raider']);
    expect(st.queue).toHaveLength(7);
  });

  it('defeat when the warehouse takes its third hit', () => {
    const s = scenario({
      warehouseHits: 1,
      enemies: [{ kind: 'infantry', at: [5, 12] }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const r = act(s, { type: 'endTurn' });
    expect(r.state.phase).toBe('over');
    expect(r.state.outcome).toBe('defeat');
    expect(r.events.at(-1)).toEqual({ type: 'gameOver', outcome: 'defeat' });
    expect(tryAct(r.state, { type: 'endTurn' })).toMatchObject({ reason: 'gameOver' });
  });

  it('defeat takes precedence over clearing the wave', () => {
    const s = scenario({ warehouseHits: 1, enemies: [{ kind: 'infantry', at: [5, 12] }] });
    const r = act(s, { type: 'endTurn' });
    expect(r.state.outcome).toBe('defeat');
    expect(eventsOf(r.events, 'waveCleared')).toHaveLength(0);
  });

  it('victory when the last wave is cleared', () => {
    const last = BASE_RULES.waves.length;
    const s = scenario({
      wave: last,
      units: [{ kind: 'fpv', at: [5, 9] }],
      enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
    });
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, () => 0);
    expect(r.state.phase).toBe('over');
    expect(r.state.outcome).toBe('victory');
    expect(r.events.slice(-2)).toEqual([
      { type: 'waveCleared', wave: last, bonus: 0 },
      { type: 'gameOver', outcome: 'victory' },
    ]);
  });
});
