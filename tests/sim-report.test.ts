import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/index.ts';
import {
  aggregateBot,
  buildReport,
  checkGates,
  killHeat,
  mean,
  renderHeatMap,
  toMarkdown,
  wilson,
} from '../src/sim/report.ts';
import { GameRecorder, type GameRecord } from '../src/sim/record.ts';
import { newGame } from '../src/core/index.ts';

function rec(over: Partial<GameRecord> = {}): GameRecord {
  return {
    bot: 'b',
    index: 0,
    seed: 's-0',
    result: 'defeat',
    wave: 2,
    totalWaves: 5,
    actions: 10,
    turnsPerWave: [10, 6],
    warehouseHitsPerWave: [0, 3],
    kills: 4,
    strikes: 4,
    duds: 1,
    supplyWasted: 10,
    killsByFpv: 3,
    killsByOutpost: 1,
    killsByKind: { infantry: 4, raider: 0, armor: 0, aa: 0, ew: 0, scout: 0, sapper: 0 },
    losses: { fpv: 1, recon: 0, outpost: 0, truck: 2 },
    truckDeliveries: 5,
    truckAmbushes: 1,
    truckOverruns: 1,
    trucksBought: 2,
    uavLost: 1,
    killSpots: [
      [1, 0],
      [1, 0],
      [2, 3],
      [2, 3],
    ],
    mapWidth: 3,
    mapHeight: 2,
    ...over,
  };
}

describe('wilson and mean', () => {
  it('matches known values', () => {
    const p = wilson(50, 100);
    expect(p.value).toBe(0.5);
    expect(p.low).toBeCloseTo(0.4038, 3);
    expect(p.high).toBeCloseTo(0.5962, 3);
    expect(wilson(0, 10).low).toBeCloseTo(0, 12);
    expect(wilson(10, 10).high).toBeCloseTo(1, 12);
    expect(wilson(0, 0)).toEqual({ value: 0, low: 0, high: 1 });
  });
  it('mean of nothing is 0', () => {
    expect(mean([])).toBe(0);
    expect(mean([1, 2, 6])).toBe(3);
  });
});

describe('aggregateBot', () => {
  const records = [
    rec({ index: 0 }),
    rec({
      index: 1,
      result: 'victory',
      wave: 5,
      turnsPerWave: [10, 14, 12, 16, 20],
      warehouseHitsPerWave: [0, 1, 0, 0, 0],
      supplyWasted: 20,
      strikes: 6,
      duds: 3,
      killsByFpv: 1,
      killsByOutpost: 3,
    }),
    rec({ index: 2, result: 'error', error: { message: 'boom', actionIndex: 7 } }),
  ];
  const b = aggregateBot('b', records);

  it('counts games, errors and wins, excluding errors from the rates', () => {
    expect(b.games).toBe(3);
    expect(b.errors).toBe(1);
    expect(b.victories).toBe(1);
    expect(b.winRate.value).toBe(0.5);
  });
  it('puts losses in the wave they happened', () => {
    expect(b.lossesPerWave).toEqual([0, 1, 0, 0, 0]);
  });
  it('averages turns and hits only over games that played the wave', () => {
    expect(b.avgTurnsPerWave).toEqual([10, 10, 12, 16, 20]);
    expect(b.avgWarehouseHitsPerWave).toEqual([0, 2, 0, 0, 0]);
  });
  it('computes shares and averages', () => {
    expect(b.avgSupplyWasted).toBe(15);
    expect(b.avgDronesFired).toBe(5);
    expect(b.dudShare).toBe(4 / 10);
    expect(b.killShare.fpv).toBe(4 / 8);
    expect(b.killShare.outpost).toBe(4 / 8);
    expect(b.avgLosses.truck).toBe(2);
    expect(b.trucks.avgDeliveries).toBe(5);
    expect(b.trucks.avgBought).toBe(2);
    expect(b.avgUavLost).toBe(1);
  });
  it('handles a strategy with no games played', () => {
    const e = aggregateBot('none', []);
    expect(e.winRate.value).toBe(0);
    expect(e.heat).toEqual([]);
  });
});

describe('kill heat', () => {
  it('counts kills per wave, finds centroids and measures movement', () => {
    const heat = killHeat([rec(), rec()], 3, 2, 3);
    expect(heat[0]?.counts).toEqual([4, 0, 0, 0, 0, 0]);
    expect(heat[0]?.centroid).toEqual({ col: 0, row: 0 });
    expect(heat[1]?.counts).toEqual([0, 0, 0, 4, 0, 0]);
    expect(heat[1]?.centroid).toEqual({ col: 0, row: 1 });
    expect(heat[1]?.centroidShift).toBe(1);
    expect(heat[1]?.similarityToPrevious).toBe(0);
    expect(heat[2]?.total).toBe(0);
    expect(heat[2]?.centroid).toBeNull();
    expect(heat[2]?.similarityToPrevious).toBeNull();
  });
  it('reports similarity 1 for identical zones', () => {
    const same = rec({
      killSpots: [
        [1, 4],
        [2, 4],
      ],
    });
    expect(killHeat([same], 3, 2, 2)[1]?.similarityToPrevious).toBeCloseTo(1);
  });
  it('renders an ASCII hex grid', () => {
    const art = renderHeatMap([9, 0, 0, 0, 3, 0], 3, 2);
    expect(art).toBe('9   .   .\n  .   3   .');
  });
});

describe('recorder', () => {
  it('folds events into counters', () => {
    const r = new GameRecorder();
    const ev = (e: GameEvent): GameEvent => e;
    r.record([
      ev({ type: 'waveStarted', wave: 1 }),
      ev({ type: 'turnStarted', wave: 1, turn: 2 }),
      ev({ type: 'enemyKilled', enemyId: 1, enemyKind: 'infantry', hex: 7, by: 'fpv' }),
      ev({ type: 'enemyKilled', enemyId: 2, enemyKind: 'raider', hex: 8, by: 'outpost' }),
      ev({ type: 'warehouseHit', hex: 1, enemyId: 3, enemyKind: 'infantry', hitsLeft: 2 }),
      ev({
        type: 'unitOverrun',
        unitId: 4,
        unitKind: 'fpv',
        hex: 2,
        enemyId: 3,
        enemyKind: 'raider',
      }),
      ev({ type: 'outpostDestroyed', unitId: 5, hex: 3 }),
      ev({
        type: 'truckOverrun',
        truckId: 6,
        hex: 3,
        enemyId: 3,
        enemyKind: 'raider',
        cargoLost: 1,
      }),
      ev({
        type: 'truckAmbushed',
        truckId: 7,
        hex: 3,
        enemyId: 3,
        enemyKind: 'infantry',
        cargoLost: 0,
      }),
      ev({
        type: 'truckDelivered',
        truckId: 7,
        unitId: 1,
        hex: 1,
        cargo: 'drones',
        crates: 1,
        surplus: 0,
      }),
      ev({ type: 'truckBought', truckId: null, cost: 6 }),
      ev({ type: 'uavDown', unitId: 9, center: 4, enemyId: null }),
      ev({ type: 'waveStarted', wave: 2 }),
    ]);
    const out = r.finish('x', 3, newGame('rec'), 5);
    expect(out.turnsPerWave).toEqual([2, 1]);
    expect(out.warehouseHitsPerWave).toEqual([1, 0]);
    expect(out.killsByFpv).toBe(1);
    expect(out.killsByOutpost).toBe(1);
    expect(out.killsByKind.raider).toBe(1);
    expect(out.killSpots).toEqual([
      [1, 7],
      [1, 8],
    ]);
    expect(out.losses).toEqual({ fpv: 1, recon: 0, outpost: 1, truck: 2 });
    expect(out.truckOverruns).toBe(1);
    expect(out.truckAmbushes).toBe(1);
    expect(out.truckDeliveries).toBe(1);
    expect(out.trucksBought).toBe(1);
    expect(out.uavLost).toBe(1);
    expect(out.actions).toBe(1);
    expect(out.index).toBe(3);
  });
});

describe('report and gates', () => {
  const meta = { games: 2, seed: 'x', bots: ['b', 'c'], totalWaves: 5 };
  const timing = { elapsedMs: 1500, workers: 2 };
  const records = [
    rec({ bot: 'c', index: 1 }),
    rec({ bot: 'b', index: 1, result: 'victory', wave: 5 }),
    rec({ bot: 'b', index: 0, result: 'error', error: { message: 'oops', actionIndex: 3 } }),
    rec({ bot: 'c', index: 0 }),
  ];
  const report = buildReport(meta, records, timing);

  it('orders strategies as requested and collects errors with seed and action', () => {
    expect(report.bots.map((b) => b.bot)).toEqual(['b', 'c']);
    expect(report.errors).toEqual([{ bot: 'b', seed: 's-0', actionIndex: 3, message: 'oops' }]);
  });
  it('does not depend on record order', () => {
    const shuffled = buildReport(meta, [...records].reverse(), timing);
    expect(JSON.stringify(shuffled)).toBe(JSON.stringify(report));
  });
  it('renders Markdown with the key sections', () => {
    const md = toMarkdown(report);
    for (const h of [
      '## Summary',
      '## Wave reached',
      '## Turns per wave',
      '## Trucks',
      '## Where enemies die',
      '## Errors (1)',
    ]) {
      expect(md).toContain(h);
    }
    expect(md).toContain('| b | 2 |');
    expect(md).toContain('```');
  });
  it('checks win-rate gates', () => {
    expect(checkGates(report, { bot: 'b', min: 0.5 })).toEqual([]);
    expect(checkGates(report, { bot: 'c', min: 0.1 })).toHaveLength(1);
    expect(checkGates(report, { bot: 'c', max: 0.1 })).toEqual([]);
    expect(checkGates(report, { bot: 'b', max: 0.9 })).toHaveLength(1);
    expect(checkGates(report, { bot: 'zzz', min: 0.1 })[0]).toMatch(/not simulated/);
  });
});
