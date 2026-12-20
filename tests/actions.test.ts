/**
 * Player actions: every rejection reason, the effects of the simple actions,
 * immutability of `apply`, and agreement between `legalActions` and
 * `checkAction` (DESIGN.md 2.1-2.8, spec "Engine API").
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  checkAction,
  isWellFormedAction,
  type Action,
  type RejectReason,
} from '../src/core/actions.ts';
import { newGame } from '../src/core/game.ts';
import { getGrid } from '../src/core/hex.ts';
import { legalActions } from '../src/core/legal.ts';
import type { GameState } from '../src/core/state.ts';
import { BASE_RULES, UNIT_KINDS } from '../src/data/index.ts';
import { ALWAYS, act, eventsOf, hexOf, scenario, tryAct, unitAt } from './helpers/scenario.ts';

const reason = (state: GameState, action: Action): RejectReason | null =>
  checkAction(state, action);

/** Deep-freezes a value so any mutation throws (modules run in strict mode). */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) {
      deepFreeze(v);
    }
  }
  return value;
}

/** A seeded pseudo-random policy that picks one legal action per call. */
function picker(seed: number): (actions: readonly Action[]) => Action {
  let x = seed >>> 0 || 1;
  return (actions) => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    // Favour ending turns so games advance; the rest is uniform.
    const end = actions.find((a) => a.type === 'endTurn' || a.type === 'startWave');
    if (end && x % 4 === 0) {
      return end;
    }
    const chosen = actions[x % actions.length];
    if (!chosen) throw new Error('no legal actions');
    return chosen;
  };
}

/** Collects a variety of reachable states from a few seeded random games. */
function sampleStates(count: number): GameState[] {
  const out: GameState[] = [];
  for (let g = 0; out.length < count && g < 20; g++) {
    let s = newGame(`sample-${g}`);
    const pick = picker(g + 1);
    for (let step = 0; step < 400 && s.phase !== 'over'; step++) {
      if (step % 9 === 0) {
        out.push(s);
      }
      const r = apply(s, pick(legalActions(s)));
      if (!r.ok) {
        throw new Error(`legal action rejected: ${r.reason}`);
      }
      s = r.state;
    }
    out.push(s);
  }
  return out.slice(0, count);
}

/** Every action worth trying in a state, legal or not. */
function candidateActions(s: GameState): Action[] {
  const size = getGrid(s.map.width, s.map.height).size;
  const hexes = [-1, ...Array.from({ length: size }, (_, i) => i), size];
  const unitIds = [...s.units.map((u) => u.id), 9999];
  const enemyIds = [...s.enemies.map((e) => e.id), 9999];
  const truckIds = [...s.trucks.map((t) => t.id), 9999];
  const out: Action[] = [
    { type: 'startWave' },
    { type: 'buyTruck' },
    { type: 'toggleHoldConvoy' },
    { type: 'endTurn' },
  ];
  for (const unit of UNIT_KINDS) {
    for (const hex of hexes) {
      out.push({ type: 'place', unit, hex });
    }
  }
  for (const unitId of unitIds) {
    out.push(
      { type: 'remove', unitId },
      { type: 'recallUav', unitId },
      { type: 'orderUav', unitId },
      { type: 'toggleHold', unitId },
      { type: 'togglePriority', unitId },
    );
    for (const enemyId of enemyIds) {
      out.push({ type: 'strike', unitId, enemyId });
    }
    for (const hex of hexes) {
      out.push({ type: 'launchUav', unitId, hex }, { type: 'retaskUav', unitId, hex });
    }
  }
  for (const truckId of truckIds) {
    out.push({ type: 'recallTruck', truckId });
  }
  return out;
}

describe('apply', () => {
  it('returns the same state object, no events and a reason when illegal', () => {
    const s = scenario({ phase: 'planning' });
    const r = apply(s, { type: 'endTurn' });
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    expect(r.events).toEqual([]);
    expect(r.ok ? null : r.reason).toBe('notInWave');
  });

  it('never mutates its input (deep-frozen states, every legal action)', () => {
    for (const s of sampleStates(12)) {
      const before = JSON.stringify(s);
      deepFreeze(s);
      const actions = legalActions(s);
      // Try every action type at least once, plus a spread of the rest.
      const seen = new Set<string>();
      actions.forEach((a, i) => {
        if (seen.has(a.type) && i % 7 !== 0) {
          return;
        }
        seen.add(a.type);
        const r = apply(s, a);
        expect(r.ok).toBe(true);
        expect(r.state).not.toBe(s);
      });
      expect(JSON.stringify(s)).toBe(before);
    }
  });

  it('shares the immutable map between states and keeps it frozen', () => {
    const s = newGame('map-share');
    const r = apply(s, { type: 'startWave' });
    expect(r.state.map).toBe(s.map);
    expect(Object.isFrozen(s.map)).toBe(true);
    expect(Object.isFrozen(s.map.terrain)).toBe(true);
  });

  it('is deterministic: the same state and action give the same result', () => {
    const s = newGame('det');
    const a = apply(s, { type: 'startWave' });
    const b = apply(s, { type: 'startWave' });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('malformed actions', () => {
  const bad: unknown[] = [
    null,
    undefined,
    42,
    'endTurn',
    {},
    { type: 'nope' },
    { type: 'toString' },
    { type: 'place', unit: 'tank', hex: 50 },
    { type: 'place', unit: 'fpv' },
    { type: 'place', unit: 'fpv', hex: 1.5 },
    { type: 'strike', unitId: '1', enemyId: 2 },
    { type: 'strike', unitId: 1 },
    { type: 'recallTruck', truckId: Number.NaN },
    { type: 'launchUav', unitId: 1, hex: Infinity },
  ];

  const label = (b: unknown): string => (b === undefined ? 'undefined' : JSON.stringify(b));
  it.each(bad.map((b) => [label(b), b]))('rejects %s', (_label, b) => {
    expect(isWellFormedAction(b)).toBe(false);
    const s = scenario();
    expect(checkAction(s, b as Action)).toBe('malformedAction');
    const r = apply(s, b as Action);
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
  });

  it('accepts well-formed actions of every type', () => {
    const good: Action[] = [
      { type: 'place', unit: 'outpost', hex: 3 },
      { type: 'remove', unitId: 1 },
      { type: 'startWave' },
      { type: 'strike', unitId: 1, enemyId: 2 },
      { type: 'launchUav', unitId: 1, hex: 3 },
      { type: 'retaskUav', unitId: 1, hex: 3 },
      { type: 'recallUav', unitId: 1 },
      { type: 'orderUav', unitId: 1 },
      { type: 'toggleHold', unitId: 1 },
      { type: 'togglePriority', unitId: 1 },
      { type: 'buyTruck' },
      { type: 'recallTruck', truckId: 1 },
      { type: 'toggleHoldConvoy' },
      { type: 'endTurn' },
    ];
    for (const a of good) {
      expect(isWellFormedAction(a)).toBe(true);
    }
  });
});

describe('game over', () => {
  it('rejects every action and lists none', () => {
    const s = scenario({ units: [{ kind: 'fpv', at: [5, 10] }] });
    s.phase = 'over';
    s.outcome = 'defeat';
    expect(legalActions(s)).toEqual([]);
    for (const a of candidateActions(s)
      .filter((x) => isWellFormedAction(x))
      .slice(0, 200)) {
      expect(reason(s, a)).toBe('gameOver');
    }
  });
});

describe('place (DESIGN 2.1)', () => {
  const planning = (supply = 30): GameState =>
    scenario({ phase: 'planning', supply, map: [...riverMap()] });

  function riverMap(): string[] {
    const rows = Array.from({ length: 15 }, () => '...........');
    rows[8] = '~~~~~=~~~~~';
    return rows;
  }

  it('places a unit, charges its cost and assigns a fresh id', () => {
    const s = planning();
    const hex = hexOf(s, 4, 11);
    const r = act(s, { type: 'place', unit: 'fpv', hex });
    expect(r.state.supply).toBe(30 - BASE_RULES.units.fpv.cost);
    const u = unitAt(r.state, 4, 11);
    expect(u).toMatchObject({ kind: 'fpv', stock: BASE_RULES.units.fpv.startStock, launches: 0 });
    expect(u.id).toBe(s.nextId);
    expect(r.state.nextId).toBe(s.nextId + 1);
    expect(eventsOf(r.events, 'unitPlaced')).toEqual([
      { type: 'unitPlaced', unitId: u.id, unitKind: 'fpv', hex, cost: BASE_RULES.units.fpv.cost },
    ]);
  });

  it('creates recon wings with a ready UAV and outposts at full health', () => {
    const s = planning();
    let r = act(s, { type: 'place', unit: 'recon', hex: hexOf(s, 3, 12) });
    r = act(r.state, { type: 'place', unit: 'outpost', hex: hexOf(s, 6, 9) });
    expect(unitAt(r.state, 3, 12)).toMatchObject({ kind: 'recon', uav: { status: 'ready' } });
    expect(unitAt(r.state, 6, 9)).toMatchObject({
      kind: 'outpost',
      hp: BASE_RULES.units.outpost.maxHp,
      holdFire: false,
      revealed: false,
    });
  });

  it.each<[string, (s: GameState) => number, RejectReason]>([
    ['off the map (negative)', () => -1, 'invalidHex'],
    ['off the map (too large)', (s) => s.map.width * s.map.height, 'invalidHex'],
    ['on the river', (s) => hexOf(s, 2, 8), 'notBuildable'],
    ['north of the build zone', (s) => hexOf(s, 5, 2), 'notBuildable'],
    ['on a side spawn hex', (s) => hexOf(s, 0, 4), 'notBuildable'],
    ['on the warehouse', (s) => s.map.warehouse, 'notBuildable'],
  ])('rejects placing %s', (_label, hexFn, expected) => {
    const s = planning();
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexFn(s) })).toBe(expected);
  });

  it('allows fords (prototype canBuild excludes only river)', () => {
    const s = planning();
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 8) })).toBeNull();
  });

  it('rejects an occupied hex and insufficient supply', () => {
    const s = scenario({ phase: 'planning', supply: 7, units: [{ kind: 'outpost', at: [5, 10] }] });
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 10) })).toBe('hexOccupied');
    expect(reason(s, { type: 'place', unit: 'fpv', hex: hexOf(s, 5, 11) })).toBe('notEnoughSupply');
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 11) })).toBeNull();
  });

  it('is planning-only', () => {
    const s = scenario();
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 10) })).toBe('notPlanning');
  });
});

describe('remove (DESIGN 2.1)', () => {
  it('refunds half the cost, rounded down', () => {
    const s = scenario({
      phase: 'planning',
      supply: 10,
      units: [{ kind: 'outpost', at: [5, 10] }],
    });
    const r = act(s, { type: 'remove', unitId: 1 });
    expect(r.state.units).toEqual([]);
    expect(r.state.supply).toBe(10 + Math.floor(BASE_RULES.units.outpost.cost * 0.5));
    expect(eventsOf(r.events, 'unitRemoved')[0]).toMatchObject({ unitId: 1, refund: 3 });
  });

  it('caps the refund at the supply cap (clarification 4)', () => {
    const s = scenario({ phase: 'planning', supply: 29, units: [{ kind: 'recon', at: [5, 10] }] });
    const r = act(s, { type: 'remove', unitId: 1 });
    expect(r.state.supply).toBe(BASE_RULES.economy.supplyCap);
    expect(r.state.stats.supplyWasted).toBe(4);
  });

  it('does not refund an FPV spot drone stock (clarification 16)', () => {
    const s = scenario({
      phase: 'planning',
      supply: 0,
      units: [{ kind: 'fpv', at: [5, 10], stock: 4 }],
    });
    expect(act(s, { type: 'remove', unitId: 1 }).state.supply).toBe(4);
  });

  it('rejects unknown units and wave-time removal', () => {
    const planning = scenario({ phase: 'planning', units: [{ kind: 'outpost', at: [5, 10] }] });
    expect(reason(planning, { type: 'remove', unitId: 77 })).toBe('unknownUnit');
    const wave = scenario({ units: [{ kind: 'outpost', at: [5, 10] }] });
    expect(reason(wave, { type: 'remove', unitId: 1 })).toBe('notPlanning');
  });
});

describe('phase-bound actions', () => {
  it('startWave is planning-only; endTurn is wave-only', () => {
    expect(reason(scenario(), { type: 'startWave' })).toBe('notPlanning');
    expect(reason(scenario({ phase: 'planning' }), { type: 'endTurn' })).toBe('notInWave');
  });
});

describe('strike reasons (DESIGN 2.2)', () => {
  const s = scenario({
    units: [
      { kind: 'fpv', at: [5, 10] },
      { kind: 'outpost', at: [3, 12] },
      { kind: 'fpv', at: [7, 12], stock: 0 },
      { kind: 'fpv', at: [8, 12], launches: 1 },
    ],
    enemies: [
      { kind: 'infantry', at: [5, 7], detected: true },
      { kind: 'infantry', at: [5, 8] },
      { kind: 'infantry', at: [5, 2], detected: true },
    ],
  });
  // Ids: units 1-4, the default truck 5, enemies 6-8.

  it.each<[string, Action, RejectReason | null]>([
    ['legal', { type: 'strike', unitId: 1, enemyId: 6 }, null],
    ['unknown unit', { type: 'strike', unitId: 99, enemyId: 6 }, 'unknownUnit'],
    ['not an FPV spot', { type: 'strike', unitId: 2, enemyId: 6 }, 'wrongUnitKind'],
    ['hidden enemy', { type: 'strike', unitId: 1, enemyId: 7 }, 'enemyNotVisible'],
    ['missing enemy', { type: 'strike', unitId: 1, enemyId: 99 }, 'enemyNotVisible'],
    ['a truck id', { type: 'strike', unitId: 1, enemyId: 5 }, 'enemyNotVisible'],
    ['no drones', { type: 'strike', unitId: 3, enemyId: 6 }, 'noDrones'],
    ['already launched', { type: 'strike', unitId: 4, enemyId: 6 }, 'alreadyLaunched'],
    ['out of range', { type: 'strike', unitId: 1, enemyId: 8 }, 'outOfRange'],
  ])('%s', (_label, action, expected) => {
    expect(reason(s, action)).toBe(expected);
  });

  it('is wave-only', () => {
    const p = scenario({ phase: 'planning', units: [{ kind: 'fpv', at: [5, 10] }] });
    expect(reason(p, { type: 'strike', unitId: 1, enemyId: 2 })).toBe('notInWave');
  });
});

describe('recon UAV actions (DESIGN 2.4)', () => {
  it('launch: reasons', () => {
    const s = scenario({
      units: [
        { kind: 'recon', at: [5, 12] },
        { kind: 'outpost', at: [3, 12] },
        { kind: 'recon', at: [7, 12], uav: { status: 'recharging', turnsLeft: 2 } },
      ],
    });
    expect(reason(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 6) })).toBeNull();
    expect(reason(s, { type: 'launchUav', unitId: 9, hex: hexOf(s, 5, 6) })).toBe('unknownUnit');
    expect(reason(s, { type: 'launchUav', unitId: 2, hex: hexOf(s, 5, 6) })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'launchUav', unitId: 1, hex: -3 })).toBe('invalidHex');
    expect(reason(s, { type: 'launchUav', unitId: 3, hex: hexOf(s, 7, 8) })).toBe('uavNotReady');
    expect(reason(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 5) })).toBe('outOfRange');
  });

  it('launch in a wave scans at once and marks the UAV tasked this turn', () => {
    const s = scenario({
      turn: 3,
      units: [{ kind: 'recon', at: [5, 12] }],
      enemies: [{ kind: 'infantry', at: [5, 7] }],
    });
    const r = act(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 7) }, ALWAYS);
    expect(unitAt(r.state, 5, 12)).toMatchObject({
      uav: { status: 'flying', center: hexOf(s, 5, 7), turnsLeft: 6, taskedTurn: 3 },
    });
    expect(eventsOf(r.events, 'enemySpotted')).toHaveLength(1);
  });

  it('launch in planning does not scan and leaves the UAV untasked', () => {
    const s = scenario({ phase: 'planning', units: [{ kind: 'recon', at: [5, 12] }] });
    const r = act(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 7) });
    expect(unitAt(r.state, 5, 12)).toMatchObject({ uav: { status: 'flying', taskedTurn: null } });
    expect(eventsOf(r.events, 'enemySpotted')).toHaveLength(0);
  });

  it('re-task: once per wave turn, never to the same centre, keeps flight time', () => {
    const s = scenario({
      turn: 2,
      units: [
        {
          kind: 'recon',
          at: [5, 12],
          uav: { status: 'flying', center: 93, turnsLeft: 4, taskedTurn: 1 },
        },
        { kind: 'recon', at: [3, 12] },
      ],
    });
    expect(reason(s, { type: 'retaskUav', unitId: 1, hex: 93 })).toBe('sameLoiterCenter');
    expect(reason(s, { type: 'retaskUav', unitId: 2, hex: 93 })).toBe('uavNotFlying');
    const r = act(s, { type: 'retaskUav', unitId: 1, hex: 94 });
    expect(unitAt(r.state, 5, 12)).toMatchObject({
      uav: { status: 'flying', center: 94, turnsLeft: 4, taskedTurn: 2 },
    });
    expect(eventsOf(r.events, 'uavRetasked')).toHaveLength(1);
    expect(reason(r.state, { type: 'retaskUav', unitId: 1, hex: 92 })).toBe('uavAlreadyTasked');
    // A launch also uses the turn's re-task.
    const l = act(s, { type: 'launchUav', unitId: 2, hex: 93 });
    expect(reason(l.state, { type: 'retaskUav', unitId: 2, hex: 94 })).toBe('uavAlreadyTasked');
  });

  it('re-task is unlimited during planning', () => {
    let s = scenario({ phase: 'planning', units: [{ kind: 'recon', at: [5, 12] }] });
    s = act(s, { type: 'launchUav', unitId: 1, hex: 93 }).state;
    s = act(s, { type: 'retaskUav', unitId: 1, hex: 94 }).state;
    s = act(s, { type: 'retaskUav', unitId: 1, hex: 92 }).state;
    expect(unitAt(s, 5, 12)).toMatchObject({ uav: { center: 92 } });
  });

  it('recall in a wave: recharge = max(1, 3 - floor(turnsLeft / 2))', () => {
    for (const [turnsLeft, expected] of [
      [6, 1],
      [5, 1],
      [4, 1],
      [3, 2],
      [2, 2],
      [1, 3],
    ] as const) {
      const s = scenario({
        units: [
          {
            kind: 'recon',
            at: [5, 12],
            uav: { status: 'flying', center: 93, turnsLeft, taskedTurn: null },
          },
        ],
      });
      const r = act(s, { type: 'recallUav', unitId: 1 });
      expect(unitAt(r.state, 5, 12)).toMatchObject({
        uav: { status: 'recharging', turnsLeft: expected },
      });
      expect(eventsOf(r.events, 'uavRecalled')[0]?.rechargeTurns).toBe(expected);
    }
  });

  it('recall in planning makes the UAV ready at once (clarification 7)', () => {
    let s = scenario({ phase: 'planning', units: [{ kind: 'recon', at: [5, 12] }] });
    s = act(s, { type: 'launchUav', unitId: 1, hex: 93 }).state;
    s = act(s, { type: 'recallUav', unitId: 1 }).state;
    expect(unitAt(s, 5, 12)).toMatchObject({ uav: { status: 'ready' } });
  });

  it('recall and order reasons', () => {
    const s = scenario({
      units: [
        { kind: 'recon', at: [5, 12] },
        { kind: 'recon', at: [3, 12], uav: { status: 'lost', ordered: false } },
        { kind: 'recon', at: [7, 12], uav: { status: 'lost', ordered: true } },
        { kind: 'fpv', at: [8, 12] },
      ],
    });
    expect(reason(s, { type: 'recallUav', unitId: 1 })).toBe('uavNotFlying');
    expect(reason(s, { type: 'recallUav', unitId: 4 })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'recallUav', unitId: 40 })).toBe('unknownUnit');
    expect(reason(s, { type: 'orderUav', unitId: 1 })).toBe('uavNotLost');
    expect(reason(s, { type: 'orderUav', unitId: 3 })).toBe('uavAlreadyOrdered');
    expect(reason(s, { type: 'orderUav', unitId: 4 })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'orderUav', unitId: 40 })).toBe('unknownUnit');
    const r = act(s, { type: 'orderUav', unitId: 2 }, () => 0.999999);
    expect(r.state.units[1]).toMatchObject({ uav: { status: 'lost', ordered: true } });
    expect(eventsOf(r.events, 'uavOrdered')).toEqual([{ type: 'uavOrdered', unitId: 2 }]);
  });
});

describe('toggles', () => {
  const s = scenario({
    phase: 'planning',
    units: [
      { kind: 'outpost', at: [5, 10] },
      { kind: 'fpv', at: [3, 10] },
      { kind: 'recon', at: [7, 10] },
    ],
  });

  it('hold fire toggles on outposts only', () => {
    const r = act(s, { type: 'toggleHold', unitId: 1 });
    expect(unitAt(r.state, 5, 10)).toMatchObject({ holdFire: true });
    expect(act(r.state, { type: 'toggleHold', unitId: 1 }).state.units[0]).toMatchObject({
      holdFire: false,
    });
    expect(reason(s, { type: 'toggleHold', unitId: 2 })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'toggleHold', unitId: 9 })).toBe('unknownUnit');
  });

  it('priority toggles on FPV spots and recon wings only', () => {
    expect(act(s, { type: 'togglePriority', unitId: 2 }).state.units[1]).toMatchObject({
      priority: true,
    });
    expect(act(s, { type: 'togglePriority', unitId: 3 }).state.units[2]).toMatchObject({
      priority: true,
    });
    expect(reason(s, { type: 'togglePriority', unitId: 1 })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'togglePriority', unitId: 9 })).toBe('unknownUnit');
  });

  it('hold convoy toggles in either phase', () => {
    const r = act(s, { type: 'toggleHoldConvoy' });
    expect(r.state.holdConvoy).toBe(true);
    expect(eventsOf(r.events, 'holdConvoyToggled')).toEqual([
      { type: 'holdConvoyToggled', holdConvoy: true },
    ]);
    expect(act(scenario(), { type: 'toggleHoldConvoy' }).state.holdConvoy).toBe(true);
  });
});

describe('truck actions (DESIGN 2.8)', () => {
  it('buy: fleet limit counts trucks on order; needs supply', () => {
    expect(reason(scenario({ trucks: 4 }), { type: 'buyTruck' })).toBe('fleetFull');
    expect(reason(scenario({ trucks: 3, trucksOnOrder: 1 }), { type: 'buyTruck' })).toBe(
      'fleetFull',
    );
    expect(reason(scenario({ supply: 5 }), { type: 'buyTruck' })).toBe('notEnoughSupply');
    expect(reason(scenario({ supply: 6 }), { type: 'buyTruck' })).toBeNull();
  });

  it('recall: only outbound trucks', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 8] }],
      trucks: [{}, { at: [5, 12], target: [5, 8], cargo: 1 }, { at: [5, 11], status: 'returning' }],
    });
    // Ids: unit 1, trucks 2-4.
    expect(reason(s, { type: 'recallTruck', truckId: 2 })).toBe('truckNotOutbound');
    expect(reason(s, { type: 'recallTruck', truckId: 3 })).toBeNull();
    expect(reason(s, { type: 'recallTruck', truckId: 4 })).toBe('truckNotOutbound');
    expect(reason(s, { type: 'recallTruck', truckId: 1 })).toBe('unknownTruck');
    expect(tryAct(s, { type: 'recallTruck', truckId: 3 }).ok).toBe(true);
  });
});

describe('legalActions', () => {
  it('agrees with checkAction in both directions on sampled states', () => {
    for (const s of sampleStates(10)) {
      const legal = legalActions(s);
      const keys = new Set(legal.map((a) => JSON.stringify(a)));
      expect(keys.size).toBe(legal.length);
      for (const a of legal) {
        expect(checkAction(s, a), JSON.stringify(a)).toBeNull();
      }
      for (const a of candidateActions(s)) {
        if (checkAction(s, a) === null) {
          expect(keys.has(JSON.stringify(a)), JSON.stringify(a)).toBe(true);
        }
      }
    }
  });

  it('agrees with checkAction on a scenario with every unit state', () => {
    const s = scenario({
      turn: 2,
      units: [
        { kind: 'fpv', at: [5, 10] },
        { kind: 'fpv', at: [3, 10], launches: 1 },
        {
          kind: 'recon',
          at: [7, 12],
          uav: { status: 'flying', center: 60, turnsLeft: 3, taskedTurn: 2 },
        },
        {
          kind: 'recon',
          at: [8, 12],
          uav: { status: 'flying', center: 61, turnsLeft: 3, taskedTurn: 1 },
        },
        { kind: 'recon', at: [2, 12], uav: { status: 'lost', ordered: false } },
        { kind: 'recon', at: [1, 12], uav: { status: 'recharging', turnsLeft: 1 } },
        { kind: 'outpost', at: [5, 6] },
      ],
      trucks: [{}, { at: [5, 12], target: [5, 10], cargo: 1 }],
      enemies: [
        { kind: 'infantry', at: [5, 7], detected: true },
        { kind: 'armor', at: [4, 7] },
      ],
    });
    const legal = legalActions(s);
    const keys = new Set(legal.map((a) => JSON.stringify(a)));
    for (const a of candidateActions(s)) {
      expect(keys.has(JSON.stringify(a)), JSON.stringify(a)).toBe(checkAction(s, a) === null);
    }
    expect(legal.some((a) => a.type === 'retaskUav' && a.unitId === 3)).toBe(false);
    expect(legal.some((a) => a.type === 'retaskUav' && a.unitId === 4)).toBe(true);
    expect(legal.some((a) => a.type === 'strike' && a.enemyId === 11)).toBe(false);
  });

  it('is deterministic', () => {
    const s = newGame('order');
    expect(legalActions(s)).toEqual(legalActions(s));
  });
});
