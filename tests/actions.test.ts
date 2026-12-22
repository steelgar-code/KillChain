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
      { type: 'returnUnit', unitId },
      { type: 'cancelUnitOrder', unitId },
      { type: 'recallUav', unitId },
      { type: 'cancelUavOrder', unitId },
      { type: 'orderUav', unitId },
      { type: 'toggleAutoOrder', unitId },
      { type: 'toggleHold', unitId },
      { type: 'togglePriority', unitId },
    );
    for (const enemyId of enemyIds) {
      out.push({ type: 'strike', unitId, enemyId });
    }
    for (const hex of hexes) {
      out.push(
        { type: 'launchUav', unitId, hex },
        { type: 'retaskUav', unitId, hex },
        { type: 'moveUnit', unitId, hex },
      );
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
      { type: 'moveUnit', unitId: 1, hex: 3 },
      { type: 'returnUnit', unitId: 1 },
      { type: 'cancelUnitOrder', unitId: 1 },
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

describe('place (DESIGN 2.1, 6.6)', () => {
  const planning = (supply = 30): GameState =>
    scenario({ phase: 'planning', supply, map: [...riverMap()] });

  function riverMap(): string[] {
    const rows = Array.from({ length: 15 }, () => '...........');
    rows[8] = '~~~~~=~~~~~';
    return rows;
  }

  it('orders a placement, charges its cost and assigns a fresh id', () => {
    const s = planning();
    const hex = hexOf(s, 4, 11);
    const r = act(s, { type: 'place', unit: 'fpv', hex });
    expect(r.state.supply).toBe(30 - BASE_RULES.units.fpv.cost);
    const u = r.state.units[0];
    if (!u) throw new Error('no unit');
    // The new unit waits in reserve at the warehouse (DESIGN.md 6.6).
    expect(u).toMatchObject({
      kind: 'fpv',
      stock: BASE_RULES.units.fpv.startStock,
      launches: 0,
      deploy: 'reserve',
      hex: s.map.warehouse,
      destination: hex,
    });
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
    const [recon, outpost] = r.state.units;
    expect(recon).toMatchObject({ kind: 'recon', uav: { status: 'ready' }, order: null });
    expect(outpost).toMatchObject({
      kind: 'outpost',
      hp: BASE_RULES.units.outpost.maxHp,
      // Hold fire is on by default (DESIGN.md 6.10).
      holdFire: true,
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

  it('rejects an occupied hex, an ordered hex and insufficient supply', () => {
    const s = scenario({
      phase: 'planning',
      supply: 7,
      units: [
        { kind: 'outpost', at: [5, 10] },
        { kind: 'fpv', at: [0, 0], deploy: 'reserve', to: [3, 10] },
        { kind: 'outpost', at: [7, 10], to: [7, 12] },
      ],
    });
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 10) })).toBe('hexOccupied');
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 7, 10) })).toBe('hexOccupied');
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 3, 10) })).toBe(
      'destinationTaken',
    );
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 7, 12) })).toBe(
      'destinationTaken',
    );
    expect(reason(s, { type: 'place', unit: 'fpv', hex: hexOf(s, 5, 11) })).toBe('notEnoughSupply');
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 11) })).toBeNull();
  });

  it('is planning-only', () => {
    const s = scenario();
    expect(reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 10) })).toBe('notPlanning');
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

  it('launch, re-task and recall only place an order (DESIGN.md 6.3)', () => {
    const s = scenario({
      turn: 3,
      units: [
        { kind: 'recon', at: [5, 12] },
        { kind: 'recon', at: [3, 12], uav: { status: 'flying', center: 93, turnsLeft: 4 } },
      ],
      enemies: [{ kind: 'infantry', at: [5, 7] }],
    });
    const r = act(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 7) }, ALWAYS);
    expect(unitAt(r.state, 5, 12)).toMatchObject({
      uav: { status: 'ready' },
      order: { kind: 'launch', hex: hexOf(s, 5, 7) },
    });
    // No immediate scan any more, and no other event than the order.
    expect(r.events).toEqual([
      {
        type: 'uavOrderPlaced',
        unitId: 1,
        order: { kind: 'launch', hex: hexOf(s, 5, 7) },
        replaced: null,
      },
    ]);
    expect(r.state.enemies[0]?.detected).toBe(false);
    const t = act(s, { type: 'retaskUav', unitId: 2, hex: 94 }, ALWAYS);
    expect(unitAt(t.state, 3, 12)).toMatchObject({
      uav: { status: 'flying', center: 93, turnsLeft: 4 },
      order: { kind: 'retask', hex: 94 },
    });
    const c = act(s, { type: 'recallUav', unitId: 2 });
    expect(unitAt(c.state, 3, 12)).toMatchObject({
      uav: { status: 'flying', center: 93, turnsLeft: 4 },
      order: { kind: 'recall', hex: null },
    });
  });

  it('a new order replaces the pending one; the same order again is rejected', () => {
    let s = scenario({
      units: [{ kind: 'recon', at: [5, 12], uav: { status: 'flying', center: 93, turnsLeft: 4 } }],
    });
    s = act(s, { type: 'retaskUav', unitId: 1, hex: 94 }).state;
    expect(reason(s, { type: 'retaskUav', unitId: 1, hex: 94 })).toBe('orderUnchanged');
    expect(reason(s, { type: 'retaskUav', unitId: 1, hex: 93 })).toBe('sameLoiterCenter');
    const r = act(s, { type: 'recallUav', unitId: 1 });
    expect(eventsOf(r.events, 'uavOrderPlaced')).toEqual([
      {
        type: 'uavOrderPlaced',
        unitId: 1,
        order: { kind: 'recall', hex: null },
        replaced: { kind: 'retask', hex: 94 },
      },
    ]);
    expect(reason(r.state, { type: 'recallUav', unitId: 1 })).toBe('orderUnchanged');
    // Re-tasking again replaces the recall: one standing order per wing.
    const back = act(r.state, { type: 'retaskUav', unitId: 1, hex: 92 }).state;
    expect(unitAt(back, 5, 12)).toMatchObject({ order: { kind: 'retask', hex: 92 } });
  });

  it('launch orders can be replaced any number of times, in planning too', () => {
    let s = scenario({ phase: 'planning', units: [{ kind: 'recon', at: [5, 12] }] });
    s = act(s, { type: 'launchUav', unitId: 1, hex: 93 }).state;
    expect(reason(s, { type: 'launchUav', unitId: 1, hex: 93 })).toBe('orderUnchanged');
    s = act(s, { type: 'launchUav', unitId: 1, hex: 94 }).state;
    s = act(s, { type: 'launchUav', unitId: 1, hex: 92 }).state;
    expect(unitAt(s, 5, 12)).toMatchObject({
      uav: { status: 'ready' },
      order: { kind: 'launch', hex: 92 },
    });
    // UAVs never fly during planning, so re-task and recall do not apply.
    expect(reason(s, { type: 'retaskUav', unitId: 1, hex: 94 })).toBe('uavNotFlying');
    expect(reason(s, { type: 'recallUav', unitId: 1 })).toBe('uavNotFlying');
  });

  it('on its last turn of flight a UAV takes no re-task or recall (DESIGN.md 6.11)', () => {
    const wing = (turnsLeft: number) =>
      scenario({
        units: [{ kind: 'recon', at: [5, 12], uav: { status: 'flying', center: 93, turnsLeft } }],
      });
    const uavActions = (s: ReturnType<typeof wing>) =>
      legalActions(s).filter((a) => a.type === 'retaskUav' || a.type === 'recallUav');
    expect(reason(wing(1), { type: 'retaskUav', unitId: 1, hex: 94 })).toBe('uavReturning');
    expect(reason(wing(1), { type: 'recallUav', unitId: 1 })).toBe('uavReturning');
    expect(uavActions(wing(1))).toEqual([]);
    expect(uavActions(wing(2)).length).toBeGreaterThan(1);
    expect(act(wing(2), { type: 'recallUav', unitId: 1 }).state.units[0]).toMatchObject({
      order: { kind: 'recall' },
    });
  });

  it('cancelUavOrder: reasons and effect', () => {
    const s = scenario({
      units: [
        { kind: 'recon', at: [5, 12], order: { kind: 'launch', hex: 93 } },
        { kind: 'recon', at: [3, 12] },
        { kind: 'fpv', at: [8, 12] },
      ],
    });
    expect(reason(s, { type: 'cancelUavOrder', unitId: 2 })).toBe('noUavOrder');
    expect(reason(s, { type: 'cancelUavOrder', unitId: 3 })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'cancelUavOrder', unitId: 40 })).toBe('unknownUnit');
    const r = act(s, { type: 'cancelUavOrder', unitId: 1 });
    expect(unitAt(r.state, 5, 12)).toMatchObject({ uav: { status: 'ready' }, order: null });
    expect(r.events).toEqual([
      { type: 'uavOrderCancelled', unitId: 1, order: { kind: 'launch', hex: 93 } },
    ]);
    const p = act({ ...s, phase: 'planning', turn: 0 }, { type: 'cancelUavOrder', unitId: 1 });
    expect(unitAt(p.state, 5, 12)).toMatchObject({ order: null });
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
    expect(eventsOf(r.events, 'uavOrdered')).toEqual([
      { type: 'uavOrdered', unitId: 2, auto: false },
    ]);
  });
});

describe('Auto-order UAV (DESIGN.md 6.9)', () => {
  it('is on for a newly placed recon wing', () => {
    const s = scenario({ phase: 'planning', supply: 30 });
    const r = act(s, { type: 'place', unit: 'recon', hex: hexOf(s, 3, 12) });
    expect(r.state.units.find((u) => u.kind === 'recon')).toMatchObject({
      autoOrder: true,
      supplyWait: false,
    });
  });

  it('toggles in planning and during a wave; recon wings only', () => {
    const s = scenario({
      units: [
        { kind: 'recon', at: [5, 12], autoOrder: true },
        { kind: 'fpv', at: [8, 12] },
      ],
    });
    const off = act(s, { type: 'toggleAutoOrder', unitId: 1 });
    expect(unitAt(off.state, 5, 12)).toMatchObject({ autoOrder: false });
    expect(off.events).toEqual([{ type: 'autoOrderToggled', unitId: 1, autoOrder: false }]);
    const on = act(
      { ...off.state, phase: 'planning', turn: 0 },
      {
        type: 'toggleAutoOrder',
        unitId: 1,
      },
    );
    expect(unitAt(on.state, 5, 12)).toMatchObject({ autoOrder: true });
    expect(reason(s, { type: 'toggleAutoOrder', unitId: 2 })).toBe('wrongUnitKind');
    expect(reason(s, { type: 'toggleAutoOrder', unitId: 40 })).toBe('unknownUnit');
  });

  it('turned on while the UAV is lost, it orders only at End turn (DESIGN.md 6.10)', () => {
    const s = scenario({
      units: [{ kind: 'recon', at: [5, 12], uav: { status: 'lost', ordered: false } }],
    });
    const r = act(s, { type: 'toggleAutoOrder', unitId: 1 });
    expect(unitAt(r.state, 5, 12)).toMatchObject({
      autoOrder: true,
      uav: { status: 'lost', ordered: false },
    });
    expect(r.events).toEqual([{ type: 'autoOrderToggled', unitId: 1, autoOrder: true }]);
    // Switched off again before the turn ends: nothing is ordered.
    const off = act(r.state, { type: 'toggleAutoOrder', unitId: 1 }).state;
    const ordered = (s2: GameState, type: 'endTurn' | 'startWave') =>
      eventsOf(act(s2, { type }).events, 'uavOrdered');
    expect(ordered(off, 'endTurn')).toEqual([]);
    expect(ordered(r.state, 'endTurn')).toEqual([{ type: 'uavOrdered', unitId: 1, auto: true }]);
    // In planning it is placed when the wave starts.
    const planned = scenario({
      phase: 'planning',
      units: [
        { kind: 'recon', at: [5, 12], uav: { status: 'lost', ordered: false }, autoOrder: true },
      ],
    });
    expect(ordered(planned, 'startWave')).toHaveLength(1);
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

  it('a revealed outpost cannot hold fire (DESIGN.md 6.11)', () => {
    const seen = scenario({ units: [{ kind: 'outpost', at: [5, 10], revealed: true }] });
    expect(reason(seen, { type: 'toggleHold', unitId: 1 })).toBe('outpostRevealed');
    expect(legalActions(seen).some((a) => a.type === 'toggleHold')).toBe(false);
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
          uav: { status: 'flying', center: 60, turnsLeft: 3 },
          order: { kind: 'retask', hex: 95 },
        },
        {
          kind: 'recon',
          at: [8, 12],
          uav: { status: 'flying', center: 61, turnsLeft: 3 },
          order: { kind: 'recall', hex: null },
        },
        { kind: 'recon', at: [2, 12], uav: { status: 'lost', ordered: false } },
        { kind: 'recon', at: [1, 12], uav: { status: 'recharging', turnsLeft: 1 } },
        { kind: 'recon', at: [0, 12], order: { kind: 'launch', hex: 125 } },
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
    const has = (a: Action): boolean => keys.has(JSON.stringify(a));
    expect(has({ type: 'retaskUav', unitId: 3, hex: 95 })).toBe(false);
    expect(has({ type: 'retaskUav', unitId: 3, hex: 96 })).toBe(true);
    expect(has({ type: 'recallUav', unitId: 3 })).toBe(true);
    expect(has({ type: 'recallUav', unitId: 4 })).toBe(false);
    expect(has({ type: 'retaskUav', unitId: 4, hex: 95 })).toBe(true);
    expect(has({ type: 'cancelUavOrder', unitId: 3 })).toBe(true);
    expect(has({ type: 'cancelUavOrder', unitId: 5 })).toBe(false);
    expect(has({ type: 'launchUav', unitId: 7, hex: 125 })).toBe(false);
    expect(has({ type: 'launchUav', unitId: 7, hex: 124 })).toBe(true);
    expect(legal.some((a) => a.type === 'strike' && a.enemyId === 12)).toBe(false);
  });

  it('is deterministic', () => {
    const s = newGame('order');
    expect(legalActions(s)).toEqual(legalActions(s));
  });
});
