/**
 * The effects timeline (src/client/effects.ts): which visible events become
 * floating texts, tracers, pings and movement tweens, and when.
 */
import { describe, expect, it } from 'vitest';
import { view, type GameEvent } from '../../src/core/index.ts';
import {
  DEFAULT_TIMING,
  EffectQueue,
  MAX_TEXT_SLOT,
  enemyKey,
  scheduleEffects,
  truckKey,
  type Effect,
  type TextEffect,
} from '../../src/client/effects.ts';
import { scenario } from '../helpers/scenario.ts';

const AFTER = view(scenario({ units: [{ kind: 'fpv', at: [5, 9] }] }));
const STEP = DEFAULT_TIMING.stepMs;
const REDUCED = { ...DEFAULT_TIMING, reducedMotion: true };

const strike = (outcome: 'hit' | 'kill' | 'dud'): GameEvent => ({
  type: 'strike',
  unitId: 1,
  from: 10,
  enemyId: 5,
  enemyKind: 'infantry',
  target: 20,
  chance: 0.75,
  outcome,
  streakBonus: 0,
  possibleJamming: false,
});
const enemyStep = (enemyId: number, from: number, to: number): GameEvent => ({
  type: 'enemyMoved',
  enemyId,
  enemyKind: 'raider',
  from,
  to,
  tracked: true,
});
const truckStep = (truckId: number, from: number, to: number): GameEvent => ({
  type: 'truckMoved',
  truckId,
  from,
  to,
});

const texts = (effects: readonly Effect[]): TextEffect[] =>
  effects.filter((e): e is TextEffect => e.kind === 'text');

describe('scheduleEffects', () => {
  it('shows a tracer and the outcome of a strike', () => {
    for (const [outcome, label, tone] of [
      ['hit', 'HIT', 'good'],
      ['kill', 'KILL', 'good'],
      ['dud', 'MISS', 'neutral'],
    ] as const) {
      const fx = scheduleEffects([strike(outcome)], AFTER, 1000);
      expect(fx).toEqual([
        { kind: 'trail', from: 10, to: 20, tone: 'good', start: 1000, duration: 300 },
        {
          kind: 'text',
          hex: 20,
          text: label,
          tone,
          start: 1250,
          duration: DEFAULT_TIMING.textMs,
          slot: 0,
        },
      ]);
    }
  });

  it('labels losses, contacts and deliveries', () => {
    const events: GameEvent[] = [
      { type: 'uavDown', unitId: 2, center: 30, enemyId: null },
      { type: 'warehouseHit', hex: 100, enemyId: null, enemyKind: 'raider', hitsLeft: 2 },
      {
        type: 'truckAmbushed',
        truckId: 4,
        hex: 50,
        enemyId: 9,
        enemyKind: 'infantry',
        cargoLost: 2,
      },
      {
        type: 'truckDelivered',
        truckId: 4,
        unitId: 1,
        hex: 60,
        cargo: 'drones',
        crates: 2,
        surplus: 0,
      },
      {
        type: 'unitOverrun',
        unitId: 1,
        unitKind: 'fpv',
        hex: 61,
        enemyId: null,
        enemyKind: 'armor',
      },
      {
        type: 'outpostDamaged',
        unitId: 3,
        hex: 62,
        damage: 1,
        chance: 0.65,
        hp: 1,
        enemyId: 1,
        enemyKind: 'infantry',
      },
      { type: 'truckMined', truckId: 4, hex: 63, cargoLost: 1 },
      { type: 'lullRestock', unitId: 1, drones: 2, cost: 4 },
    ];
    const labels = texts(scheduleEffects(events, AFTER, 0)).map((t) => [t.text, t.tone]);
    expect(labels).toEqual([
      ['UAV DOWN', 'bad'],
      ['WAREHOUSE HIT', 'bad'],
      ['AMBUSH', 'bad'],
      ['DELIVERED', 'supply'],
      ['LOST', 'bad'],
      ['−1', 'bad'],
      ['MINED', 'bad'],
      ['+2', 'supply'],
    ]);
    const restock = texts(scheduleEffects(events, AFTER, 0)).at(-1);
    expect(restock?.hex).toBe(AFTER.units[0]?.hex);
  });

  it('pings sightings and UAV taskings', () => {
    const fx = scheduleEffects(
      [
        { type: 'enemySpotted', enemyId: 1, enemyKind: 'aa', hex: 7, cause: 'sensor' },
        { type: 'uavLaunched', unitId: 2, center: 8 },
      ],
      AFTER,
      0,
    );
    expect(fx.map((e) => e.kind === 'ping' && [e.hex, e.tone])).toEqual([
      [7, 'bad'],
      [8, 'info'],
    ]);
  });

  it('shows mine strikes, mined trucks, mine sightings and scouted outposts', () => {
    const fx = scheduleEffects(
      [
        {
          type: 'mineStrike',
          unitId: 1,
          from: 10,
          hex: 20,
          chance: 0.75,
          streakBonus: 0,
          outcome: 'cleared',
          possibleJamming: false,
        },
        { type: 'truckMined', truckId: 4, hex: 21, cargoLost: 2 },
        { type: 'mineRevealed', hex: 22, cause: 'sensor' },
        { type: 'minePlanted', hex: 23, enemyId: null },
        { type: 'outpostRevealed', unitId: 3, hex: 24, cause: 'scouted', enemyId: null },
        { type: 'outpostRevealed', unitId: 3, hex: 25, cause: 'fired', enemyId: null },
      ],
      AFTER,
      0,
    );
    expect(fx.find((e) => e.kind === 'trail')).toMatchObject({ from: 10, to: 20 });
    expect(texts(fx).map((t) => [t.hex, t.text, t.tone])).toEqual([
      [20, 'CLEARED', 'good'],
      [21, 'MINED', 'bad'],
      [24, 'SCOUTED', 'bad'],
    ]);
    const pings = fx.flatMap((e) => (e.kind === 'ping' ? [e.hex] : []));
    expect(pings).toEqual([22, 23]);
  });

  it('ignores events without a map effect', () => {
    const quiet: GameEvent[] = [
      { type: 'turnStarted', wave: 1, turn: 2 },
      { type: 'income', amount: 3, gained: 3, wasted: 0, supply: 20 },
      { type: 'waveStarted', wave: 1 },
    ];
    expect(scheduleEffects(quiet, AFTER, 0)).toEqual([]);
  });

  it('moves each entity along its steps and fires contacts when the step ends', () => {
    const fx = scheduleEffects(
      [
        enemyStep(1, 0, 11),
        enemyStep(2, 5, 16),
        enemyStep(1, 11, 22),
        { type: 'warehouseHit', hex: 22, enemyId: 1, enemyKind: 'raider', hitsLeft: 2 },
        strike('hit'),
      ],
      AFTER,
      100,
    );
    expect(fx.filter((e) => e.kind === 'move')).toEqual([
      { kind: 'move', key: enemyKey(1), path: [0, 11, 22], start: 100, duration: 2 * STEP },
      { kind: 'move', key: enemyKey(2), path: [5, 16], start: 100, duration: STEP },
    ]);
    const hit = texts(fx).find((t) => t.text === 'WAREHOUSE HIT');
    expect(hit?.start).toBe(100 + 2 * STEP);
    // The strike waits for the movement block to finish.
    const trail = fx.find((e) => e.kind === 'trail');
    expect(trail?.start).toBe(100 + 2 * STEP);
  });

  it('plays truck movement after enemy movement', () => {
    const fx = scheduleEffects(
      [enemyStep(1, 0, 11), truckStep(3, 99, 88), truckStep(3, 88, 77)],
      AFTER,
      0,
    );
    const truck = fx.find((e) => e.kind === 'move' && e.key === truckKey(3));
    expect(truck).toMatchObject({ path: [99, 88, 77], start: STEP, duration: 2 * STEP });
  });

  it('drops tweens and delays under reduced motion', () => {
    const fx = scheduleEffects(
      [
        enemyStep(1, 0, 11),
        enemyStep(1, 11, 22),
        { type: 'warehouseHit', hex: 22, enemyId: 1, enemyKind: 'raider', hitsLeft: 2 },
      ],
      AFTER,
      50,
      REDUCED,
    );
    expect(fx.some((e) => e.kind === 'move')).toBe(false);
    expect(texts(fx)[0]?.start).toBe(50);
  });

  it('stacks different texts on the same hex and counts repeats', () => {
    const hit = (hitsLeft: number): GameEvent => ({
      type: 'warehouseHit',
      hex: 100,
      enemyId: null,
      enemyKind: 'raider',
      hitsLeft,
    });
    const lost = (unitId: number, hex: number): GameEvent => ({
      type: 'outpostDestroyed',
      unitId,
      hex,
    });
    const fx = texts(
      scheduleEffects(
        [
          hit(2),
          lost(1, 100),
          hit(1),
          hit(0),
          { type: 'uavDown', unitId: 2, center: 100, enemyId: null },
          {
            type: 'truckAmbushed',
            truckId: 3,
            hex: 100,
            enemyId: 4,
            enemyKind: 'aa',
            cargoLost: 0,
          },
          { type: 'truckMined', truckId: 6, hex: 100, cargoLost: 0 },
          lost(5, 101),
        ],
        AFTER,
        0,
      ),
    );
    expect(fx.map((t) => [t.hex, t.text, t.slot])).toEqual([
      [100, 'WAREHOUSE HIT ×3', 0],
      [100, 'LOST', 1],
      [100, 'UAV DOWN', 2],
      [100, 'AMBUSH', 3],
      [100, 'MINED', 3],
      [101, 'LOST', 0],
    ]);
  });
});

describe('EffectQueue', () => {
  it('reports active effects and prunes finished ones', () => {
    const q = new EffectQueue();
    q.push(scheduleEffects([strike('kill')], AFTER, 0));
    expect(q.busy(0)).toBe(true);
    expect(q.active(400)).toHaveLength(1); // the trail ended at 300
    expect(q.busy(250 + DEFAULT_TIMING.textMs)).toBe(false);
    q.push(scheduleEffects([strike('dud')], AFTER, 0));
    q.clear();
    expect(q.busy(0)).toBe(false);
  });

  it('answers where a tweened entity is', () => {
    const q = new EffectQueue();
    q.push(scheduleEffects([enemyStep(1, 0, 11), enemyStep(1, 11, 22)], AFTER, 1000));
    expect(q.movement(enemyKey(1), 900)).toEqual({ path: [0, 11, 22], t: 0 });
    expect(q.movement(enemyKey(1), 1000 + STEP)?.t).toBeCloseTo(0.5);
    expect(q.movement(enemyKey(1), 1000 + 2 * STEP)).toBeNull();
    expect(q.movement(enemyKey(2), 1000)).toBeNull();
  });

  it('stacks texts above those of earlier actions still showing', () => {
    const q = new EffectQueue();
    const lost: GameEvent = { type: 'outpostDestroyed', unitId: 3, hex: 40 };
    const bumped: GameEvent = {
      type: 'outpostBumped',
      unitId: 3,
      hex: 40,
      enemyId: null,
      enemyKind: 'raider',
      enemyHex: 41,
    };
    q.push(scheduleEffects([bumped, lost], AFTER, 0));
    q.push(scheduleEffects([lost], AFTER, 300));
    q.push(scheduleEffects([{ type: 'outpostDestroyed', unitId: 4, hex: 41 }], AFTER, 300));
    q.push(scheduleEffects([lost], AFTER, 10_000));
    const slots = texts(q.active(0)).map((t) => [t.hex, t.slot, t.start]);
    expect(slots).toEqual([
      [40, 0, 0],
      [40, 1, 0],
      [40, 2, 300],
      [41, 0, 300],
      [40, 0, 10_000],
    ]);
    for (let i = 0; i < 5; i++) q.push(scheduleEffects([lost], AFTER, 400));
    expect(Math.max(...texts(q.active(0)).map((t) => t.slot))).toBe(MAX_TEXT_SLOT);
  });
});
