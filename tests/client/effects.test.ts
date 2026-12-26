/**
 * The effects timeline (src/client/effects.ts): which visible events become
 * floating texts, tracers, pings and movement tweens, and when.
 */
import { describe, expect, it } from 'vitest';
import { view, type GameEvent, type PlayerView } from '../../src/core/index.ts';
import {
  DEFAULT_TIMING,
  EffectQueue,
  MAX_TEXT_SLOT,
  enemyKey,
  scheduleEffects,
  timingFor,
  truckKey,
  unitKey,
  type AnimationSpeed,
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
      const land = 1000 + DEFAULT_TIMING.strikeMs;
      expect(fx.filter((e) => e.kind !== 'burst')).toEqual([
        {
          kind: 'trail',
          by: 'drone',
          from: 10,
          to: 20,
          tone: 'good',
          start: 1000,
          duration: DEFAULT_TIMING.strikeMs,
        },
        {
          kind: 'text',
          hex: 20,
          text: label,
          tone,
          start: land,
          duration: DEFAULT_TIMING.textMs,
          slot: 0,
        },
      ]);
      // A flash where it hits; a miss has none.
      const flash = fx.filter((e) => e.kind === 'burst');
      expect(flash.map((e) => [e.hex, e.start])).toEqual(outcome === 'dud' ? [] : [[20, land]]);
    }
  });

  it('keeps a destroyed enemy unit on the map until the drone gets there', () => {
    const before = view(
      scenario({
        units: [{ kind: 'fpv', at: [5, 9] }],
        enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
      }),
    );
    const enemy = before.enemies[0];
    if (!enemy) throw new Error('no enemy unit');
    const kill = { ...strike('kill'), enemyId: enemy.id, target: enemy.hex } as GameEvent;
    const q = new EffectQueue();
    q.push(scheduleEffects([kill], AFTER, 0, DEFAULT_TIMING, before));
    expect(q.ghosts(DEFAULT_TIMING.strikeMs - 1)).toEqual([enemy]);
    expect(q.ghosts(DEFAULT_TIMING.strikeMs)).toEqual([]);

    // Destroyed by an outpost after a step: it slides there first.
    const shot = {
      type: 'outpostFired',
      unitId: 1,
      hex: 99,
      enemyId: enemy.id,
      enemyKind: 'infantry',
      target: enemy.hex + 11,
      chance: 0.5,
      surprise: false,
      outcome: 'kill',
    } as GameEvent;
    const fx = scheduleEffects([shot], AFTER, 0, DEFAULT_TIMING, before);
    expect(fx.find((e) => e.kind === 'move')).toMatchObject({
      key: enemyKey(enemy.id),
      path: [enemy.hex, enemy.hex + 11],
    });
    expect(fx.find((e) => e.kind === 'ghost')).toMatchObject({ enemy: { hex: enemy.hex + 11 } });
    expect(scheduleEffects([kill], AFTER, 0, REDUCED, before).map((e) => e.kind)).toEqual([
      'trail',
      'text',
    ]);
  });

  it('flies UAVs from area to area, home again, and shoots them down where they are', () => {
    const at = (c: number, r: number): number => r * 11 + c;
    const wing = { kind: 'recon', at: [5, 11] } as const;
    const flying = { status: 'flying', center: at(5, 8), turnsLeft: 3 } as const;
    const up = view(
      scenario({
        units: [{ ...wing, uav: flying }],
        enemies: [{ kind: 'aa', at: [5, 6], detected: true }],
      }),
    );
    const down = view(scenario({ units: [wing] }));
    const id = up.units[0]?.id ?? 0;
    const flights = (events: GameEvent[], before = up, timing = DEFAULT_TIMING): unknown[] =>
      scheduleEffects(events, up, 0, timing, before)
        .filter((e) => e.kind === 'flight')
        .map((e) => [e.leg, e.from, e.to, e.start, e.duration]);
    const ms = DEFAULT_TIMING.flightMs;
    expect(flights([{ type: 'uavLaunched', unitId: id, center: at(5, 8) }], down)).toEqual([
      ['launch', at(5, 11), at(5, 8), 0, ms],
    ]);
    const on: GameEvent = { type: 'uavRetasked', unitId: id, center: at(3, 9), mission: true };
    expect(flights([on])).toEqual([['fly', at(5, 8), at(3, 9), 0, ms]]);
    expect(flights([on], up, REDUCED)).toEqual([]);
    expect(flights([{ type: 'uavLanded', unitId: id, rechargeTurns: 3 }])).toEqual([
      ['land', at(5, 8), at(5, 11), 0, ms],
    ]);
    expect(flights([on, { type: 'waveCleared', wave: 1, bonus: 5 }])).toEqual([
      ['fly', at(5, 8), at(3, 9), 0, ms],
      ['land', at(3, 9), at(5, 11), ms, ms],
    ]);
    // Shot down after it has arrived; it stays up until the shot gets there.
    const lost: GameEvent = {
      type: 'uavDown',
      unitId: id,
      center: at(3, 9),
      enemyId: up.enemies[0]?.id ?? 0,
    };
    const fx = scheduleEffects([on, lost], down, 0, DEFAULT_TIMING, up);
    const said = texts(fx)[0]?.start ?? 0;
    expect(said).toBeGreaterThan(ms);
    const q = new EffectQueue();
    q.push(fx);
    expect(q.flight(id, 10)?.flight.leg).toBe('fly');
    expect(q.flight(id, said - 1)?.flight).toMatchObject({ from: at(3, 9), to: at(3, 9) });
    expect(q.flight(id, said)).toBeNull();
  });

  it('plays a discovered outpost in order: found, a pause, the fight, then the rest', () => {
    const at = (c: number, r: number): number => r * 11 + c;
    const before = view(
      scenario({
        units: [{ kind: 'outpost', at: [5, 7] }],
        enemies: [{ kind: 'armor', at: [5, 5], detected: true }],
      }),
    );
    const post = before.units[0];
    const armor = before.enemies[0];
    if (!post || !armor) throw new Error('scenario');
    const foe = { enemyId: armor.id, enemyKind: 'armor' as const };
    const o = { unitId: post.id, hex: post.hex };
    const events: GameEvent[] = [
      { ...enemyStep(armor.id, at(5, 5), at(5, 6)), enemyKind: 'armor' } as GameEvent,
      { type: 'outpostBumped', ...o, ...foe, enemyHex: at(5, 6) },
      { type: 'outpostRevealed', ...o, cause: 'bumped', enemyId: armor.id },
      {
        type: 'outpostFired',
        ...o,
        ...foe,
        target: at(5, 6),
        chance: 0.5,
        surprise: false,
        outcome: 'miss',
      },
      { type: 'outpostDamaged', ...o, ...foe, damage: 2, chance: 0.65, hp: 0 },
      { type: 'outpostDestroyed', ...o },
      { type: 'enemySpotted', enemyId: 77, enemyKind: 'infantry', hex: 3, cause: 'sensor' },
      truckStep(3, 99, 88),
    ] as GameEvent[];
    const fx = scheduleEffects(events, AFTER, 0, DEFAULT_TIMING, before);
    const when = (label: string): number => texts(fx).find((t) => t.text === label)?.start ?? -1;
    const shot = fx.find((e) => e.kind === 'trail')?.start ?? 0;
    expect(when('FOUND')).toBe(STEP);
    expect(texts(fx).map((t) => t.text)).toEqual(['FOUND', 'MISS', 'LOST']);
    expect(shot).toBe(STEP + DEFAULT_TIMING.discoverMs);
    expect(when('LOST')).toBeGreaterThan(shot);
    // The outpost stands until then, and what comes later waits for the fight.
    const q = new EffectQueue();
    q.push(fx);
    expect(q.lost(when('LOST') - 1).units).toEqual([post]);
    expect(q.lost(when('LOST') - 1).hexes.has(post.hex)).toBe(true);
    expect(q.lost(when('LOST')).units).toEqual([]);
    expect(q.hidden(when('LOST') - 1).has(77)).toBe(true);
    expect(q.hidden(when('LOST')).has(77)).toBe(false);
    expect(q.movement(truckKey(3), when('LOST'))?.t).toBe(0);
    // The whole turn stays short.
    expect(q.playing(0)).toBeLessThan(2000);
  });

  it('holds nothing back with Animations off, and halves the times on Fast', () => {
    const before = view(
      scenario({
        units: [{ kind: 'recon', at: [5, 9] }],
        trucks: [{ at: [5, 12], target: [5, 9], cargo: 2 }],
      }),
    );
    const truck = before.trucks[0];
    if (!truck) throw new Error('no truck');
    const events = [
      truckStep(truck.id, 99, 88),
      { type: 'truckMined', truckId: truck.id, hex: 88, cargoLost: 2 },
      { type: 'enemySpotted', enemyId: 77, enemyKind: 'infantry', hex: 3, cause: 'sensor' },
    ] as GameEvent[];
    const kinds = (speed: AnimationSpeed, reduced = false): string[] =>
      scheduleEffects(events, AFTER, 0, timingFor(speed, reduced), before).map((e) => e.kind);
    expect(kinds('normal')).toEqual(expect.arrayContaining(['move', 'lost', 'hidden', 'burst']));
    expect(kinds('off').sort()).toEqual(['ping', 'text']);
    expect(kinds('normal', true).sort()).toEqual(['ping', 'text']);
    expect(timingFor('fast', false).stepMs).toBe(STEP / 2);
    expect(timingFor('fast', false).textMs).toBe(DEFAULT_TIMING.textMs);
  });

  it('drives travelling game units along with the trucks', () => {
    const step = (from: number, to: number): GameEvent => ({
      type: 'unitMoved',
      unitId: 7,
      unitKind: 'fpv',
      from,
      to,
    });
    const fx = scheduleEffects([truckStep(3, 99, 88), step(110, 99), step(99, 88)], AFTER, 0);
    expect(fx).toEqual([
      { kind: 'move', key: truckKey(3), path: [99, 88], start: 0, duration: STEP },
      { kind: 'move', key: unitKey(7), path: [110, 99, 88], start: 0, duration: 2 * STEP },
    ]);
  });

  it('covers long ways faster, so a block of movement never takes too long', () => {
    const far = Array.from({ length: 12 }, (_, i) => truckStep(3, i, i + 1));
    const move = scheduleEffects(far, AFTER, 0)[0];
    expect(move?.duration).toBeCloseTo(DEFAULT_TIMING.blockMs);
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
    // Landing accidents and new ranks read at the unit (DESIGN.md 6.32).
    const unit = AFTER.units[0];
    if (!unit) throw new Error('no unit');
    const own = scheduleEffects(
      [
        { type: 'uavCrashed', unitId: unit.id, hex: unit.hex, center: 30 },
        { type: 'unitPromoted', unitId: unit.id, rank: 'trained' },
      ],
      AFTER,
      0,
    );
    expect(texts(own).map((t) => [t.hex, t.text, t.tone])).toEqual([
      [unit.hex, 'UAV LOST', 'bad'],
      [unit.hex, 'TRAINED', 'good'],
    ]);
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
    // The drone has arrived and the flash is over: only the text is left.
    expect(q.active(DEFAULT_TIMING.strikeMs + 500).map((e) => e.kind)).toEqual(['text']);
    expect(q.busy(DEFAULT_TIMING.strikeMs + DEFAULT_TIMING.textMs)).toBe(false);
    expect(q.playing(0)).toBe(0);
    q.push(scheduleEffects([strike('dud')], AFTER, 0));
    // Popups wait until the drone is there and MISS was readable for a moment.
    expect(q.playing(0)).toBeGreaterThan(DEFAULT_TIMING.strikeMs);
    expect(q.playing(0)).toBeLessThan(DEFAULT_TIMING.strikeMs + DEFAULT_TIMING.textMs);
    q.clear();
    expect(q.busy(0)).toBe(false);
  });

  it('skips the rest of a turn and keeps its results', () => {
    const q = new EffectQueue();
    q.push(scheduleEffects([enemyStep(1, 0, 11), strike('hit')], AFTER, 0));
    expect(q.moving(10)).toBe(true);
    q.skip(10);
    expect(q.moving(10)).toBe(false);
    expect(q.movement(enemyKey(1), 10)).toBeNull();
    expect(q.active(10)).toMatchObject([{ kind: 'text', text: 'HIT', start: 10 }]);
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

describe('a searching drone (DESIGN.md 6.24)', () => {
  const before = view(scenario({ units: [{ kind: 'fpv', at: [5, 9] }] }));
  const search = (found: number): GameEvent => ({
    type: 'fpvScouted',
    unitId: 1,
    from: 104,
    hex: 71,
    found,
  });

  it('flies out, and finds nothing', () => {
    const fx = scheduleEffects([search(0)], AFTER, 0, DEFAULT_TIMING, before);
    expect(fx.find((e) => e.kind === 'trail')).toMatchObject({ from: 104, to: 71, start: 0 });
    expect(texts(fx)).toMatchObject([{ text: 'NOTHING', hex: 71, start: DEFAULT_TIMING.strikeMs }]);
  });

  it('shows what it found before it strikes, also if that is destroyed', () => {
    const spotted: GameEvent = {
      type: 'enemySpotted',
      enemyId: 5,
      enemyKind: 'infantry',
      hex: 71,
      cause: 'scout',
    };
    const kill = { ...strike('kill'), from: 71, target: 71 } as GameEvent;
    const fx = scheduleEffects([search(1), spotted, kill], AFTER, 0, DEFAULT_TIMING, before);
    const there = DEFAULT_TIMING.strikeMs;
    const struck = there + DEFAULT_TIMING.foundMs;
    expect(texts(fx).map((t) => [t.text, t.start])).toEqual([
      ['FOUND', there],
      ['KILL', struck],
    ]);
    // One flight only: it is already over the target.
    expect(fx.filter((e) => e.kind === 'trail')).toHaveLength(1);
    const ghost = fx.find((e) => e.kind === 'ghost');
    expect(ghost).toMatchObject({ start: there, duration: struck - there });
    expect(ghost).toMatchObject({ enemy: { id: 5, kind: 'infantry', hex: 71 } });
  });

  it('keeps the area in the fog, with its markers, until the drone is there', () => {
    const at = (state: 'before' | 'after'): PlayerView =>
      view(
        scenario({
          units: [{ kind: 'fpv', at: [5, 9], searched: state === 'after' ? [5, 6] : null }],
          enemies: [
            {
              kind: 'infantry',
              at: [5, 6],
              detected: state === 'after',
              lastSeen: { at: [5, 6], turn: 1 },
            },
          ],
          turn: 2,
        }),
      );
    const q = new EffectQueue();
    q.push(scheduleEffects([search(0)], at('after'), 0, DEFAULT_TIMING, at('before')));
    const there = DEFAULT_TIMING.strikeMs;
    expect(q.veils(there - 1)).toMatchObject([{ density: 1 }]);
    expect(q.veils(there - 1)[0]?.hexes).toHaveLength(7);
    expect(q.oldMarkers(there - 1)).toMatchObject([{ hex: 71 }]);
    // Then it lifts, and the new state shows.
    expect(q.veils(there + 100)[0]?.density).toBeLessThan(1);
    expect(q.oldMarkers(there + 1)).toEqual([]);
    expect(q.veils(there + 300)).toEqual([]);
    // Without motion nothing is held back.
    const still = scheduleEffects([search(0)], at('after'), 0, REDUCED, at('before'));
    expect(still.some((e) => e.kind === 'veil')).toBe(false);
  });
});
