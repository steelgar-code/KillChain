/**
 * Standing UAV orders (DESIGN.md 6.3 and 5.33): orders are carried out at the
 * start of the enemy turn (before AA fire) or when the wave starts, the new
 * area is first seen in the next detection step, flight time counts from
 * arrival, and orders never leak or depend on hidden information.
 */
import { describe, expect, it } from 'vitest';
import { createCtx } from '../src/core/context.ts';
import type { GameEvent } from '../src/core/events.ts';
import type { GameState } from '../src/core/state.ts';
import { resetUavOrders, executeUavOrders } from '../src/core/uav.ts';
import { view } from '../src/core/view.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  scenario,
  unitAt,
  type ScenarioSpec,
} from './helpers/scenario.ts';

const base = scenario();
const at = (c: number, r: number): number => hexOf(base, c, r);
/** Index of the first event of a type (-1 if none). */
const indexOf = (events: readonly GameEvent[], type: GameEvent['type']): number =>
  events.findIndex((e) => e.type === type);

describe('UAV orders: execution at the start of the enemy turn', () => {
  /** A flying UAV whose loiter centre is 2 hexes from a detected AA team. */
  const nearAa = (order: NonNullable<ScenarioSpec['units']>): ScenarioSpec => ({
    units: order,
    enemies: [{ kind: 'aa', at: [5, 2], detected: true }],
    queue: [{ kind: 'infantry', sector: 'W' }],
  });
  const flying = { status: 'flying' as const, center: at(5, 4), turnsLeft: 5 };

  it('a re-task away from a detected AA team protects the UAV (runs before AA fire)', () => {
    const stay = act(scenario(nearAa([{ kind: 'recon', at: [5, 11], uav: flying }])), {
      type: 'endTurn',
    });
    // Control: left where it is, the AA team fires at it (NEVER fails the 30% roll).
    const hit = act(
      scenario(nearAa([{ kind: 'recon', at: [5, 11], uav: flying }])),
      {
        type: 'endTurn',
      },
      ALWAYS,
    );
    expect(eventsOf(stay.events, 'uavDown')).toHaveLength(0);
    expect(eventsOf(hit.events, 'uavDown')).toHaveLength(1);

    const s = scenario(
      nearAa([
        { kind: 'recon', at: [5, 11], uav: flying, order: { kind: 'retask', hex: at(5, 8) } },
      ]),
    );
    const r = act(s, { type: 'endTurn' }, ALWAYS);
    expect(eventsOf(r.events, 'uavDown')).toHaveLength(0);
    expect(r.events[0]).toEqual({
      type: 'uavRetasked',
      unitId: 1,
      center: at(5, 8),
      mission: false,
    });
    expect(unitAt(r.state, 5, 11)).toMatchObject({
      uav: { status: 'flying', center: at(5, 8), turnsLeft: 4 },
      order: null,
    });
  });

  it('a launch into AA range can be shot down in the same enemy turn', () => {
    const s = scenario(
      nearAa([{ kind: 'recon', at: [5, 11], order: { kind: 'launch', hex: at(5, 4) } }]),
    );
    const r = act(s, { type: 'endTurn' }, ALWAYS);
    expect(r.events.slice(0, 2).map((e) => e.type)).toEqual(['uavLaunched', 'uavDown']);
    expect(unitAt(r.state, 5, 11)).toMatchObject({ uav: { status: 'lost' }, order: null });
  });

  it('a recall lands the UAV before AA fire; recharge as before (DESIGN.md 5.33)', () => {
    const s = scenario(
      nearAa([
        {
          kind: 'recon',
          at: [5, 11],
          uav: { ...flying, turnsLeft: 1 },
          order: { kind: 'recall', hex: null },
        },
      ]),
    );
    const r = act(s, { type: 'endTurn' }, ALWAYS);
    expect(eventsOf(r.events, 'uavDown')).toHaveLength(0);
    // max(1, 3 - floor(1 / 2)) = 3, minus this turn's upkeep.
    expect(r.events[0]).toEqual({ type: 'uavRecalled', unitId: 1, rechargeTurns: 3 });
    expect(unitAt(r.state, 5, 11)).toMatchObject({
      uav: { status: 'recharging', turnsLeft: 2 },
      order: null,
    });
  });

  it('a recall order lands the UAV with recharge max(1, 3 - floor(turnsLeft / 2))', () => {
    for (const [turnsLeft, expected] of [
      [6, 1],
      [5, 1],
      [4, 1],
      [3, 2],
      [2, 2],
      [1, 3],
    ] as const) {
      const ctx = createCtx(
        scenario({
          units: [
            {
              kind: 'recon',
              at: [5, 11],
              uav: { status: 'flying', center: at(5, 8), turnsLeft },
              order: { kind: 'recall', hex: null },
            },
          ],
        }),
      );
      expect(executeUavOrders(ctx).size).toBe(0);
      expect(ctx.s.units[0]).toMatchObject({
        uav: { status: 'recharging', turnsLeft: expected },
        order: null,
      });
      expect(ctx.events).toEqual([{ type: 'uavRecalled', unitId: 1, rechargeTurns: expected }]);
    }
  });

  it('an order that no longer fits the UAV is dropped without effect', () => {
    const ctx = createCtx(
      scenario({
        units: [
          // Hand-made states (normal play cannot reach them): a launch order on a
          // flying UAV, a re-task and a recall on a recharging one.
          {
            kind: 'recon',
            at: [5, 11],
            uav: { status: 'flying', center: at(5, 8), turnsLeft: 2 },
            order: { kind: 'launch', hex: at(5, 6) },
          },
          {
            kind: 'recon',
            at: [4, 11],
            uav: { status: 'recharging', turnsLeft: 2 },
            order: { kind: 'retask', hex: at(4, 6) },
          },
          {
            kind: 'recon',
            at: [6, 11],
            uav: { status: 'recharging', turnsLeft: 2 },
            order: { kind: 'recall', hex: null },
          },
        ],
      }),
    );
    expect(executeUavOrders(ctx).size).toBe(0);
    expect(ctx.events).toEqual([]);
    expect(ctx.s.units.map((u) => (u.kind === 'recon' ? u.order : undefined))).toEqual([
      null,
      null,
      null,
    ]);
    expect(ctx.s.units[0]).toMatchObject({ uav: { status: 'flying', center: at(5, 8) } });
  });

  it('the new loiter area is first seen in the detection step of the next turn', () => {
    const s = scenario({
      units: [{ kind: 'recon', at: [5, 9] }],
      enemies: [{ kind: 'infantry', at: [5, 3] }],
      queue: [{ kind: 'infantry', sector: 'W' }],
    });
    const o = act(s, { type: 'launchUav', unitId: 1, hex: at(5, 4) }, ALWAYS);
    expect(view(o.state).enemies).toHaveLength(0);
    const r = act(o.state, { type: 'endTurn' }, ALWAYS);
    const spotted = eventsOf(r.events, 'enemySpotted').find((e) => e.enemyKind === 'infantry');
    expect(spotted).toMatchObject({ cause: 'sensor' });
    expect(indexOf(r.events, 'uavLaunched')).toBe(0);
    expect(indexOf(r.events, 'enemySpotted')).toBeGreaterThan(indexOf(r.events, 'turnStarted'));
    expect(view(r.state).enemies.length).toBeGreaterThan(0);
  });

  it('only the latest order is carried out; a cancelled order does nothing', () => {
    let s = scenario({
      units: [{ kind: 'recon', at: [5, 11] }],
      queue: [{ kind: 'infantry', sector: 'W' }],
    });
    s = act(s, { type: 'launchUav', unitId: 1, hex: at(5, 6) }).state;
    s = act(s, { type: 'launchUav', unitId: 1, hex: at(4, 6) }).state;
    const r = act(s, { type: 'endTurn' });
    expect(eventsOf(r.events, 'uavLaunched')).toEqual([
      { type: 'uavLaunched', unitId: 1, center: at(4, 6) },
    ]);
    const c = act(s, { type: 'cancelUavOrder', unitId: 1 }).state;
    const n = act(c, { type: 'endTurn' });
    expect(eventsOf(n.events, 'uavLaunched')).toHaveLength(0);
    expect(unitAt(n.state, 5, 11)).toMatchObject({ uav: { status: 'ready' }, order: null });
  });

  it('flight time counts from arrival: a UAV launched in a wave watches 6 turns', () => {
    let s = scenario({
      turn: 3,
      // Far from every lane of the east sector, so no enemy overruns it.
      units: [{ kind: 'recon', at: [0, 14] }],
      queue: Array.from({ length: 30 }, () => ({
        kind: 'infantry' as const,
        sector: 'E' as const,
      })),
    });
    s = act(s, { type: 'launchUav', unitId: 1, hex: at(2, 9) }).state;
    const after: string[] = [];
    for (let t = 0; t < 8; t++) {
      s = act(s, { type: 'endTurn' }, NEVER).state;
      const u = unitAt(s, 0, 14);
      after.push(
        u.kind === 'recon' && u.uav.status !== 'lost'
          ? `${u.uav.status}:${'turnsLeft' in u.uav ? u.uav.turnsLeft : ''}`
          : '',
      );
    }
    expect(after).toEqual([
      'flying:6',
      'flying:5',
      'flying:4',
      'flying:3',
      'flying:2',
      'flying:1',
      'recharging:3',
      'recharging:2',
    ]);
  });
});

describe('UAV orders given in planning', () => {
  it('are carried out when the wave starts, before turn 1 detection', () => {
    const spec = (withOrder: boolean): ScenarioSpec => ({
      phase: 'planning',
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          order: withOrder ? { kind: 'launch', hex: at(5, 4) } : null,
        },
      ],
      // An enemy already in place, far from every ground sensor.
      enemies: [{ kind: 'infantry', at: [5, 3] }],
      queue: [{ kind: 'infantry', sector: 'W' }],
    });
    const r = act(scenario(spec(true)), { type: 'startWave' }, ALWAYS);
    expect(r.events.slice(0, 3)).toEqual([
      { type: 'waveStarted', wave: 1 },
      { type: 'uavLaunched', unitId: 1, center: at(5, 4) },
      { type: 'turnStarted', wave: 1, turn: 1 },
    ]);
    expect(unitAt(r.state, 5, 11)).toMatchObject({
      uav: { status: 'flying', center: at(5, 4), turnsLeft: 6 },
      order: null,
    });
    expect(r.state.enemies.find((e) => e.hex === at(5, 3))?.detected).toBe(true);
    const control = act(scenario(spec(false)), { type: 'startWave' }, ALWAYS);
    expect(control.state.enemies.find((e) => e.hex === at(5, 3))?.detected).toBe(false);
  });

  it('are dropped when a strike clears the wave', () => {
    const s = scenario({
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'recon', at: [6, 11], order: { kind: 'launch', hex: at(5, 6) } },
        {
          kind: 'recon',
          at: [4, 11],
          uav: { status: 'flying', center: at(4, 6), turnsLeft: 3 },
          order: { kind: 'retask', hex: at(3, 6) },
        },
      ],
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
    // Ids: units 1-3, the default truck 4, the enemy 5.
    const r = act(s, { type: 'strike', unitId: 1, enemyId: 5 }, ALWAYS);
    expect(r.state.phase).toBe('planning');
    for (const u of r.state.units) {
      if (u.kind === 'recon') expect(u).toMatchObject({ uav: { status: 'ready' }, order: null });
    }
    expect(r.events.some((e) => e.type === 'uavOrderCancelled')).toBe(false);
  });
});

describe('a recalled UAV waits for an order to launch (DESIGN.md 6.15)', () => {
  const start = scenario({
    units: [
      {
        kind: 'recon',
        at: [5, 11],
        uav: { status: 'flying', center: at(5, 8), turnsLeft: 4 },
        mission: [
          [5, 8],
          [3, 9],
        ],
        lastPoint: [5, 8],
      },
    ],
    // Still to come, so the wave goes on.
    queue: [{ kind: 'infantry', sector: 'W' }],
  });
  const recall = { type: 'recallUav', unitId: 1 } as const;
  const wing = (s: GameState) => unitAt(s, 5, 11);

  it('switches Auto-launch off as soon as it is ordered', () => {
    const r = act(start, recall);
    expect(wing(r.state)).toMatchObject({ autoLaunch: false, order: { kind: 'recall' } });
    expect(eventsOf(r.events, 'autoLaunchSet')).toEqual([
      { type: 'autoLaunchSet', unitId: 1, autoLaunch: false, cause: 'recall' },
    ]);
    // Recharged, it stays down until the player launches the mission.
    let s = r.state;
    for (let i = 0; i < 3; i++) s = act(s, { type: 'endTurn' }).state;
    expect(wing(s)).toMatchObject({ uav: { status: 'ready' }, autoLaunch: false });
    s = act(act(s, { type: 'launchMission', unitId: 1 }).state, { type: 'endTurn' }).state;
    expect(wing(s)).toMatchObject({ uav: { status: 'flying', center: at(5, 8) } });
  });

  it('switched back on, it launches by itself again', () => {
    let s = act(act(start, recall).state, { type: 'toggleAutoLaunch', unitId: 1 }).state;
    expect(wing(s)).toMatchObject({ autoLaunch: true, order: { kind: 'recall' } });
    s = act(s, { type: 'endTurn' }).state;
    expect(wing(s)).toMatchObject({ uav: { status: 'ready' }, autoLaunch: true });
    expect(wing(act(s, { type: 'endTurn' }).state)).toMatchObject({ uav: { status: 'flying' } });
  });

  it('a recall cancelled or replaced before End turn brings the setting back', () => {
    const recalled = act(start, recall).state;
    expect(wing(act(recalled, { type: 'cancelUavOrder', unitId: 1 }).state)).toMatchObject({
      autoLaunch: true,
      order: null,
    });
    expect(
      wing(act(recalled, { type: 'retaskUav', unitId: 1, hex: at(4, 8) }).state),
    ).toMatchObject({ autoLaunch: true, order: { kind: 'retask' } });
  });

  it('but not a setting that was off, or that the player changed since', () => {
    const cancel = { type: 'cancelUavOrder', unitId: 1 } as const;
    const toggle = { type: 'toggleAutoLaunch', unitId: 1 } as const;
    const off = act(start, toggle).state;
    expect(wing(act(act(off, recall).state, cancel).state)).toMatchObject({ autoLaunch: false });
    const chosen = act(act(act(start, recall).state, toggle).state, toggle).state;
    expect(wing(act(chosen, cancel).state)).toMatchObject({ autoLaunch: false });
  });

  it('a new wing starts on Wait for order (DESIGN.md 6.22)', () => {
    const planning = scenario({ phase: 'planning' });
    const r = act(planning, { type: 'place', unit: 'recon', hex: at(5, 11) });
    expect(r.state.units[0]).toMatchObject({ kind: 'recon', autoLaunch: false });
  });

  it('at the end of the wave every wing goes back to Wait for order (DESIGN.md 6.22)', () => {
    for (const s of [start, act(start, recall).state]) {
      const ctx = createCtx(s);
      resetUavOrders(ctx);
      expect(ctx.s.units[0]).toMatchObject({ autoLaunch: false, order: null });
    }
  });
});

describe('UAV orders and hidden information', () => {
  it('the view shows each pending order, the same whatever is hidden', () => {
    const spec = (hidden: boolean): ScenarioSpec => ({
      units: [
        { kind: 'recon', at: [5, 11], order: { kind: 'launch', hex: at(5, 4) } },
        {
          kind: 'recon',
          at: [4, 11],
          uav: { status: 'flying', center: at(4, 6), turnsLeft: 3 },
          order: { kind: 'recall', hex: null },
        },
      ],
      enemies: hidden ? [{ kind: 'aa', at: [5, 2] }] : [],
    });
    const a = view(scenario(spec(true)));
    const b = view(scenario(spec(false)));
    expect(a.units.map((u) => (u.kind === 'recon' ? u.order : undefined))).toEqual([
      { kind: 'launch', hex: at(5, 4) },
      { kind: 'recall', hex: null },
    ]);
    expect(a.units).toEqual(b.units);
  });
});
