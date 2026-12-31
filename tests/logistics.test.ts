/**
 * Truck fleet rules (DESIGN.md section 2). Unless noted, the map is 11 x 15
 * open field with the warehouse at (5, 13); trucks have 3 move points.
 */
import { describe, expect, it } from 'vitest';
import { checkAction } from '../src/core/actions.ts';
import { createCtx, type Ctx } from '../src/core/context.ts';
import { newGame } from '../src/core/game.ts';
import { hexDistance } from '../src/core/hex.ts';
import { truckRoutesFromWarehouse } from '../src/core/knowledge.ts';
import { dispatchTrucks, moveTrucks, rankedRequests, runLogistics } from '../src/core/logistics.ts';
import { view } from '../src/core/view.ts';
import { BASE_RULES } from '../src/data/index.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  openMap,
  scenario,
  tryAct,
  unitAt,
  type ScenarioSpec,
} from './helpers/scenario.ts';

function logistics(spec: ScenarioSpec): Ctx {
  const ctx = createCtx(scenario(spec), NEVER);
  runLogistics(ctx);
  return ctx;
}

function queueOf(spec: ScenarioSpec): number[] {
  const s = scenario(spec);
  return rankedRequests(s, BASE_RULES, truckRoutesFromWarehouse(s, BASE_RULES, createCtx(s).grid))
    .filter((r) => r.reachable)
    .map((r) => r.unitId);
}

const keepWave = { queue: [{ kind: 'infantry', sector: 'N' }] } as const;

describe('2.1 fleet', () => {
  it('starts with 1 idle truck at the warehouse', () => {
    const s = newGame('fleet');
    expect(s.trucks).toEqual([
      { id: 1, hex: s.map.warehouse, status: 'idle', targetUnitId: null, cargo: 0 },
    ]);
  });

  it('buys a truck for 6 supply; during planning it is ready at once', () => {
    const s = scenario({ phase: 'planning', supply: 10 });
    const r = act(s, { type: 'buyTruck' });
    expect(r.state.supply).toBe(4);
    expect(r.state.trucks).toHaveLength(2);
    expect(r.state.trucks[1]).toMatchObject({ status: 'idle', hex: s.map.warehouse });
    expect(r.events).toEqual([{ type: 'truckBought', truckId: 2, cost: 6 }]);
  });

  it('a truck bought during a wave joins at the next upkeep and can be dispatched then', () => {
    const s = scenario({
      ...keepWave,
      trucks: 0,
      units: [{ kind: 'fpv', at: [5, 11], stock: 2 }],
    });
    const bought = act(s, { type: 'buyTruck' });
    expect(bought.state.trucks).toHaveLength(0);
    expect(bought.state.trucksOnOrder).toBe(1);
    expect(bought.events).toEqual([{ type: 'truckBought', truckId: null, cost: 6 }]);
    const next = act(bought.state, { type: 'endTurn' });
    expect(next.state.trucksOnOrder).toBe(0);
    const types = next.events.map((e) => e.type);
    expect(types.indexOf('truckJoined')).toBeLessThan(types.indexOf('truckDispatched'));
    expect(eventsOf(next.events, 'truckDelivered')).toHaveLength(1);
  });

  it('allows at most 4 trucks, counting trucks on order', () => {
    expect(tryAct(scenario({ trucks: 4 }), { type: 'buyTruck' })).toMatchObject({
      ok: false,
      reason: 'fleetFull',
    });
    expect(tryAct(scenario({ trucks: 3, trucksOnOrder: 1 }), { type: 'buyTruck' })).toMatchObject({
      reason: 'fleetFull',
    });
    expect(tryAct(scenario({ trucks: 3 }), { type: 'buyTruck' }).ok).toBe(true);
    expect(tryAct(scenario({ supply: 5 }), { type: 'buyTruck' })).toMatchObject({
      reason: 'notEnoughSupply',
    });
  });

  it('a destroyed truck is gone and frees a slot in the fleet', () => {
    const s = scenario({
      trucks: [{}, {}, {}, { at: [5, 5], status: 'returning' }],
      enemies: [{ kind: 'raider', at: [5, 3] }],
      ...keepWave,
    });
    expect(tryAct(s, { type: 'buyTruck' }).ok).toBe(false);
    const r = act(s, { type: 'endTurn' });
    expect(r.state.trucks).toHaveLength(3);
    expect(tryAct(r.state, { type: 'buyTruck' }).ok).toBe(true);
  });
});

describe('2.2 cargo and 2.3 requests', () => {
  it('FPV spots below 4 drones request crates; full spots and outposts do not', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [3, 10], stock: 4 },
        { kind: 'fpv', at: [5, 10], stock: 1 },
        { kind: 'outpost', at: [7, 10], hp: 1 },
      ],
    });
    const reqs = view(s).requests;
    expect(reqs).toEqual([
      {
        unitId: 2,
        unitKind: 'fpv',
        hex: hexOf(s, 5, 10),
        cargo: 'drones',
        crates: 3,
        minCrates: 1,
        priority: false,
        stock: 1,
        reachable: true,
        routeCost: 3,
      },
    ]);
  });

  it('a lost UAV requests 2 crates only after "Order new UAV"', () => {
    const lost = scenario({
      units: [{ kind: 'recon', at: [5, 10], uav: { status: 'lost', ordered: false } }],
    });
    expect(view(lost).requests).toEqual([]);
    const ordered = act(lost, { type: 'orderUav', unitId: 1 });
    expect(ordered.events).toEqual([{ type: 'uavOrdered', unitId: 1, auto: false }]);
    expect(view(ordered.state).requests[0]).toMatchObject({
      cargo: 'uav',
      crates: 2,
      minCrates: 2,
    });
    expect(tryAct(ordered.state, { type: 'orderUav', unitId: 1 })).toMatchObject({
      reason: 'uavAlreadyOrdered',
    });
    const ready = scenario({ units: [{ kind: 'recon', at: [5, 10] }] });
    expect(tryAct(ready, { type: 'orderUav', unitId: 1 })).toMatchObject({ reason: 'uavNotLost' });
  });

  it('dispatch order: priority, then FPV by lowest stock, then UAV orders', () => {
    expect(
      queueOf({
        units: [
          { kind: 'fpv', at: [2, 10], stock: 3 },
          { kind: 'fpv', at: [4, 10], stock: 1 },
          { kind: 'recon', at: [6, 10], uav: { status: 'lost', ordered: true } },
          { kind: 'fpv', at: [8, 10], stock: 2 },
        ],
      }),
    ).toEqual([2, 4, 1, 3]);
    expect(
      queueOf({
        units: [
          { kind: 'fpv', at: [2, 10], stock: 3 },
          { kind: 'fpv', at: [4, 10], stock: 1 },
          { kind: 'recon', at: [6, 10], uav: { status: 'lost', ordered: true }, priority: true },
          { kind: 'fpv', at: [8, 10], stock: 2, priority: true },
        ],
      }),
    ).toEqual([4, 3, 2, 1]);
  });

  it('ties are broken by shortest route, then by unit id', () => {
    expect(
      queueOf({
        // Route costs from the warehouse (5, 13): 10, 3, 1, 3.
        units: [
          { kind: 'fpv', at: [5, 5], stock: 2 },
          { kind: 'fpv', at: [7, 11], stock: 2 },
          { kind: 'fpv', at: [5, 12], stock: 2 },
          { kind: 'fpv', at: [3, 11], stock: 2 },
        ],
      }),
    ).toEqual([3, 2, 4, 1]);
  });

  it('a request already served by a truck is not served twice', () => {
    const ctx = logistics({
      trucks: [{ at: [5, 12], target: [5, 5], cargo: 2 }, {}],
      units: [{ kind: 'fpv', at: [5, 5], stock: 2 }],
    });
    expect(eventsOf(ctx.events, 'truckDispatched')).toHaveLength(0);
  });
});

describe('2.3 dispatch and loading', () => {
  it('loads min(capacity, need) crates and pays 2 supply per crate at loading', () => {
    const empty = createCtx(
      scenario({ supply: 20, units: [{ kind: 'fpv', at: [5, 5], stock: 0 }] }),
    );
    dispatchTrucks(empty);
    expect(empty.s.trucks[0]).toMatchObject({ status: 'outbound', targetUnitId: 1, cargo: 2 });
    expect(empty.s.supply).toBe(16);
    expect(empty.events).toEqual([
      { type: 'truckDispatched', truckId: 2, unitId: 1, crates: 2, cost: 4 },
    ]);
    const almost = createCtx(
      scenario({ supply: 20, units: [{ kind: 'fpv', at: [5, 5], stock: 3 }] }),
    );
    dispatchTrucks(almost);
    expect(almost.s.trucks[0]?.cargo).toBe(1);
    expect(almost.s.supply).toBe(18);
  });

  it('loads only what the pool can pay for; with too little for one crate the truck stays', () => {
    const three = createCtx(
      scenario({ supply: 3, units: [{ kind: 'fpv', at: [5, 5], stock: 0 }] }),
    );
    dispatchTrucks(three);
    expect(three.s.trucks[0]?.cargo).toBe(1);
    expect(three.s.supply).toBe(1);
    const one = createCtx(scenario({ supply: 1, units: [{ kind: 'fpv', at: [5, 5], stock: 0 }] }));
    dispatchTrucks(one);
    expect(one.s.trucks[0]?.status).toBe('idle');
    expect(one.events).toEqual([]);
  });

  it('a UAV order needs both crates at once; until then the queue waits', () => {
    const spec: ScenarioSpec = {
      supply: 3,
      trucks: 2,
      units: [
        { kind: 'recon', at: [5, 10], uav: { status: 'lost', ordered: true }, priority: true },
        { kind: 'fpv', at: [3, 10], stock: 2 },
      ],
    };
    const ctx = createCtx(scenario(spec));
    dispatchTrucks(ctx);
    // The wait starts with one event (DESIGN.md 6.9), not repeated while it lasts.
    expect(ctx.events).toEqual([{ type: 'uavOrderWaiting', unitId: 1, cost: 4 }]);
    expect(unitAt(ctx.s, 5, 10)).toMatchObject({ supplyWait: true });
    const again = createCtx(ctx.s);
    dispatchTrucks(again);
    expect(again.events).toEqual([]);
    const rich = createCtx({ ...ctx.s, supply: 4 });
    dispatchTrucks(rich);
    expect(rich.events).toEqual([
      { type: 'truckDispatched', truckId: 3, unitId: 1, crates: 2, cost: 4 },
    ]);
    expect(unitAt(rich.s, 5, 10)).toMatchObject({ supplyWait: false });
  });

  it('one truck serves one unit per trip: units are supplied one by one', () => {
    const ctx = createCtx(
      scenario({
        units: [
          { kind: 'fpv', at: [5, 5], stock: 1 },
          { kind: 'fpv', at: [6, 5], stock: 2 },
        ],
      }),
    );
    dispatchTrucks(ctx);
    expect(eventsOf(ctx.events, 'truckDispatched').map((e) => e.unitId)).toEqual([1]);
  });

  it('several idle trucks serve several units in queue order, in truck id order', () => {
    const ctx = createCtx(
      scenario({
        trucks: 3,
        units: [
          { kind: 'fpv', at: [5, 5], stock: 3 },
          { kind: 'fpv', at: [6, 5], stock: 0 },
        ],
      }),
    );
    dispatchTrucks(ctx);
    expect(eventsOf(ctx.events, 'truckDispatched').map((e) => [e.truckId, e.unitId])).toEqual([
      [3, 2],
      [4, 1],
    ]);
    expect(ctx.s.trucks[2]?.status).toBe('idle');
  });

  it('skips units no truck can reach', () => {
    const rows = openMap();
    rows[7] = '~~~~~~~~~~~';
    const ctx = createCtx(
      scenario({
        map: rows,
        units: [
          { kind: 'fpv', at: [5, 5], stock: 0 },
          { kind: 'fpv', at: [5, 10], stock: 3 },
        ],
      }),
    );
    dispatchTrucks(ctx);
    expect(eventsOf(ctx.events, 'truckDispatched').map((e) => e.unitId)).toEqual([2]);
    expect(view(ctx.s).requests.map((r) => [r.unitId, r.reachable])).toEqual([[1, false]]);
  });

  it('Hold convoy stops new dispatches; trucks already out finish their trip', () => {
    const ctx = logistics({
      holdConvoy: true,
      trucks: [{}, { at: [5, 12], target: [5, 10], cargo: 2 }],
      units: [
        { kind: 'fpv', at: [5, 10], stock: 2 },
        { kind: 'fpv', at: [7, 10], stock: 0 },
      ],
    });
    expect(eventsOf(ctx.events, 'truckDispatched')).toHaveLength(0);
    expect(eventsOf(ctx.events, 'truckDelivered')).toHaveLength(1);
    const toggled = act(scenario(), { type: 'toggleHoldConvoy' });
    expect(toggled.state.holdConvoy).toBe(true);
    expect(toggled.events).toEqual([{ type: 'holdConvoyToggled', holdConvoy: true }]);
  });

  it('priority is toggled per FPV spot or recon wing', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [5, 5] },
        { kind: 'outpost', at: [6, 5] },
      ],
    });
    const r = act(s, { type: 'togglePriority', unitId: 1 });
    expect(r.state.units[0]).toMatchObject({ priority: true });
    expect(r.events).toEqual([{ type: 'priorityToggled', unitId: 1, priority: true }]);
    expect(tryAct(s, { type: 'togglePriority', unitId: 2 })).toMatchObject({
      reason: 'wrongUnitKind',
    });
  });
});

describe('2.4 movement, routing and danger', () => {
  it('moves 3 move points per turn on vehicle costs', () => {
    const ctx = logistics({ units: [{ kind: 'fpv', at: [5, 6], stock: 2 }] });
    expect(eventsOf(ctx.events, 'truckMoved')).toHaveLength(3);
    expect(hexDistance(ctx.grid, ctx.s.trucks[0]?.hex ?? -1, ctx.s.map.warehouse)).toBe(3);
  });

  it('forest costs 2 and ruins 1.5; unspent points are lost', () => {
    const forest = openMap().map((r) => r.replace(/\./g, 'F'));
    forest[13] = '...........';
    let s = scenario({ map: forest, units: [{ kind: 'fpv', at: [5, 6], stock: 2 }] });
    const steps: number[] = [];
    for (let turn = 0; turn < 3; turn++) {
      const ctx = createCtx(s, NEVER);
      runLogistics(ctx);
      steps.push(eventsOf(ctx.events, 'truckMoved').length);
      s = ctx.s;
    }
    // Turn 1: forest (2) then nothing (1 point left, forest costs 2). No banking after.
    expect(steps).toEqual([1, 1, 1]);
    const ruins = openMap().map((r) => r.replace(/\./g, 'R'));
    const r = logistics({ map: ruins, units: [{ kind: 'fpv', at: [5, 6], stock: 2 }] });
    expect(eventsOf(r.events, 'truckMoved')).toHaveLength(2);
  });

  it('routes around detected enemies and the hexes next to them', () => {
    const ctx = logistics({
      units: [{ kind: 'fpv', at: [5, 10], stock: 2 }],
      enemies: [{ kind: 'infantry', at: [5, 12], detected: true }],
      ...keepWave,
    });
    const visited = eventsOf(ctx.events, 'truckMoved').map((e) => e.to);
    expect(visited).not.toContain(hexOf(ctx.s, 5, 12));
  });

  it('waits when no route exists', () => {
    const ctx = logistics({
      trucks: [{ at: [5, 8], target: [5, 5], cargo: 2 }],
      units: [{ kind: 'fpv', at: [5, 5], stock: 2 }],
      enemies: [
        // Every neighbour of (5, 8), an even row.
        { kind: 'infantry', at: [6, 8], detected: true },
        { kind: 'infantry', at: [5, 7], detected: true },
        { kind: 'infantry', at: [4, 7], detected: true },
        { kind: 'infantry', at: [4, 8], detected: true },
        { kind: 'infantry', at: [4, 9], detected: true },
        { kind: 'infantry', at: [5, 9], detected: true },
      ],
    });
    expect(ctx.events).toEqual([{ type: 'truckBlocked', truckId: 2, hex: hexOf(ctx.s, 5, 8) }]);
    expect(ctx.s.trucks[0]).toMatchObject({ status: 'outbound', cargo: 2 });
  });

  it('delivers on entering the target hex and drives home with the points left', () => {
    const ctx = logistics({ units: [{ kind: 'fpv', at: [5, 11], stock: 2 }] });
    expect(ctx.events.map((e) => e.type)).toEqual([
      'truckDispatched',
      'truckMoved',
      'truckMoved',
      'truckDelivered',
      'truckMoved',
    ]);
    expect(unitAt(ctx.s, 5, 11)).toMatchObject({ stock: 4 });
    expect(ctx.s.trucks[0]).toMatchObject({ status: 'returning', cargo: 0 });
    expect(ctx.s.stats.dronesDelivered).toBe(2);
  });

  it('a truck reaching the warehouse becomes idle and is dispatched again next step', () => {
    const ctx = logistics({
      trucks: [{ at: [5, 12], status: 'returning' }],
      units: [{ kind: 'fpv', at: [5, 5], stock: 2 }],
    });
    expect(ctx.events.map((e) => e.type)).toEqual(['truckMoved', 'truckReturned']);
    expect(ctx.s.trucks[0]?.status).toBe('idle');
    const again = createCtx(ctx.s, NEVER);
    runLogistics(again);
    expect(eventsOf(again.events, 'truckDispatched')).toHaveLength(1);
  });

  it('surplus crates stay on the truck and are refunded at the warehouse', () => {
    const ctx = logistics({
      supply: 10,
      trucks: [{ at: [5, 12], target: [5, 11], cargo: 2 }],
      units: [{ kind: 'fpv', at: [5, 11], stock: 3 }],
    });
    expect(eventsOf(ctx.events, 'truckDelivered')[0]).toMatchObject({ crates: 1, surplus: 1 });
    expect(eventsOf(ctx.events, 'truckReturned')).toEqual([
      { type: 'truckReturned', truckId: 2, refund: 2 },
    ]);
    expect(ctx.s.supply).toBe(12);
  });

  it('a replacement UAV is ready at once, with no recharge (DESIGN.md 6.9)', () => {
    const ctx = logistics({
      trucks: [{ at: [5, 12], target: [5, 11], cargo: 2 }],
      units: [{ kind: 'recon', at: [5, 11], uav: { status: 'lost', ordered: true } }],
    });
    expect(unitAt(ctx.s, 5, 11)).toMatchObject({ uav: { status: 'ready' } });
    expect(eventsOf(ctx.events, 'uavReady')).toHaveLength(0);
    expect(eventsOf(ctx.events, 'truckDelivered')[0]).toMatchObject({ cargo: 'uav', crates: 2 });
  });

  it('the player can order a delivered UAV to launch on the turn it arrives', () => {
    const s = scenario({
      trucks: [{ at: [5, 12], target: [5, 11], cargo: 2 }],
      units: [{ kind: 'recon', at: [5, 11], uav: { status: 'lost', ordered: true } }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const arrived = act(s, { type: 'endTurn' });
    expect(eventsOf(arrived.events, 'truckDelivered')).toHaveLength(1);
    const launch = act(arrived.state, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 8) });
    const flown = act(launch.state, { type: 'endTurn' });
    expect(eventsOf(flown.events, 'uavLaunched')).toHaveLength(1);
    expect(unitAt(flown.state, 5, 11)).toMatchObject({ uav: { status: 'flying' } });
  });

  it('turns back when the target is destroyed and refunds on arrival', () => {
    const ctx = logistics({
      supply: 10,
      trucks: [{ at: [5, 12], status: 'outbound', cargo: 2 }],
      units: [],
    });
    expect(ctx.events.map((e) => e.type)).toEqual([
      'truckTurnedBack',
      'truckMoved',
      'truckReturned',
    ]);
    expect(eventsOf(ctx.events, 'truckTurnedBack')[0]?.reason).toBe('targetLost');
    expect(ctx.s.supply).toBe(14);
  });

  it('recall: turn back now, cargo refunded on arrival (at once at the warehouse)', () => {
    const s = scenario({
      supply: 10,
      trucks: [
        { at: [5, 9], target: [5, 5], cargo: 2 },
        { target: [5, 5], cargo: 1 },
      ],
      units: [{ kind: 'fpv', at: [5, 5], stock: 1 }],
    });
    const r = act(s, { type: 'recallTruck', truckId: 2 });
    expect(r.state.trucks[0]).toMatchObject({ status: 'returning', targetUnitId: null, cargo: 2 });
    expect(r.state.supply).toBe(10);
    expect(eventsOf(r.events, 'truckTurnedBack')[0]?.reason).toBe('recalled');
    const home = act(s, { type: 'recallTruck', truckId: 3 });
    expect(home.state.trucks[1]).toMatchObject({ status: 'idle', cargo: 0 });
    expect(home.state.supply).toBe(12);
    expect(tryAct(home.state, { type: 'recallTruck', truckId: 3 })).toMatchObject({
      reason: 'truckNotOutbound',
    });
    expect(tryAct(s, { type: 'recallTruck', truckId: 99 })).toMatchObject({
      reason: 'unknownTruck',
    });
  });
});

describe('2.5 ambush and overrun', () => {
  it('a truck entering a hex with an undetected enemy is destroyed and reveals it', () => {
    const ctx = logistics({
      turn: 3,
      units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
      enemies: [{ kind: 'infantry', at: [5, 12] }],
      ...keepWave,
    });
    expect(ctx.s.trucks).toHaveLength(0);
    expect(ctx.events.map((e) => e.type)).toEqual([
      'truckDispatched',
      'truckMoved',
      'truckAmbushed',
      'enemySpotted',
    ]);
    expect(eventsOf(ctx.events, 'truckAmbushed')[0]).toMatchObject({
      hex: hexOf(ctx.s, 5, 12),
      enemyKind: 'infantry',
      cargoLost: 2,
    });
    expect(ctx.s.enemies[0]).toMatchObject({
      detected: true,
      lastSeenHex: hexOf(ctx.s, 5, 12),
      lastSeenTurn: 3,
    });
    expect(ctx.s.stats.trucksLost).toBe(1);
    // Cargo is lost: the 4 supply paid at loading are gone.
    expect(ctx.s.supply).toBe(26);
  });

  it('later trucks route around the revealed ambusher in the same step', () => {
    const ctx = logistics({
      trucks: 2,
      units: [
        { kind: 'fpv', at: [5, 9], stock: 0 },
        { kind: 'fpv', at: [5, 8], stock: 1 },
      ],
      enemies: [{ kind: 'infantry', at: [5, 12] }],
      ...keepWave,
    });
    const second = eventsOf(ctx.events, 'truckMoved').filter((e) => e.truckId === 4);
    expect(second.length).toBeGreaterThan(0);
    expect(second.map((e) => e.to)).not.toContain(hexOf(ctx.s, 5, 12));
    expect(ctx.s.trucks).toHaveLength(1);
  });

  it('logistics runs after detection, on the freshest information', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [5, 9], stock: 2 },
        { kind: 'outpost', at: [6, 11] },
      ],
      enemies: [{ kind: 'infantry', at: [5, 11] }],
      ...keepWave,
    });
    // The enemy moves next to the outpost, is detected (sure spot), and the
    // truck routes around it instead of being ambushed.
    const r = act(s, { type: 'endTurn' }, ALWAYS);
    expect(eventsOf(r.events, 'truckAmbushed')).toHaveLength(0);
    expect(r.state.trucks).toHaveLength(1);
  });
});

describe('2.6 between waves', () => {
  it('trucks in transit return at once with a refund; outposts heal; lull restock fills FPV spots', () => {
    const s = scenario({
      supply: 10,
      trucks: [
        { at: [5, 6], target: [5, 5], cargo: 2 },
        { at: [7, 7], status: 'returning', cargo: 1 },
      ],
      units: [
        { kind: 'fpv', at: [5, 5], stock: 0 },
        { kind: 'fpv', at: [3, 5], stock: 1, priority: true },
        { kind: 'outpost', at: [8, 8], hp: 1 },
      ],
      enemies: [{ kind: 'infantry', at: [5, 4], detected: true }],
    });
    // A UAV kill would do too; here the last enemy dies to an FPV strike.
    const withStriker = { ...s, units: s.units };
    const r = act(withStriker, { type: 'strike', unitId: 2, enemyId: 6 }, () => 0);
    expect(r.state.phase).toBe('planning');
    expect(r.state.trucks.every((t) => t.status === 'idle' && t.hex === s.map.warehouse)).toBe(
      true,
    );
    // 10 + refund 6 (3 crates) = 16; restock: priority spot (now 0 stock after
    // the strike) first: 4 drones = 8, then spot 1: 4 drones = 8. Then +8.
    expect(eventsOf(r.events, 'truckReturned').map((e) => e.refund)).toEqual([4, 2]);
    expect(eventsOf(r.events, 'lullRestock')).toEqual([
      { type: 'lullRestock', unitId: 2, drones: 4, cost: 8 },
      { type: 'lullRestock', unitId: 1, drones: 4, cost: 8 },
    ]);
    expect(r.state.supply).toBe(8);
    expect(unitAt(r.state, 8, 8)).toMatchObject({ hp: 2 });
  });

  it('lull restock stops when the pool runs dry, priority spots first, and leaves the wave bonus', () => {
    const s = scenario({
      supply: 7,
      units: [
        { kind: 'fpv', at: [5, 5], stock: 2 },
        { kind: 'fpv', at: [3, 5], stock: 1, priority: true },
      ],
      enemies: [{ kind: 'infantry', at: [5, 4], detected: true }],
    });
    // Strike from spot 1 (stock 2 -> 1); the pool of 7 pays 3 drones for the
    // priority spot. The rest and the wave bonus are left to plan with.
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 4 }, () => 0);
    expect(eventsOf(r.events, 'lullRestock')).toEqual([
      { type: 'lullRestock', unitId: 2, drones: 3, cost: 6 },
    ]);
    expect(r.state.supply).toBe(1 + BASE_RULES.economy.waveBonus);
  });

  it('with an empty pool nothing is restocked: the wave bonus stays (DESIGN.md 6.33)', () => {
    const s = scenario({
      supply: 0,
      units: [{ kind: 'fpv', at: [5, 5], stock: 1 }],
      enemies: [{ kind: 'infantry', at: [5, 4], detected: true }],
    });
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 3 }, () => 0);
    expect(r.state.phase).toBe('planning');
    expect(eventsOf(r.events, 'lullRestock')).toEqual([]);
    expect(r.state.supply).toBe(BASE_RULES.economy.waveBonus);
    // It pays for an FPV spot, an outpost or a truck on its own.
    const hex = view(r.state).buildable[0] ?? 0;
    for (const unit of ['fpv', 'outpost'] as const) {
      expect(checkAction(r.state, { type: 'place', unit, hex })).toBeNull();
    }
    expect(checkAction(r.state, { type: 'buyTruck' })).toBeNull();
  });

  it('trucks do not move during planning; the first logistics step runs at wave start', () => {
    const s = scenario({
      phase: 'planning',
      units: [{ kind: 'fpv', at: [5, 11], stock: 2 }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const toggled = act(s, { type: 'toggleHoldConvoy' });
    expect(toggled.state.trucks[0]?.status).toBe('idle');
    const r = act(s, { type: 'startWave' });
    expect(eventsOf(r.events, 'truckDelivered')).toHaveLength(1);
  });
});

describe('2.7 supplied means reachable', () => {
  it('a unit is reachable when a truck route exists from the warehouse', () => {
    const rows = openMap();
    rows[7] = '~~~~~=~~~~~';
    const s = scenario({
      map: rows,
      units: [
        { kind: 'fpv', at: [5, 5] },
        { kind: 'fpv', at: [5, 10] },
      ],
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
    const v = view(s);
    expect(v.units.map((u) => u.reachable)).toEqual([false, true]);
    // Without the detected enemy on the ford, the north spot is reachable.
    const clear = view({ ...s, enemies: [] });
    expect(clear.units.map((u) => u.reachable)).toEqual([true, true]);
  });

  it('the view lists the request queue and serving trucks', () => {
    const s = scenario({
      trucks: [{ at: [5, 12], target: [5, 5], cargo: 2 }],
      units: [
        { kind: 'fpv', at: [5, 5], stock: 2 },
        { kind: 'fpv', at: [3, 9], stock: 3 },
        { kind: 'fpv', at: [7, 9], stock: 1 },
      ],
    });
    const v = view(s);
    expect(v.requests.map((r) => r.unitId)).toEqual([3, 2]);
    expect(v.units.map((u) => u.servedBy)).toEqual([4, null, null]);
    expect(v.trucks[0]?.route?.at(-1)).toBe(hexOf(s, 5, 5));
    expect(v.fleet).toEqual({ trucks: 1, onOrder: 0, max: 4, idle: 0, truckCost: 6, canBuy: true });
  });
});

describe('moveTrucks', () => {
  it('ignores idle trucks', () => {
    const ctx = createCtx(scenario(), NEVER);
    moveTrucks(ctx);
    expect(ctx.events).toEqual([]);
  });
});
