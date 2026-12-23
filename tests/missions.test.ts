/**
 * UAV missions (DESIGN.md 6.15): a saved route the UAV flies by itself, one
 * turn per point; Launch Auto or By hand; watching enemy units on contact.
 */
import { describe, expect, it } from 'vitest';
import { checkAction, type Action } from '../src/core/actions.ts';
import { legalActions } from '../src/core/legal.ts';
import type { GameState, ReconWing, UavState } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  scenario,
  tryAct,
  type ScenarioSpec,
  type UnitSpec,
} from './helpers/scenario.ts';

const base = scenario();
const at = (c: number, r: number): number => hexOf(base, c, r);
const A: readonly [number, number] = [5, 8];
const B: readonly [number, number] = [3, 9];
const C: readonly [number, number] = [7, 9];

const flying = (c: number, r: number, turnsLeft = 5): UavState => ({
  status: 'flying',
  center: at(c, r),
  turnsLeft,
});
const wing = (spec: Partial<Extract<UnitSpec, { kind: 'recon' }>> = {}): UnitSpec => ({
  kind: 'recon',
  at: [5, 11],
  mission: [A, B, C],
  ...spec,
});
/** A wave with a far enemy unit still to arrive, so it does not end. */
const wave = (units: UnitSpec[], more: ScenarioSpec = {}): GameState =>
  scenario({ units, queue: [{ kind: 'infantry', sector: 'W' }], ...more });
const reconOf = (s: GameState, id = 1): ReconWing => {
  const u = s.units.find((x) => x.id === id);
  if (u?.kind !== 'recon') throw new Error(`no recon wing ${id}`);
  return u;
};
const planOf = (s: GameState, id = 1): unknown => {
  const u = view(s).units.find((x) => x.id === id);
  return u?.kind === 'recon' ? u.plan : null;
};
const end = (s: GameState, random = NEVER): ReturnType<typeof act> =>
  act(s, { type: 'endTurn' }, random);
/** The hex a flying UAV circles over, or its status. */
const where = (s: GameState, id = 1): number | string => {
  const { uav } = reconOf(s, id);
  return uav.status === 'flying' ? uav.center : uav.status;
};

describe('choosing points', () => {
  const add = (hex: number): Action => ({ type: 'addMissionPoint', unitId: 1, hex });

  it('keeps points in the order they were added and removes them', () => {
    let s = wave([wing({ mission: [] })]);
    for (const p of [A, B, C]) s = act(s, add(at(...p))).state;
    expect(reconOf(s).mission).toEqual([at(...A), at(...B), at(...C)]);
    const removed = act(s, { type: 'removeMissionPoint', unitId: 1, hex: at(...B) });
    expect(reconOf(removed.state).mission).toEqual([at(...A), at(...C)]);
    expect(removed.events).toEqual([{ type: 'missionChanged', unitId: 1, points: 2 }]);
    const cleared = act(s, { type: 'clearMission', unitId: 1 });
    expect(reconOf(cleared.state).mission).toEqual([]);
  });

  it('refuses points too far away, doubles, a seventh point and other units', () => {
    const s = wave([wing(), { kind: 'fpv', at: [2, 11] }]);
    expect(checkAction(s, add(at(5, 4)))).toBe('outOfRange');
    expect(checkAction(s, add(at(...A)))).toBe('missionPointTaken');
    expect(checkAction(s, add(9999))).toBe('invalidHex');
    expect(checkAction(s, { ...add(at(5, 9)), unitId: 2 } as Action)).toBe('wrongUnitKind');
    expect(checkAction(s, { type: 'removeMissionPoint', unitId: 1, hex: at(5, 9) })).toBe(
      'noMissionPoint',
    );
    const full = wave([
      wing({
        mission: [
          [5, 8],
          [4, 8],
          [6, 8],
          [4, 9],
          [6, 9],
          [5, 10],
        ],
      }),
    ]);
    expect(checkAction(full, add(at(5, 9)))).toBe('missionFull');
    expect(checkAction(wave([wing({ mission: [] })]), { type: 'clearMission', unitId: 1 })).toBe(
      'noMission',
    );
  });

  it('plans from the hex a wing is ordered to, and it launches once it is ready', () => {
    const s = scenario({
      phase: 'planning',
      supply: 60,
      units: [{ kind: 'recon', at: [5, 8], deploy: 'reserve', to: [5, 8] }],
      queue: [{ kind: 'infantry', sector: 'W' }],
    });
    // 5,3 is within 6 hexes of the planned hex, not of the warehouse.
    const planned = act(s, add(at(5, 3))).state;
    expect(reconOf(planned).mission).toEqual([at(5, 3)]);
    let now = act(planned, { type: 'startWave' }).state;
    expect(planOf(now)).toEqual({ kind: 'none' });
    for (let i = 0; i < 10 && reconOf(now).deploy !== 'ready'; i++) now = end(now).state;
    expect(reconOf(now).deploy).toBe('ready');
    expect(planOf(now)).toEqual({ kind: 'launch', hex: at(5, 3) });
    expect(where(end(now).state)).toBe(at(5, 3));
  });

  it('a wing on its way back to base takes no points', () => {
    const s = scenario({ phase: 'planning', units: [wing({ to: 'base' })] });
    expect(checkAction(s, add(at(5, 9)))).toBe('unitNotReady');
  });

  it('skips points left out of range by a move', () => {
    const s = wave([wing({ mission: [[5, 2], A] })]);
    expect(planOf(s)).toEqual({ kind: 'launch', hex: at(...A) });
    expect(reconOf(s).mission).toHaveLength(2);
  });
});

describe('flying the route', () => {
  it('launches by itself and rotates between the points, one turn each', () => {
    let s = wave([wing()]);
    expect(planOf(s)).toEqual({ kind: 'launch', hex: at(...A) });
    const seen: (number | string)[] = [];
    for (let i = 0; i < 6; i++) {
      s = end(s).state;
      seen.push(where(s));
    }
    expect(seen).toEqual([A, B, C, A, B, C].map((p) => at(...p)));
  });

  it('recharges after the flight and launches again from the first point', () => {
    let s = wave([wing({ uav: flying(...A, 1), lastPoint: A })]);
    expect(planOf(s)).toEqual({ kind: 'none' });
    const seen: (number | string)[] = [];
    for (let i = 0; i < 5; i++) {
      s = end(s).state;
      seen.push(where(s));
    }
    expect(seen).toEqual(['recharging', 'recharging', 'recharging', 'ready', at(...A)]);
  });

  it('stays at a single point', () => {
    const s = end(wave([wing({ mission: [A] })])).state;
    expect(planOf(s)).toEqual({ kind: 'stay' });
    const next = end(s);
    expect(where(next.state)).toBe(at(...A));
    expect(eventsOf(next.events, 'uavRetasked')).toHaveLength(0);
  });

  it('launches when the wave starts, and the mission is kept after it', () => {
    const s = act(
      scenario({
        phase: 'planning',
        units: [wing()],
        queue: [{ kind: 'infantry', sector: 'W' }],
      }),
      { type: 'startWave' },
    ).state;
    expect(where(s)).toBe(at(...A));
    // The last enemy unit is destroyed: planning starts, the mission stays.
    const won = act(
      scenario({
        units: [
          wing({ uav: flying(...A), lastPoint: A, paused: true }),
          { kind: 'fpv', at: [5, 9] },
        ],
        enemies: [{ kind: 'scout', at: [5, 8], detected: true, hp: 1 }],
      }),
      { type: 'endTurn' },
    ).state;
    expect(won.phase).toBe('planning');
    expect(reconOf(won)).toMatchObject({
      mission: [at(...A), at(...B), at(...C)],
      uav: { status: 'ready' },
      lastPoint: null,
      paused: false,
    });
  });
});

describe('Launch: Auto or By hand', () => {
  it('By hand waits for the player', () => {
    const s = wave([wing({ autoLaunch: false })]);
    expect(planOf(s)).toEqual({ kind: 'await', hex: at(...A) });
    expect(where(end(s).state)).toBe('ready');
    const ordered = act(s, { type: 'launchMission', unitId: 1 }).state;
    expect(reconOf(ordered).order).toEqual({ kind: 'mission', hex: at(...A) });
    expect(checkAction(ordered, { type: 'launchMission', unitId: 1 })).toBe('orderUnchanged');
    const up = end(ordered).state;
    expect(where(up)).toBe(at(...A));
    expect(planOf(up)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('a pending launch follows the route when it is edited', () => {
    const ordered = act(wave([wing({ autoLaunch: false })]), {
      type: 'launchMission',
      unitId: 1,
    }).state;
    const edited = act(ordered, { type: 'removeMissionPoint', unitId: 1, hex: at(...A) }).state;
    expect(reconOf(edited).order).toEqual({ kind: 'mission', hex: at(...B) });
    expect(reconOf(act(edited, { type: 'clearMission', unitId: 1 }).state).order).toBeNull();
  });

  it('says why a mission cannot be launched', () => {
    const why = (u: UnitSpec): unknown =>
      checkAction(wave([u]), { type: 'launchMission', unitId: 1 });
    expect(why(wing())).toBe('orderUnchanged');
    expect(why(wing({ autoLaunch: false, mission: [] }))).toBe('noMission');
    expect(why(wing({ autoLaunch: false, uav: flying(...A) }))).toBe('uavNotReady');
    expect(why({ kind: 'fpv', at: [5, 11] })).toBe('wrongUnitKind');
  });

  it.each([true, false])(
    'keeps the launch setting (Auto: %s) and the mission when the UAV is shot down',
    (autoLaunch) => {
      const lost = end(
        wave([wing({ autoLaunch, mission: [A], uav: flying(...A), lastPoint: A })], {
          enemies: [{ kind: 'aa', at: [5, 6], detected: true }],
        }),
        ALWAYS,
      );
      expect(reconOf(lost.state)).toMatchObject({ uav: { status: 'lost' }, autoLaunch });
      expect(eventsOf(lost.events, 'autoLaunchSet')).toHaveLength(0);
      // The delivered UAV goes by that setting: it starts the mission over, or waits.
      const s = structuredClone(lost.state);
      reconOf(s).uav = { status: 'ready' };
      s.enemies = s.enemies.filter((e) => e.kind !== 'aa');
      expect(planOf(s)).toEqual({ kind: autoLaunch ? 'launch' : 'await', hex: at(...A) });
      expect(where(end(s).state)).toBe(autoLaunch ? at(...A) : 'ready');
    },
  );

  it('known AA does not change the route: the player decides', () => {
    const s = wave([wing({ mission: [A, B], uav: flying(...B), lastPoint: B })], {
      enemies: [{ kind: 'aa', at: [5, 5], detected: true }],
    });
    expect(planOf(s)).toEqual({ kind: 'move', hex: at(...A) });
  });
});

describe('on contact', () => {
  const contact = (more: Partial<Extract<UnitSpec, { kind: 'recon' }>> = {}): GameState =>
    wave([wing({ uav: flying(...A), lastPoint: A, ...more })], {
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
  const id = contact().enemies[0]?.id ?? 0;

  it('holds the mission while it sees an enemy unit', () => {
    const s = contact();
    expect(planOf(s)).toEqual({ kind: 'watch', enemyIds: [id] });
    const r = end(s);
    expect(eventsOf(r.events, 'uavRetasked')).toHaveLength(0);
    expect(where(r.state)).toBe(at(...A));
  });

  it('tells the player once when it starts to watch', () => {
    const s = wave([wing({ mission: [B, A], uav: flying(...B), lastPoint: B })], {
      enemies: [{ kind: 'infantry', at: [5, 7] }],
    });
    const first = end(s, ALWAYS);
    expect(eventsOf(first.events, 'uavWatching')).toEqual([
      { type: 'uavWatching', unitId: 1, enemies: 1 },
    ]);
    expect(reconOf(first.state).watching).toBe(true);
    expect(planOf(first.state)).toMatchObject({ kind: 'watch' });
  });

  it('flies on by itself once the enemy unit is gone', () => {
    const s = contact();
    const gone: GameState = { ...s, enemies: [] };
    expect(planOf(gone)).toEqual({ kind: 'move', hex: at(...B) });
    expect(where(end(gone).state)).toBe(at(...B));
  });

  it('Continue route flies on and does not stop for the same unit on that flight', () => {
    const r = act(contact(), { type: 'toggleMissionHold', unitId: 1 });
    expect(r.events).toEqual([{ type: 'missionHoldToggled', unitId: 1, hold: false }]);
    expect(reconOf(r.state).passed).toEqual([id]);
    expect(planOf(r.state)).toEqual({ kind: 'move', hex: at(...B) });
    // Undoing it: the same action holds the UAV where it is.
    const held = act(r.state, { type: 'toggleMissionHold', unitId: 1 }).state;
    expect(planOf(held)).toEqual({ kind: 'paused' });
    const on = act(held, { type: 'toggleMissionHold', unitId: 1 }).state;
    expect(planOf(on)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('Keep flying ignores enemy units', () => {
    const s = act(contact(), { type: 'toggleWatchContacts', unitId: 1 }).state;
    expect(reconOf(s).watchContacts).toBe(false);
    expect(planOf(s)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('Go to spot puts the mission on hold there until the player continues it', () => {
    const s = act(contact(), { type: 'retaskUav', unitId: 1, hex: at(5, 10) }).state;
    expect(planOf(s)).toEqual({ kind: 'none' });
    const there = end(s).state;
    expect(where(there)).toBe(at(5, 10));
    expect(planOf(there)).toEqual({ kind: 'paused' });
    expect(where(end(there).state)).toBe(at(5, 10));
    const on = act(there, { type: 'toggleMissionHold', unitId: 1 }).state;
    // It goes on after the last point it flew to.
    expect(planOf(on)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('two UAVs never watch the same enemy unit', () => {
    const s = wave(
      [
        wing({ uav: flying(...A), lastPoint: A }),
        wing({ at: [4, 11], uav: flying(...A), lastPoint: A }),
      ],
      { enemies: [{ kind: 'infantry', at: [5, 7], detected: true }] },
    );
    expect(planOf(s, 1)).toMatchObject({ kind: 'watch' });
    expect(planOf(s, 2)).toEqual({ kind: 'move', hex: at(...B) });
    // The one already watching keeps the unit.
    const other: GameState = {
      ...s,
      units: s.units.map((u) => (u.id === 2 ? { ...reconOf(s, 2), watching: true } : u)),
    };
    expect(planOf(other, 1)).toEqual({ kind: 'move', hex: at(...B) });
    expect(planOf(other, 2)).toMatchObject({ kind: 'watch' });
  });

  it('hold and continue need a UAV on its route', () => {
    const why = (u: UnitSpec): unknown =>
      checkAction(wave([u]), { type: 'toggleMissionHold', unitId: 1 });
    expect(why(wing())).toBe('missionNotFlying');
    expect(why(wing({ mission: [A], uav: flying(...A) }))).toBe('missionNotFlying');
    expect(why(wing({ uav: flying(...A, 1) }))).toBe('missionNotFlying');
    expect(why(wing({ mission: [], uav: flying(...A) }))).toBe('missionNotFlying');
  });
});

it('legalActions lists exactly the mission actions that are allowed', () => {
  const states = [
    wave([wing(), wing({ at: [4, 11], autoLaunch: false }), { kind: 'fpv', at: [2, 11] }]),
    wave([wing({ uav: flying(...A), lastPoint: A })], {
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    }),
    scenario({ phase: 'planning', units: [wing({ to: 'base' }), wing({ at: [4, 11] })] }),
  ];
  for (const s of states) {
    const listed = new Set(legalActions(s).map((a) => JSON.stringify(a)));
    for (const u of s.units) {
      for (const type of [
        'clearMission',
        'launchMission',
        'toggleMissionHold',
        'toggleAutoLaunch',
        'toggleWatchContacts',
      ] as const) {
        const a: Action = { type, unitId: u.id };
        expect([type, u.id, listed.has(JSON.stringify(a))]).toEqual([type, u.id, tryAct(s, a).ok]);
      }
      for (let hex = 0; hex < s.map.terrain.length; hex++) {
        for (const type of ['addMissionPoint', 'removeMissionPoint'] as const) {
          const a: Action = { type, unitId: u.id, hex };
          expect([type, u.id, hex, listed.has(JSON.stringify(a))]).toEqual([
            type,
            u.id,
            hex,
            checkAction(s, a) === null,
          ]);
        }
      }
    }
  }
});
