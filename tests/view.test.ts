/**
 * The hidden-information boundary (DESIGN.md section 4; spec "Engine API",
 * "Detection and fog of war"): `view()` and `visibleEvents()` must never let
 * the player learn about undetected enemies, the spawn queue or the RNG.
 */
import { describe, expect, it } from 'vitest';
import { apply } from '../src/core/actions.ts';
import { visibleEvents, type GameEvent } from '../src/core/events.ts';
import { newGame } from '../src/core/game.ts';
import { legalActions } from '../src/core/legal.ts';
import type { GameState } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import { BASE_RULES } from '../src/data/index.ts';
import { hexOf, scenario } from './helpers/scenario.ts';

const fpv = BASE_RULES.units.fpv;

describe('view: enemies', () => {
  const s = scenario({
    turn: 4,
    units: [
      { kind: 'fpv', at: [5, 10] },
      { kind: 'fpv', at: [5, 11], launches: 1 },
      { kind: 'fpv', at: [6, 9] },
      { kind: 'fpv', at: [2, 13], stock: 0 },
    ],
    enemies: [
      { kind: 'infantry', at: [5, 7], detected: true },
      { kind: 'raider', at: [4, 7] },
      { kind: 'ew', at: [6, 7], lastSeen: { at: [6, 6], turn: 3 } },
      { kind: 'aa', at: [1, 1], lastSeen: { at: [1, 0], turn: 1 } },
    ],
    queue: [
      { kind: 'armor', sector: 'N' },
      { kind: 'armor', sector: 'E' },
    ],
  });
  const v = view(s);

  it('lists only detected enemies', () => {
    expect(v.enemies.map((e) => e.id)).toEqual([6]);
    expect(v.enemies[0]).toMatchObject({ kind: 'infantry', hp: 1, maxHp: 1 });
  });

  it('shows strike odds that ignore undetected EW trucks', () => {
    // A hidden EW truck is adjacent to the target, but the shown odds are clean.
    expect(v.enemies[0]?.strikeChance).toBe(fpv.hitChance);
    expect(v.enemies[0]?.jammed).toBe(false);
    const seen = structuredClone(s);
    const ew = seen.enemies.find((e) => e.kind === 'ew');
    if (!ew) throw new Error('no ew');
    ew.detected = true;
    const v2 = view(seen);
    expect(v2.enemies.find((e) => e.id === 6)).toMatchObject({
      strikeChance: fpv.jammedHitChance,
      jammed: true,
    });
  });

  it('lists strikers nearest first, skipping spent and empty spots', () => {
    // Spot 1 at distance 3, spot 3 at distance 2; spot 2 launched, spot 4 empty.
    expect(v.enemies[0]?.strikers).toEqual([3, 1]);
    expect(v.enemies[0]?.strikerChances).toEqual([fpv.hitChance, fpv.hitChance]);
  });

  it('includes streak protection in the odds of each striker (DESIGN.md 5.23)', () => {
    const streak = structuredClone(s);
    const spot = streak.units.find((u) => u.id === 1);
    if (spot?.kind !== 'fpv') throw new Error('no spot');
    spot.dudStreak = 2;
    const sv = view(streak);
    expect(sv.enemies[0]).toMatchObject({
      strikers: [3, 1],
      strikerChances: [0.75, 0.9],
      strikeChance: 0.75,
    });
    expect(sv.units.find((u) => u.id === 1)).toMatchObject({ dudStreak: 2, streakBonus: 0.15 });
    expect(sv.units.find((u) => u.id === 3)).toMatchObject({ dudStreak: 0, streakBonus: 0 });
    // The first striker's bonus shows in strikeChance (the Strike button's odds).
    const first = streak.units.find((u) => u.id === 3);
    if (first?.kind !== 'fpv') throw new Error('no spot');
    first.dudStreak = 5;
    expect(view(streak).enemies[0]?.strikeChance).toBe(0.9);
  });

  it('shows the plain odds when no spot can strike (planning)', () => {
    const planning = scenario({
      phase: 'planning',
      units: [{ kind: 'fpv', at: [5, 10], dudStreak: 2 }],
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
    expect(view(planning).enemies[0]).toMatchObject({
      strikers: [],
      strikerChances: [],
      strikeChance: fpv.hitChance,
    });
  });

  it('shows last-seen markers (not current positions) for 2 turns', () => {
    expect(v.lastSeen).toEqual([{ hex: hexOf(s, 6, 6), enemyKind: 'ew', age: 1 }]);
  });

  it('shows how many enemies are still to arrive, not which', () => {
    expect(v.enemiesToArrive).toBe(2);
    const other = structuredClone(s);
    other.queue = [
      { kind: 'infantry', sector: 'W' },
      { kind: 'ew', sector: 'NW' },
    ];
    expect(view(other)).toEqual(v);
    expect(v).not.toHaveProperty('queue');
    expect(v).not.toHaveProperty('rng');
    expect(v.rules).not.toHaveProperty('waves');
    expect(v.rules).not.toHaveProperty('spawning');
  });
});

describe('view: invariance to hidden information', () => {
  /** Adds, moves and changes hidden enemies, the queue's contents and the RNG. */
  function perturbHidden(s: GameState): GameState {
    const t = structuredClone(s);
    t.rng = (t.rng ^ 0x5bd1e995) >>> 0;
    t.queue = t.queue.map((q) => ({ ...q, kind: q.kind === 'armor' ? 'infantry' : 'armor' }));
    for (const e of t.enemies) {
      if (!e.detected) {
        e.hp = 1;
        e.bank = 9;
      }
    }
    const free = t.map.sectors.N.find((h) => !t.enemies.some((e) => e.hex === h));
    if (free !== undefined) {
      t.enemies.push({
        id: t.nextId + 50,
        kind: 'ew',
        hex: free,
        hp: 1,
        bank: 0,
        detected: false,
        lastSeenHex: null,
        lastSeenTurn: null,
        swept: [],
        mines: 0,
      });
    }
    return t;
  }

  it('gives the same view whatever the hidden state (sampled games)', () => {
    let checked = 0;
    for (let g = 0; g < 6; g++) {
      let s = newGame(`hidden-${g}`);
      for (let step = 0; step < 200 && s.phase !== 'over'; step++) {
        if (s.phase === 'wave') {
          expect(view(perturbHidden(s))).toEqual(view(s));
          checked++;
        }
        const actions = legalActions(s);
        const a =
          actions.find((x) => x.type === 'strike') ??
          actions.find((x) => x.type === 'launchUav') ??
          actions.find((x) => x.type === 'place' && x.hex % (g + 3) === 0) ??
          actions.find((x) => x.type === 'startWave' || x.type === 'endTurn');
        if (!a) break;
        const r = apply(s, a);
        if (!r.ok) throw new Error(r.reason);
        s = r.state;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('a hidden enemy next to a truck route does not change the route', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
      trucks: [{ at: [5, 12], target: [5, 6] }],
    });
    const before = view(s).trucks;
    const t = structuredClone(s);
    t.enemies.push({
      id: 99,
      kind: 'infantry',
      hex: hexOf(s, 5, 10),
      hp: 2,
      bank: 0,
      detected: false,
      lastSeenHex: null,
      lastSeenTurn: null,
      swept: [],
      mines: 0,
    });
    expect(view(t).trucks).toEqual(before);
  });
});

describe('view: player status', () => {
  it('reports supply, income, fleet, villages, buildable hexes and logistics', () => {
    const map = Array.from({ length: 15 }, () => '...........');
    map[12] = 'V..........';
    map[11] = '..........V';
    const s = scenario({
      phase: 'planning',
      map,
      supply: 12,
      trucks: 2,
      trucksOnOrder: 1,
      raided: [[0, 12, 2]],
      units: [{ kind: 'fpv', at: [5, 8], stock: 1 }],
    });
    const v = view(s);
    expect(v.supply).toBe(12);
    expect(v.supplyCap).toBe(BASE_RULES.economy.supplyCap);
    expect(v.income).toBe(BASE_RULES.economy.baseIncome + 1);
    expect(v.villages).toEqual([
      { hex: hexOf(s, 10, 11), raidedTurns: 0 },
      { hex: hexOf(s, 0, 12), raidedTurns: 2 },
    ]);
    expect(v.fleet).toEqual({
      trucks: 2,
      onOrder: 1,
      max: 4,
      idle: 2,
      truckCost: 6,
      canBuy: true,
    });
    expect(v.buildable).not.toContain(hexOf(s, 5, 8));
    expect(v.buildable).not.toContain(s.map.warehouse);
    expect(v.buildable).toContain(hexOf(s, 5, 9));
    expect(v.units[0]).toMatchObject({ kind: 'fpv', reachable: true, servedBy: null });
    expect(v.requests).toHaveLength(1);
    expect(v.enemiesToArrive).toBe(0);
    expect(v.totalWaves).toBe(BASE_RULES.waves.length);
  });

  it('is a copy: mutating it cannot change the game', () => {
    const s = scenario({ units: [{ kind: 'fpv', at: [5, 8] }], danger: [[5, 5, 2]] });
    const before = JSON.stringify(s);
    const v = view(s) as unknown as {
      units: { stock: number }[];
      danger: number[];
      intel: { kinds: string[] };
      stats: { kills: number };
      trucks: { hex: number }[];
    };
    const [unit] = v.units;
    const [truck] = v.trucks;
    if (!unit || !truck) throw new Error('missing unit or truck');
    unit.stock = 99;
    truck.hex = 0;
    v.danger[0] = 42;
    v.intel.kinds.push('armor');
    v.stats.kills = 7;
    expect(JSON.stringify(s)).toBe(before);
  });

  it('cannot buy trucks once the game is over', () => {
    const s = scenario();
    s.phase = 'over';
    expect(view(s).fleet.canBuy).toBe(false);
  });
});

describe('visibleEvents', () => {
  const after = scenario({
    enemies: [
      { kind: 'infantry', at: [5, 5], detected: true },
      { kind: 'raider', at: [3, 5] },
    ],
  });
  // Enemy ids: 2 (detected), 3 (hidden); 50 is no longer on the map.
  const move = (enemyId: number, tracked: boolean): GameEvent => ({
    type: 'enemyMoved',
    enemyId,
    enemyKind: 'infantry',
    from: 1,
    to: 2,
    tracked,
  });

  it('keeps steps only of tracked enemies that are still detected', () => {
    expect(visibleEvents([move(2, true)], after)).toHaveLength(1);
    expect(visibleEvents([move(2, false)], after)).toHaveLength(0);
    expect(visibleEvents([move(3, true)], after)).toHaveLength(0);
    expect(visibleEvents([move(3, false)], after)).toHaveLength(0);
  });

  it('keeps spawns only of detected enemies', () => {
    const spawn = (enemyId: number): GameEvent => ({
      type: 'enemySpawned',
      enemyId,
      enemyKind: 'raider',
      hex: 3,
      sector: 'N',
    });
    expect(visibleEvents([spawn(2), spawn(3)], after)).toEqual([spawn(2)]);
  });

  it('redacts hidden enemy ids from contact events but keeps the contact', () => {
    const events: GameEvent[] = [
      { type: 'outpostBumped', unitId: 1, hex: 5, enemyId: 3, enemyKind: 'raider', enemyHex: 6 },
      { type: 'warehouseHit', hex: 7, enemyId: 3, enemyKind: 'raider', hitsLeft: 2 },
      { type: 'warehouseHit', hex: 7, enemyId: 50, enemyKind: 'raider', hitsLeft: 1 },
      { type: 'uavDown', unitId: 1, center: 8, enemyId: 2 },
    ];
    const out = visibleEvents(events, after);
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({ type: 'outpostBumped', enemyId: null, enemyKind: 'raider' });
    expect(out[1]).toMatchObject({ type: 'warehouseHit', enemyId: null });
    expect(out[2]).toMatchObject({ type: 'warehouseHit', enemyId: 50 });
    expect(out[3]).toMatchObject({ type: 'uavDown', enemyId: 2 });
  });

  it('hides both id and kind of a hidden village raider', () => {
    const raid: GameEvent = {
      type: 'villageRaided',
      hex: 9,
      enemyId: 3,
      enemyKind: 'raider',
      turns: 3,
    };
    expect(visibleEvents([raid], after)).toEqual([{ ...raid, enemyId: null, enemyKind: null }]);
    const seen = { ...raid, enemyId: 2 };
    expect(visibleEvents([seen], after)).toEqual([seen]);
  });

  it('never names a hidden enemy in real games', () => {
    let events = 0;
    for (let g = 0; g < 8; g++) {
      let s = newGame(`events-${g}`);
      for (let step = 0; step < 300 && s.phase !== 'over'; step++) {
        const actions = legalActions(s);
        const a =
          actions.find((x) => x.type === 'place' && x.unit === 'outpost' && x.hex % 5 === g % 5) ??
          actions.find((x) => x.type === 'strike') ??
          actions.find((x) => x.type === 'startWave' || x.type === 'endTurn');
        if (!a) break;
        const r = apply(s, a);
        if (!r.ok) throw new Error(r.reason);
        s = r.state;
        const hidden = new Set(s.enemies.filter((e) => !e.detected).map((e) => e.id));
        for (const ev of visibleEvents(r.events, s)) {
          events++;
          if ('enemyId' in ev && ev.enemyId !== null) {
            expect(hidden.has(ev.enemyId), JSON.stringify(ev)).toBe(false);
          }
          if (ev.type === 'enemyMoved') {
            expect(ev.tracked).toBe(true);
          }
        }
      }
    }
    expect(events).toBeGreaterThan(100);
  });
});
