/**
 * Timed deployment (DESIGN.md 6.6, turn counting in 5.35). Unless noted, the
 * map is 11 x 15 open field with the warehouse at (5, 13); units travel 3
 * move points per turn, like trucks.
 */
import { describe, expect, it } from 'vitest';
import { checkAction, type Action } from '../src/core/actions.ts';
import { moveEnemies } from '../src/core/ai.ts';
import { outpostCombat } from '../src/core/combat.ts';
import { createCtx } from '../src/core/context.ts';
import { moveTravellers, travelTurns } from '../src/core/deploy.ts';
import { runDetection } from '../src/core/detection.ts';
import { visibleEvents } from '../src/core/events.ts';
import { getGrid, hexToOffset, type HexIndex } from '../src/core/hex.ts';
import { legalActions } from '../src/core/legal.ts';
import { rankedRequests } from '../src/core/logistics.ts';
import { truckRoutesFromWarehouse } from '../src/core/knowledge.ts';
import { isMinable } from '../src/core/mines.ts';
import { sweepTargetHex } from '../src/core/scout.ts';
import type { GameState, QueuedEnemy } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import { recallRechargeTurns } from '../src/core/uav.ts';
import { BASE_RULES, UNIT_KINDS } from '../src/data/index.ts';
import {
  ALWAYS,
  NEVER,
  act,
  enemyAt,
  eventsOf,
  hexOf,
  openMap,
  scenario,
  unitAt,
  type At,
  type ScenarioSpec,
} from './helpers/scenario.ts';

/** One enemy far away in the north-east keeps the wave going. */
const farQueue: readonly QueuedEnemy[] = [{ kind: 'infantry', sector: 'NE' }];

function planning(spec: ScenarioSpec = {}): GameState {
  return scenario({ phase: 'planning', queue: farQueue, ...spec });
}

function wave(spec: ScenarioSpec = {}): GameState {
  return scenario({ queue: farQueue, ...spec });
}

function endTurn(s: GameState): ReturnType<typeof act> {
  return act(s, { type: 'endTurn' });
}

function reason(s: GameState, action: Action): string | null {
  return checkAction(s, action);
}

/** (col, row) of a hex on the default 11 x 15 map. */
function offsetOf(hex: HexIndex): At {
  const { col, row } = hexToOffset(getGrid(11, 15), hex);
  return [col, row];
}

describe('6.6 orders in planning', () => {
  it('a placement order pays the price; the unit waits in reserve at the warehouse', () => {
    const s = planning({ supply: 30 });
    const hex = hexOf(s, 5, 10);
    const r = act(s, { type: 'place', unit: 'outpost', hex });
    const unit = r.state.units[0];
    expect(r.state.supply).toBe(24);
    expect(unit).toMatchObject({
      kind: 'outpost',
      deploy: 'reserve',
      hex: s.map.warehouse,
      destination: hex,
    });
    expect(r.events).toEqual([
      { type: 'unitPlaced', unitId: unit?.id, unitKind: 'outpost', hex, cost: 6 },
    ]);
  });

  it('changing the hex of a placement is free', () => {
    const s = planning({ units: [{ kind: 'fpv', at: [5, 10], deploy: 'reserve', to: [5, 10] }] });
    const r = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 3, 9) });
    expect(r.state.supply).toBe(s.supply);
    expect(r.state.units[0]).toMatchObject({ deploy: 'reserve', destination: hexOf(s, 3, 9) });
    expect(r.events).toEqual([
      {
        type: 'unitOrdered',
        unitId: 1,
        unitKind: 'fpv',
        order: 'place',
        from: s.map.warehouse,
        hex: hexOf(s, 3, 9),
        replaced: hexOf(s, 5, 10),
      },
    ]);
  });

  it('cancelling a placement drops the unit and refunds the full price (cap applies)', () => {
    const s = planning({
      supply: 25,
      units: [{ kind: 'recon', at: [5, 10], deploy: 'reserve', to: [5, 10] }],
    });
    const r = act(s, { type: 'cancelUnitOrder', unitId: 1 });
    expect(r.state.units).toEqual([]);
    expect(r.state.supply).toBe(BASE_RULES.economy.supplyCap);
    expect(r.events).toEqual([
      {
        type: 'placementCancelled',
        unitId: 1,
        unitKind: 'recon',
        hex: hexOf(s, 5, 10),
        refund: 10,
      },
    ]);
  });

  it('a move order is free and can be changed and cancelled for free', () => {
    const s = planning({ units: [{ kind: 'outpost', at: [3, 9] }] });
    const a = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 7, 9) });
    expect(a.state.units[0]).toMatchObject({ deploy: 'ready', hex: hexOf(s, 3, 9) });
    expect(a.state.units[0]?.destination).toBe(hexOf(s, 7, 9));
    expect(a.events).toEqual([
      {
        type: 'unitOrdered',
        unitId: 1,
        unitKind: 'outpost',
        order: 'move',
        from: hexOf(s, 3, 9),
        hex: hexOf(s, 7, 9),
        replaced: null,
      },
    ]);
    const b = act(a.state, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 7, 8) });
    expect(eventsOf(b.events, 'unitOrdered')[0]?.replaced).toBe(hexOf(s, 7, 9));
    const c = act(b.state, { type: 'cancelUnitOrder', unitId: 1 });
    expect(c.state.units[0]?.destination).toBeNull();
    expect(c.state.supply).toBe(s.supply);
    expect(c.events).toEqual([
      {
        type: 'unitOrderCancelled',
        unitId: 1,
        unitKind: 'outpost',
        hex: hexOf(s, 3, 9),
        destination: hexOf(s, 7, 8),
      },
    ]);
  });

  it('a return order sends a deployed unit to the warehouse; a move order replaces it', () => {
    const s = planning({ units: [{ kind: 'fpv', at: [3, 9] }] });
    const r = act(s, { type: 'returnUnit', unitId: 1 });
    expect(r.state.units[0]?.destination).toBe(s.map.warehouse);
    expect(r.state.supply).toBe(s.supply);
    expect(r.events).toEqual([
      {
        type: 'unitOrdered',
        unitId: 1,
        unitKind: 'fpv',
        order: 'return',
        from: hexOf(s, 3, 9),
        hex: s.map.warehouse,
        replaced: null,
      },
    ]);
    expect(reason(r.state, { type: 'returnUnit', unitId: 1 })).toBe('orderUnchanged');
    const m = act(r.state, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 4, 9) });
    expect(eventsOf(m.events, 'unitOrdered')[0]).toMatchObject({
      order: 'move',
      replaced: s.map.warehouse,
    });
  });

  it('checks the destination: buildable, no unit standing there, no other order leading there', () => {
    const s = planning({
      units: [
        { kind: 'outpost', at: [3, 9] },
        { kind: 'outpost', at: [6, 9], to: [7, 9] },
        { kind: 'fpv', at: [5, 10], deploy: 'reserve', to: [5, 10] },
      ],
    });
    const place = (c: number, r: number): string | null =>
      reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, c, r) });
    expect(place(5, 2)).toBe('notBuildable'); // north of the build zone
    expect(place(0, 4)).toBe('notBuildable'); // spawn sector
    expect(place(5, 13)).toBe('notBuildable'); // the warehouse
    expect(place(3, 9)).toBe('hexOccupied');
    expect(place(6, 9)).toBe('hexOccupied'); // its unit still stands there in planning
    expect(place(7, 9)).toBe('destinationTaken'); // another unit moves there
    expect(place(5, 10)).toBe('destinationTaken'); // another unit is placed there
    expect(place(4, 4)).toBeNull();
    expect(reason(s, { type: 'place', unit: 'outpost', hex: -1 })).toBe('invalidHex');

    expect(reason(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 6, 9) })).toBe('hexOccupied');
    expect(reason(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 5, 10) })).toBe(
      'destinationTaken',
    );
    expect(reason(s, { type: 'moveUnit', unitId: 2, hex: hexOf(s, 7, 9) })).toBe('orderUnchanged');
    expect(reason(s, { type: 'moveUnit', unitId: 1, hex: 999 })).toBe('invalidHex');
    expect(reason(s, { type: 'moveUnit', unitId: 99, hex: hexOf(s, 4, 4) })).toBe('unknownUnit');
  });

  it('a unit in reserve cannot be ordered back to base, and only orders can be cancelled', () => {
    const s = planning({
      units: [
        { kind: 'fpv', at: [5, 10], deploy: 'reserve', to: [5, 10] },
        { kind: 'outpost', at: [3, 9] },
      ],
    });
    expect(reason(s, { type: 'returnUnit', unitId: 1 })).toBe('notDeployed');
    expect(reason(s, { type: 'cancelUnitOrder', unitId: 2 })).toBe('noUnitOrder');
    expect(reason(s, { type: 'returnUnit', unitId: 99 })).toBe('unknownUnit');
    expect(reason(s, { type: 'cancelUnitOrder', unitId: 99 })).toBe('unknownUnit');
  });

  it('a return order is given in planning only', () => {
    const s = wave({ units: [{ kind: 'outpost', at: [3, 9] }] });
    expect(reason(s, { type: 'returnUnit', unitId: 1 })).toBe('notPlanning');
  });

  it('a move or return order drops the recon wing’s UAV order; it cannot get a new one', () => {
    const s = planning({
      units: [
        { kind: 'recon', at: [5, 9], order: { kind: 'launch', hex: hexOf(planning(), 5, 6) } },
      ],
    });
    const m = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 4, 9) });
    const wing = m.state.units[0];
    expect(wing?.kind === 'recon' && wing.order).toBeNull();
    expect(eventsOf(m.events, 'uavOrderCancelled')).toHaveLength(1);
    expect(reason(m.state, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 6) })).toBe(
      'unitNotReady',
    );
    const r = act(s, { type: 'returnUnit', unitId: 1 });
    expect(eventsOf(r.events, 'uavOrderCancelled')).toHaveLength(1);
  });

  it('a recon wing in reserve cannot launch its UAV', () => {
    const s = planning({ units: [{ kind: 'recon', at: [5, 9], deploy: 'reserve', to: [5, 9] }] });
    expect(reason(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 6) })).toBe('unitNotReady');
  });

  it('legal actions list every order the checks accept, targeting the free hexes', () => {
    const s = planning({
      units: [
        { kind: 'fpv', at: [5, 10], deploy: 'reserve', to: [5, 10] },
        { kind: 'outpost', at: [3, 9] },
        { kind: 'outpost', at: [7, 9], to: 'base' },
      ],
    });
    const legal = legalActions(s);
    for (const a of legal) {
      expect(checkAction(s, a)).toBeNull();
    }
    const free = view(s).buildable;
    expect(free).not.toContain(hexOf(s, 5, 10));
    expect(free).not.toContain(hexOf(s, 3, 9));
    expect(free).not.toContain(hexOf(s, 7, 9));
    for (const id of [1, 2, 3]) {
      const targets = legal.filter((a) => a.type === 'moveUnit' && a.unitId === id);
      expect(targets).toHaveLength(free.length);
    }
    const kinds = (id: number): string[] =>
      legal
        .filter((a) => 'unitId' in a && a.unitId === id && a.type !== 'moveUnit')
        .map((a) => a.type)
        .sort();
    expect(kinds(1)).toEqual(['cancelUnitOrder', 'togglePriority']);
    expect(kinds(2)).toEqual(['returnUnit', 'toggleHold']);
    expect(kinds(3)).toEqual(['cancelUnitOrder', 'toggleHold']);
  });
});

describe('6.31 orders during a wave', () => {
  const deployOf = (s: GameState): string | undefined => s.units[0]?.deploy;

  it('a new unit is paid now, sets off at the next upkeep and is ready like one from planning', () => {
    const s = wave({ supply: 20 });
    const r = act(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 10) });
    expect(r.state.supply).toBe(20 - BASE_RULES.units.outpost.cost);
    expect(r.state.units[0]).toMatchObject({ deploy: 'reserve', hex: s.map.warehouse });
    const t2 = endTurn(r.state);
    expect(eventsOf(t2.events, 'deploymentBegun')).toMatchObject([
      { unitKind: 'outpost', packing: false },
    ]);
    // 3 hexes of field: it arrives in the logistics step of the same turn.
    expect(t2.state.units[0]).toMatchObject({ deploy: 'diggingIn', hex: hexOf(s, 5, 10) });
    expect(deployOf(endTurn(t2.state).state)).toBe('ready');
  });

  it('cancelling it before the end of the turn gives the full price back', () => {
    const s = wave({ supply: 20 });
    const r = act(s, { type: 'place', unit: 'fpv', hex: hexOf(s, 5, 10) });
    const unitId = r.state.units[0]?.id ?? 0;
    const back = act(r.state, { type: 'cancelUnitOrder', unitId });
    expect(back.state.units).toEqual([]);
    expect(back.state.supply).toBe(20);
  });

  it('a unit that moves still acts this turn, then packs up for a turn', () => {
    const s = wave({
      units: [{ kind: 'fpv', at: [2, 9], stock: 3 }],
      enemies: [{ kind: 'infantry', at: [2, 6], detected: true }],
    });
    const r = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 5, 9) });
    expect(r.state.units[0]).toMatchObject({ deploy: 'ready', destination: hexOf(s, 5, 9) });
    const enemyId = s.enemies[0]?.id ?? 0;
    expect(reason(r.state, { type: 'strike', unitId: 1, enemyId })).toBeNull();
    const t2 = endTurn(r.state);
    expect(t2.state.units[0]).toMatchObject({ deploy: 'packing', hex: hexOf(s, 2, 9) });
    expect(reason(t2.state, { type: 'strike', unitId: 1, enemyId })).toBe('unitNotReady');
    const t3 = endTurn(t2.state);
    expect(t3.state.units[0]).toMatchObject({ deploy: 'diggingIn', hex: hexOf(s, 5, 9) });
    expect(deployOf(endTurn(t3.state).state)).toBe('ready');
  });

  it('an outpost with a move order still fires in the enemy turn before it packs up', () => {
    const s = wave({
      units: [{ kind: 'outpost', at: [5, 8], holdFire: false }],
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
    const r = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 5, 10) });
    const t2 = endTurn(r.state);
    expect(eventsOf(t2.events, 'outpostFired').length).toBeGreaterThan(0);
  });

  it('an order can be cancelled only until it begins; then it can still be changed', () => {
    const s = wave({ units: [{ kind: 'outpost', at: [2, 9] }] });
    const r = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 5, 9) });
    expect(act(r.state, { type: 'cancelUnitOrder', unitId: 1 }).state.units[0]).toMatchObject({
      deploy: 'ready',
      destination: null,
    });
    const t2 = endTurn(r.state).state;
    expect(reason(t2, { type: 'cancelUnitOrder', unitId: 1 })).toBe('orderBegun');
    const changed = act(t2, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 3, 9) }).state;
    expect(changed.units[0]).toMatchObject({ deploy: 'packing', destination: hexOf(s, 3, 9) });
    const t3 = endTurn(changed).state;
    expect(t3.units[0]).toMatchObject({ deploy: 'diggingIn', hex: hexOf(s, 3, 9) });
    expect(reason(t3, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 5, 9) })).toBe('unitNotReady');
  });

  it('a wing that packs up brings its UAV back, as after a recall', () => {
    const at = hexOf(wave(), 5, 6);
    const s = wave({
      units: [{ kind: 'recon', at: [5, 9], uav: { status: 'flying', center: at, turnsLeft: 4 } }],
    });
    const r = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 3, 9) });
    const wing = endTurn(r.state);
    // The upkeep took one turn of flight first.
    const rechargeTurns = recallRechargeTurns(BASE_RULES.units.recon, 3);
    expect(eventsOf(wing.events, 'uavRecalled')).toEqual([
      { type: 'uavRecalled', unitId: 1, rechargeTurns },
    ]);
    expect(wing.state.units[0]).toMatchObject({
      deploy: 'packing',
      uav: { status: 'recharging', turnsLeft: rechargeTurns },
    });
  });

  it('a truck on its way to a unit that leaves turns back', () => {
    const s = wave({
      units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
      trucks: [{ at: [5, 10], status: 'outbound', target: [5, 6], cargo: 2 }],
    });
    const r = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 3, 9) });
    const t2 = endTurn(r.state);
    expect(eventsOf(t2.events, 'truckTurnedBack')).toMatchObject([{ reason: 'targetLost' }]);
  });

  it('orders still open when the wave ends stay as orders for the next wave', () => {
    const s = wave({
      queue: [],
      supply: 20,
      units: [
        { kind: 'fpv', at: [2, 9], stock: 3 },
        { kind: 'outpost', at: [7, 9] },
      ],
      enemies: [{ kind: 'infantry', at: [2, 7], detected: true, hp: 1 }],
    });
    let r = act(s, { type: 'place', unit: 'outpost', hex: hexOf(s, 5, 10) });
    r = act(r.state, { type: 'moveUnit', unitId: 2, hex: hexOf(s, 8, 10) });
    r = act(r.state, { type: 'strike', unitId: 1, enemyId: s.enemies[0]?.id ?? 0 }, ALWAYS);
    expect(r.state.phase).toBe('planning');
    expect(r.state.units.map((u) => [u.deploy, u.destination !== null])).toEqual([
      ['ready', false],
      ['ready', true],
      ['reserve', true],
    ]);
  });

  it('no order leads to a spotted enemy unit, and hidden ones are not given away', () => {
    const s = wave({
      enemies: [
        { kind: 'infantry', at: [5, 8], detected: true },
        { kind: 'infantry', at: [6, 8] },
        { kind: 'scout', at: [7, 8], detected: true },
      ],
    });
    const place = (col: number): string | null =>
      reason(s, { type: 'place', unit: 'outpost', hex: hexOf(s, col, 8) });
    expect(place(5)).toBe('hexOccupied');
    expect(place(6)).toBeNull();
    expect(place(7)).toBeNull();
    expect(view(s).buildable).not.toContain(hexOf(s, 5, 8));
  });

  it('legal actions agree with the checks during a wave', () => {
    const s = wave({
      supply: 9,
      units: [
        { kind: 'fpv', at: [5, 13], deploy: 'reserve', to: [5, 10] },
        { kind: 'outpost', at: [3, 9] },
        { kind: 'outpost', at: [7, 9], deploy: 'packing', to: [8, 9] },
        { kind: 'outpost', at: [8, 11], deploy: 'diggingIn' },
        { kind: 'outpost', at: [1, 11], to: [2, 12] },
      ],
    });
    const legal = legalActions(s);
    for (const a of legal) expect(checkAction(s, a)).toBeNull();
    const kinds = (id: number): string[] => [
      ...new Set(legal.filter((a) => 'unitId' in a && a.unitId === id).map((a) => a.type)),
    ];
    expect(kinds(1)).toEqual(expect.arrayContaining(['moveUnit', 'cancelUnitOrder']));
    expect(kinds(2)).toContain('moveUnit');
    expect(kinds(2)).not.toContain('cancelUnitOrder');
    expect(kinds(3)).toContain('moveUnit');
    expect(kinds(3)).not.toContain('cancelUnitOrder');
    expect(kinds(4)).not.toContain('moveUnit');
    expect(kinds(5)).toContain('cancelUnitOrder');
    expect(legal.some((a) => a.type === 'returnUnit')).toBe(false);
    expect(new Set(legal.flatMap((a) => (a.type === 'place' ? [a.unit] : [])))).toEqual(
      new Set(UNIT_KINDS.filter((k) => BASE_RULES.units[k].cost <= 9)),
    );
  });
});

describe('5.35 turn counting', () => {
  it('a new unit sets off at wave start, digs in on arrival and is ready at the next upkeep', () => {
    const s = planning({
      units: [{ kind: 'outpost', at: [5, 10], deploy: 'reserve', to: [5, 10] }],
    });
    const start = act(s, { type: 'startWave' });
    expect(eventsOf(start.events, 'deploymentBegun')).toEqual([
      {
        type: 'deploymentBegun',
        unitId: 1,
        unitKind: 'outpost',
        hex: s.map.warehouse,
        destination: hexOf(s, 5, 10),
        packing: false,
      },
    ]);
    // Turn 1 logistics: 3 hexes of field, arrival, digging in.
    expect(eventsOf(start.events, 'unitMoved')).toHaveLength(3);
    expect(eventsOf(start.events, 'unitArrived')).toEqual([
      { type: 'unitArrived', unitId: 1, unitKind: 'outpost', hex: hexOf(s, 5, 10) },
    ]);
    expect(start.state.units[0]).toMatchObject({
      deploy: 'diggingIn',
      hex: hexOf(s, 5, 10),
      destination: null,
    });
    const t2 = endTurn(start.state);
    expect(eventsOf(t2.events, 'unitReady')).toEqual([
      { type: 'unitReady', unitId: 1, unitKind: 'outpost', hex: hexOf(s, 5, 10) },
    ]);
    expect(t2.state.units[0]?.deploy).toBe('ready');
  });

  it('a long trip takes one turn per 3 hexes of field', () => {
    const s = planning({ units: [{ kind: 'fpv', at: [5, 4], deploy: 'reserve', to: [5, 4] }] });
    let r = act(s, { type: 'startWave' });
    const deploys = [r.state.units[0]?.deploy];
    for (let i = 0; i < 3; i++) {
      r = endTurn(r.state);
      deploys.push(r.state.units[0]?.deploy);
    }
    // 9 hexes: travelling after turns 1 and 2, arrives in turn 3, ready in turn 4.
    expect(deploys).toEqual(['travelling', 'travelling', 'diggingIn', 'ready']);
    expect(r.state.units[0]?.hex).toBe(hexOf(s, 5, 4));
  });

  it('a moving unit packs in turn 1 and travels from turn 2', () => {
    const s = planning({ units: [{ kind: 'outpost', at: [2, 9], to: [5, 9] }] });
    const start = act(s, { type: 'startWave' });
    expect(eventsOf(start.events, 'deploymentBegun')[0]?.packing).toBe(true);
    expect(eventsOf(start.events, 'unitMoved')).toEqual([]);
    expect(start.state.units[0]).toMatchObject({ deploy: 'packing', hex: hexOf(s, 2, 9) });
    const t2 = endTurn(start.state);
    expect(eventsOf(t2.events, 'unitMoved')).toHaveLength(3);
    expect(t2.state.units[0]).toMatchObject({ deploy: 'diggingIn', hex: hexOf(s, 5, 9) });
    const t3 = endTurn(t2.state);
    expect(t3.state.units[0]?.deploy).toBe('ready');
  });

  it('a returning unit packs, drives home and is refunded the full price on arrival', () => {
    const s = planning({ supply: 10, units: [{ kind: 'fpv', at: [5, 10], to: 'base', stock: 1 }] });
    const start = act(s, { type: 'startWave' });
    expect(start.state.units[0]?.deploy).toBe('packing');
    const t2 = endTurn(start.state);
    expect(t2.state.units).toEqual([]);
    expect(eventsOf(t2.events, 'unitReturned')).toEqual([
      { type: 'unitReturned', unitId: 1, unitKind: 'fpv', refund: 8 },
    ]);
    // +8 refund on top of turn 2's income.
    expect(t2.state.supply - start.state.supply).toBe(8 + BASE_RULES.economy.incomePerTurn);
  });

  it('a returning unit refund respects the supply cap', () => {
    const s = wave({
      supply: BASE_RULES.economy.supplyCap - 2,
      units: [{ kind: 'recon', at: [5, 12], deploy: 'travelling', to: 'base' }],
    });
    const ctx = createCtx(s, NEVER);
    moveTravellers(ctx);
    expect(ctx.s.units).toEqual([]);
    expect(ctx.s.supply).toBe(BASE_RULES.economy.supplyCap);
  });

  it('travels like a truck: vehicle terrain costs and the truck route', () => {
    // Forest costs 2 move points for vehicles: after one field hex (1) the
    // next forest hex (2) still fits, the one after does not.
    const map = [
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      'FFFFFFFFFFF',
      'FFFFFFFFFFF',
      'FFFFFFFFFFF',
      '...........',
      '...........',
      '...........',
    ];
    const s = wave({
      map,
      units: [{ kind: 'outpost', at: [5, 13], deploy: 'travelling', to: [5, 8] }],
    });
    const route = view(s).units[0]?.route;
    const ctx = createCtx(s, NEVER);
    moveTravellers(ctx);
    const moved = eventsOf(ctx.events, 'unitMoved');
    expect(moved.map((e) => e.to)).toEqual(route?.slice(0, moved.length));
    expect(moved).toHaveLength(2);
    expect(ctx.s.units[0]?.deploy).toBe('travelling');
  });

  it('a unit with no route waits where it is', () => {
    const map = [
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '~~~~~~~~~~~',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
    ];
    const s = wave({
      map,
      units: [{ kind: 'outpost', at: [5, 12], deploy: 'travelling', to: [5, 5] }],
    });
    expect(view(s).units[0]?.route).toBeNull();
    const ctx = createCtx(s, NEVER);
    moveTravellers(ctx);
    expect(ctx.events).toEqual([
      { type: 'unitBlocked', unitId: 1, unitKind: 'outpost', hex: hexOf(s, 5, 12) },
    ]);
    expect(ctx.s.units[0]).toMatchObject({ deploy: 'travelling', hex: hexOf(s, 5, 12) });
  });
});

describe('6.6 a unit that is not ready is idle', () => {
  const states = ['packing', 'travelling', 'diggingIn'] as const;

  it('an FPV spot that is not ready cannot strike', () => {
    for (const deploy of states) {
      const s = wave({
        units: [{ kind: 'fpv', at: [5, 9], deploy, to: deploy === 'diggingIn' ? null : [5, 10] }],
        enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
      });
      const enemyId = enemyAt(s, 5, 7).id;
      expect(reason(s, { type: 'strike', unitId: 1, enemyId })).toBe('unitNotReady');
      expect(legalActions(s).some((a) => a.type === 'strike')).toBe(false);
      expect(view(s).enemies[0]?.strikers ?? []).toEqual([]);
    }
  });

  it('a recon wing that is not ready gets no UAV orders', () => {
    for (const deploy of states) {
      const s = wave({
        units: [{ kind: 'recon', at: [5, 9], deploy, to: deploy === 'diggingIn' ? null : [5, 10] }],
      });
      expect(reason(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 6) })).toBe('unitNotReady');
      expect(legalActions(s).some((a) => a.type === 'launchUav')).toBe(false);
    }
  });

  it('an outpost that is not ready does not detect', () => {
    const spec = (deploy: 'ready' | 'diggingIn'): ScenarioSpec => ({
      units: [{ kind: 'outpost', at: [2, 6], deploy }],
      enemies: [{ kind: 'infantry', at: [2, 5] }],
    });
    for (const [deploy, detected] of [
      ['ready', true],
      ['diggingIn', false],
    ] as const) {
      const ctx = createCtx(wave(spec(deploy)), ALWAYS);
      runDetection(ctx);
      expect(ctx.s.enemies[0]?.detected).toBe(detected);
    }
  });

  it('an outpost that is not ready neither fires nor draws fire, and does not pin', () => {
    const s = wave({
      units: [{ kind: 'outpost', at: [1, 5], deploy: 'diggingIn' }],
      enemies: [{ kind: 'infantry', at: [2, 5] }],
    });
    const ctx = createCtx(s, ALWAYS);
    outpostCombat(ctx);
    expect(ctx.events).toEqual([]);
    expect(ctx.s.units[0]).toMatchObject({ hp: 2, revealed: false });
    const moved = createCtx(s, NEVER);
    moveEnemies(moved);
    expect(moved.s.enemies[0]?.hex).not.toBe(s.enemies[0]?.hex);
  });

  it('a packing outpost still blocks its hex: an enemy walking into it bumps', () => {
    // The infantry's path to the warehouse runs straight down column 5.
    const s = wave({
      units: [{ kind: 'outpost', at: [5, 6], deploy: 'packing', to: [3, 9] }],
      enemies: [{ kind: 'infantry', at: [5, 5] }],
    });
    const ctx = createCtx(s, NEVER);
    moveEnemies(ctx);
    expect(ctx.s.units).toHaveLength(1);
    expect(eventsOf(ctx.events, 'unitOverrun')).toEqual([]);
    expect(ctx.s.enemies[0]?.hex).not.toBe(hexOf(s, 5, 6));
  });

  it('a unit that is not ready asks for no supply', () => {
    for (const deploy of ['ready', ...states] as const) {
      const s = wave({
        units: [
          {
            kind: 'fpv',
            at: [5, 9],
            stock: 0,
            deploy,
            to: deploy === 'ready' || deploy === 'diggingIn' ? null : [3, 9],
          },
        ],
      });
      const requests = rankedRequests(
        s,
        BASE_RULES,
        truckRoutesFromWarehouse(s, BASE_RULES, getGrid(11, 15)),
      );
      expect(requests.length).toBe(deploy === 'ready' ? 1 : 0);
    }
  });

  it('UAV orders given before a move order never launch', () => {
    // A wing with a UAV order that somehow also packs at wave start drops it.
    const s = planning({
      units: [
        { kind: 'recon', at: [5, 9], order: { kind: 'launch', hex: hexOf(planning(), 5, 6) } },
      ],
    });
    const moved = act(s, { type: 'moveUnit', unitId: 1, hex: hexOf(s, 3, 9) });
    const start = act(moved.state, { type: 'startWave' });
    expect(eventsOf(start.events, 'uavLaunched')).toEqual([]);
    const wing = start.state.units[0];
    expect(wing?.kind === 'recon' && wing.uav.status).toBe('ready');
  });
});

describe('6.6 a travelling unit is exposed like a truck', () => {
  /** The route of the only unit of a scenario, as (col, row). */
  function routeOf(spec: ScenarioSpec): At[] {
    return (view(wave(spec)).units[0]?.route ?? []).map(offsetOf);
  }

  const outbound: ScenarioSpec = {
    units: [{ kind: 'outpost', at: [5, 12], deploy: 'travelling', to: [5, 8] }],
  };

  it('a hidden mine on its way destroys it; a returning unit is not refunded', () => {
    const spec: ScenarioSpec = {
      supply: 10,
      units: [{ kind: 'fpv', at: [5, 11], deploy: 'travelling', to: 'base' }],
    };
    const first = routeOf(spec)[0];
    if (!first) throw new Error('no route');
    const s = wave({ ...spec, mines: [{ at: first }] });
    const ctx = createCtx(s, NEVER);
    moveTravellers(ctx);
    expect(ctx.s.units).toEqual([]);
    expect(ctx.s.mines).toEqual([]);
    expect(ctx.s.supply).toBe(10);
    expect(ctx.s.stats.unitsLost).toBe(1);
    expect(eventsOf(ctx.events, 'unitMined')).toEqual([
      { type: 'unitMined', unitId: 1, unitKind: 'fpv', hex: hexOf(s, ...first) },
    ]);
    expect(eventsOf(ctx.events, 'unitReturned')).toEqual([]);
  });

  it('an undetected enemy on its way ambushes it and is spotted', () => {
    const first = routeOf(outbound)[0];
    if (!first) throw new Error('no route');
    const s = wave({ ...outbound, enemies: [{ kind: 'infantry', at: first }] });
    const ctx = createCtx(s, NEVER);
    moveTravellers(ctx);
    expect(ctx.s.units).toEqual([]);
    expect(ctx.s.enemies[0]?.detected).toBe(true);
    const ambush = eventsOf(ctx.events, 'unitAmbushed');
    expect(ambush).toEqual([
      {
        type: 'unitAmbushed',
        unitId: 1,
        unitKind: 'outpost',
        hex: hexOf(s, ...first),
        enemyId: s.enemies[0]?.id,
        enemyKind: 'infantry',
      },
    ]);
    // The player sees the ambush and the enemy that sprang it.
    expect(visibleEvents(ctx.events, ctx.s)).toEqual(ctx.events);
  });

  it('an enemy entering its hex overruns it, outposts included', () => {
    const s = wave({
      units: [{ kind: 'outpost', at: [5, 6], deploy: 'travelling', to: [3, 9] }],
      enemies: [{ kind: 'infantry', at: [5, 5] }],
    });
    const ctx = createCtx(s, NEVER);
    moveEnemies(ctx);
    expect(ctx.s.units).toEqual([]);
    expect(eventsOf(ctx.events, 'unitOverrun')).toHaveLength(1);
  });

  it('a unit packing up stands on its hex: FPV spots are overrun as usual', () => {
    const s = wave({
      units: [{ kind: 'fpv', at: [5, 6], deploy: 'packing', to: [3, 9] }],
      enemies: [{ kind: 'infantry', at: [5, 5] }],
    });
    const ctx = createCtx(s, NEVER);
    moveEnemies(ctx);
    expect(ctx.s.units).toEqual([]);
  });

  it('enemies that hunt trucks hunt travelling units; a standing outpost is not hunted', () => {
    const spec = (deploy: 'travelling' | 'diggingIn'): ScenarioSpec => ({
      units: [
        { kind: 'outpost', at: [9, 7], deploy, to: deploy === 'travelling' ? [9, 10] : null },
      ],
      enemies: [{ kind: 'raider', at: [7, 7] }],
    });
    const hunted = createCtx(wave(spec('travelling')), NEVER);
    moveEnemies(hunted);
    expect(hunted.s.units).toEqual([]);
    expect(eventsOf(hunted.events, 'unitOverrun')).toHaveLength(1);
    const ignored = createCtx(wave(spec('diggingIn')), NEVER);
    moveEnemies(ignored);
    expect(ignored.s.units).toHaveLength(1);
  });

  it('scout drones sweep standing units only', () => {
    const spec = (deploy: 'travelling' | 'ready'): ScenarioSpec => ({
      units: [{ kind: 'fpv', at: [5, 8], deploy, to: deploy === 'travelling' ? [3, 9] : null }],
      enemies: [{ kind: 'scout', at: [5, 1] }],
    });
    for (const [deploy, target] of [
      ['ready', true],
      ['travelling', false],
    ] as const) {
      const s = wave(spec(deploy));
      const hex = sweepTargetHex(s, BASE_RULES, getGrid(11, 15), enemyAt(s, 5, 1));
      expect(hex).toBe(target ? hexOf(s, 5, 8) : s.map.warehouse);
    }
  });

  it('travelling units leave no truck traffic and do not stop sappers planting', () => {
    const s = wave({
      units: [{ kind: 'outpost', at: [5, 12], deploy: 'travelling', to: [5, 9] }],
    });
    const ctx = createCtx(s, NEVER);
    moveTravellers(ctx);
    expect(ctx.s.truckTraffic).toEqual(s.truckTraffic);
    const parked = wave({
      units: [{ kind: 'outpost', at: [5, 10], deploy: 'travelling', to: [5, 9] }],
      truckTraffic: [[5, 10, 1]],
    });
    expect(isMinable(parked, hexOf(parked, 5, 10), 5)).toBe(true);
    const standing = wave({
      units: [{ kind: 'outpost', at: [5, 10], deploy: 'diggingIn' }],
      truckTraffic: [[5, 10, 1]],
    });
    expect(isMinable(standing, hexOf(standing, 5, 10), 5)).toBe(false);
  });
});

describe('6.6 wave cleared', () => {
  it('units still packing, travelling or digging in finish at once; returning ones are refunded', () => {
    const s = wave({
      queue: [],
      supply: 0,
      units: [
        { kind: 'outpost', at: [2, 9], deploy: 'packing', to: [2, 5] },
        { kind: 'fpv', at: [5, 10], deploy: 'travelling', to: [5, 4] },
        { kind: 'outpost', at: [8, 9], deploy: 'diggingIn' },
        { kind: 'recon', at: [7, 5], deploy: 'packing', to: 'base' },
      ],
    });
    const r = endTurn(s);
    expect(eventsOf(r.events, 'waveCleared')).toHaveLength(1);
    expect(r.state.units.map((u) => [u.id, u.deploy, u.destination, offsetOf(u.hex)])).toEqual([
      [1, 'ready', null, [2, 5]],
      [2, 'ready', null, [5, 4]],
      [3, 'ready', null, [8, 9]],
    ]);
    expect(eventsOf(r.events, 'unitReturned')).toEqual([
      { type: 'unitReturned', unitId: 4, unitKind: 'recon', refund: 10 },
    ]);
  });
});

describe('6.10 a moved outpost arrives hidden again', () => {
  const to = [5, 9] as const;
  const units = (deploy: 'ready' | 'travelling'): NonNullable<ScenarioSpec['units']> => [
    { kind: 'outpost', at: [5, 10], revealed: true, deploy, to },
  ];

  it('on arrival, holding fire like a new one; not while it packs up', () => {
    const s = act(planning({ units: units('ready') }), { type: 'startWave' }, NEVER).state;
    expect(unitAt(s, 5, 10)).toMatchObject({ deploy: 'packing', revealed: true });
    const r = act(wave({ units: units('travelling') }), { type: 'endTurn' }, NEVER);
    expect(unitAt(r.state, 5, 9)).toMatchObject({ deploy: 'diggingIn', revealed: false });
    expect(r.state.units[0]).toMatchObject({ holdFire: true });
    expect(act(r.state, { type: 'toggleHold', unitId: 1 }).state.units[0]).toMatchObject({
      holdFire: false,
    });
  });

  it('when the wave ends on its way; one that stays put is still revealed', () => {
    const s = scenario({
      units: [
        { kind: 'outpost', at: [5, 10], revealed: true, deploy: 'packing', to },
        { kind: 'outpost', at: [8, 10], revealed: true },
      ],
    });
    const r = act(s, { type: 'endTurn' });
    expect(r.state.phase).toBe('planning');
    expect(unitAt(r.state, 5, 9)).toMatchObject({ deploy: 'ready', revealed: false });
    expect(unitAt(r.state, 8, 10)).toMatchObject({ revealed: true });
  });
});

describe('6.6 player view', () => {
  it('shows each own unit’s deployment, destination and route', () => {
    const s = planning({
      units: [
        { kind: 'fpv', at: [5, 10], deploy: 'reserve', to: [5, 10] },
        { kind: 'outpost', at: [3, 9] },
      ],
    });
    const v = view(s);
    expect(v.units[0]).toMatchObject({ deploy: 'reserve', destination: hexOf(s, 5, 10) });
    expect(v.units[0]?.route).toHaveLength(3);
    expect(v.units[0]?.route?.at(-1)).toBe(hexOf(s, 5, 10));
    expect(v.units[0]?.reachable).toBe(true);
    expect(v.units[1]).toMatchObject({ deploy: 'ready', destination: null, route: null });
  });

  it('a placement across an impassable river is shown as unreachable', () => {
    const map = [
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '~~~~~~~~~~~',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
      '...........',
    ];
    const s = planning({
      map,
      units: [{ kind: 'fpv', at: [5, 5], deploy: 'reserve', to: [5, 5] }],
    });
    expect(view(s).units[0]).toMatchObject({ reachable: false, route: null });
  });
});

describe('travelTurns (read helper for timing tags)', () => {
  const rules = BASE_RULES;
  const mp = rules.units.fpv.travelMovePoints;

  it('counts turns like the engine: costs fill each turn, empty route is 0', () => {
    const field = Array.from({ length: 10 }, () => 'field' as const);
    expect(travelTurns(rules, field, mp, [])).toBe(0);
    expect(travelTurns(rules, field, mp, [1, 2, 3])).toBe(1);
    expect(travelTurns(rules, field, mp, [1, 2, 3, 4])).toBe(2);
    // Forest costs 2: two forest hexes never share a turn with 3 points.
    const forest = Array.from({ length: 10 }, () => 'forest' as const);
    expect(travelTurns(rules, forest, mp, [1, 2])).toBe(2);
    // Rivers cannot be driven through.
    const river = Array.from({ length: 10 }, () => 'river' as const);
    expect(travelTurns(rules, river, mp, [1])).toBe(Infinity);
  });

  it('agrees with a real deployment through mixed terrain', () => {
    const rows = openMap();
    // Forest across rows 9 to 11 between the warehouse (5, 13) and the target.
    for (const r of [9, 10, 11]) rows[r] = '.....FFF...';
    const s = planning({
      map: rows,
      units: [{ kind: 'outpost', at: [6, 6], deploy: 'reserve', to: [6, 6] }],
    });
    const v = view(s);
    const unit = v.units[0];
    if (!unit?.route) throw new Error('no route');
    const expected = travelTurns(rules, v.terrain, mp, unit.route);
    expect(expected).toBeGreaterThan(1);
    let state = act(s, { type: 'startWave' }).state;
    let arrived = state.units[0]?.deploy === 'diggingIn' ? 1 : 0;
    for (let turn = 2; arrived === 0 && turn < 20; turn++) {
      state = endTurn(state).state;
      if (state.units[0]?.deploy === 'diggingIn') arrived = state.turn;
    }
    expect(arrived).toBe(expected);
  });
});
