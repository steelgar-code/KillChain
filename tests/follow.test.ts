/**
 * Following an enemy unit with a UAV (DESIGN.md 6.27): the UAV goes where its
 * target goes, searches the last seen spot for one more turn when it loses
 * it, and then returns to its mission. By itself on a mission, or by order.
 */
import { describe, expect, it } from 'vitest';
import { checkAction, type Action } from '../src/core/actions.ts';
import { visibleEvents, type GameEvent } from '../src/core/events.ts';
import { hexDistance } from '../src/core/hex.ts';
import { legalActions } from '../src/core/legal.ts';
import { noteFollowing } from '../src/core/mission.ts';
import { damageEnemy } from '../src/core/combat.ts';
import { createCtx } from '../src/core/context.ts';
import type { GameState, ReconWing, UavState, UavTarget } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  scenario,
  tryAct,
  type EnemySpec,
  type UnitSpec,
} from './helpers/scenario.ts';

const base = scenario();
const at = (c: number, r: number): number => hexOf(base, c, r);
type Pos = readonly [number, number];
const A: Pos = [5, 8];
const B: Pos = [3, 9];

const flying = (c: number, r: number, turnsLeft = 5): UavState => ({
  status: 'flying',
  center: at(c, r),
  turnsLeft,
});
type WingSpec = Partial<Extract<UnitSpec, { kind: 'recon' }>>;
/** A wing whose UAV flies its mission over point A. */
const wing = (spec: WingSpec = {}): UnitSpec => ({
  kind: 'recon',
  at: [5, 11],
  mission: [A, B],
  uav: flying(...A),
  lastPoint: A,
  ...spec,
});
const seen = (kind: EnemySpec['kind'], pos: Pos): EnemySpec => ({ kind, at: pos, detected: true });
const wave = (units: UnitSpec[], enemies: EnemySpec[]): GameState =>
  scenario({ units, enemies, queue: [{ kind: 'infantry', sector: 'W' }] });
const reconOf = (s: GameState, id = 1): ReconWing => {
  const u = s.units.find((x) => x.id === id);
  if (u?.kind !== 'recon') throw new Error(`no recon wing ${id}`);
  return u;
};
const planOf = (s: GameState, id = 1): unknown => {
  const u = view(s).units.find((x) => x.id === id);
  return u?.kind === 'recon' ? u.plan : null;
};
const enemyId = (s: GameState, i = 0): number => s.enemies[i]?.id ?? 0;
const hexOfEnemy = (s: GameState, id: number): number | undefined =>
  s.enemies.find((e) => e.id === id)?.hex;
/** End turn: every spotted enemy unit stays in sight (ALWAYS) or gets lost (NEVER). */
const end = (s: GameState, random = ALWAYS): ReturnType<typeof act> =>
  act(s, { type: 'endTurn' }, random);
const where = (s: GameState, id = 1): number | string => {
  const { uav } = reconOf(s, id);
  return uav.status === 'flying' ? uav.center : uav.status;
};
const told = (events: readonly GameEvent[]): string[] =>
  events.flatMap((e) =>
    e.type === 'uavFollowing'
      ? [`${e.unitId} ${e.again ? 'found' : 'follows'} ${e.enemyKind}`]
      : e.type === 'uavTargetLost'
        ? [`${e.unitId} lost ${e.enemyKind}`]
        : e.type === 'uavFollowEnded'
          ? [`${e.unitId} ended ${e.cause}${e.mission ? '' : ' (no mission)'}`]
          : [],
  );
const order = (id: number, target: number): Action => ({
  type: 'followEnemy',
  unitId: id,
  enemyId: target,
});

describe('by itself, on a mission', () => {
  it('flies after the enemy unit from turn to turn and says so once', () => {
    let s = wave([wing()], [seen('raider', [5, 6])]);
    const id = enemyId(s);
    const first = hexOfEnemy(s, id);
    let r = end(s);
    expect(told(r.events)).toEqual(['1 follows raider']);
    expect(where(r.state)).toBe(first);
    s = r.state;
    const second = hexOfEnemy(s, id);
    expect(second).not.toBe(first);
    expect(planOf(s)).toMatchObject({ kind: 'follow', enemyId: id, hex: second, lost: false });
    r = end(s);
    expect(where(r.state)).toBe(second);
    expect(told(r.events)).toEqual([]);
  });

  it('does not name a unit it follows and loses in the same turn', () => {
    const s = wave([wing()], [seen('raider', [5, 6])]);
    const id = enemyId(s);
    const r = end(s, NEVER);
    expect(r.state.enemies.find((e) => e.id === id)?.detected).toBe(false);
    expect(told(r.events)).toEqual(['1 follows raider', '1 lost raider']);
    const shown = visibleEvents(r.events, r.state);
    expect(told(shown)).toEqual(told(r.events));
    expect(shown.find((e) => e.type === 'uavFollowing')).toMatchObject({ enemyId: null });
  });

  it('a mission of one point follows, too; Fly through does not', () => {
    const enemies = [seen('infantry', [5, 7])];
    expect(planOf(wave([wing({ mission: [A] })], enemies))).toMatchObject({ kind: 'follow' });
    expect(planOf(wave([wing({ watchContacts: false })], enemies))).toMatchObject({
      kind: 'move',
    });
    expect(planOf(wave([wing({ watchContacts: false, mission: [A] })], enemies))).toEqual({
      kind: 'stay',
    });
  });

  it('switching to Fly through ends it', () => {
    const s = end(wave([wing()], [seen('infantry', [5, 6])])).state;
    expect(reconOf(s).follow).not.toBeNull();
    const off = act(s, { type: 'toggleWatchContacts', unitId: 1 }).state;
    expect(reconOf(off).follow).toBeNull();
    expect(planOf(off)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('picks fighting units before support units, then the closest to the warehouse', () => {
    const s = wave(
      [wing()],
      [seen('aa', [5, 8]), seen('infantry', [5, 6]), seen('infantry', [5, 9])],
    );
    expect(planOf(s)).toMatchObject({ enemyId: enemyId(s, 2), enemyKind: 'infantry' });
  });

  it('never picks an AA team by itself, but follows one by order', () => {
    const s = wave([wing()], [seen('aa', [5, 7])]);
    expect(planOf(s)).toEqual({ kind: 'move', hex: at(...B) });
    expect(checkAction(s, order(1, enemyId(s)))).toBeNull();
  });

  it('two UAVs never follow the same enemy unit by themselves', () => {
    const s = wave([wing(), wing({ at: [4, 11] })], [seen('infantry', [5, 7])]);
    expect(planOf(s, 1)).toMatchObject({ kind: 'follow' });
    expect(planOf(s, 2)).toEqual({ kind: 'move', hex: at(...B) });
    // The one that already follows it keeps it.
    const later = end(s).state;
    expect(reconOf(later, 1).follow).not.toBeNull();
    expect(reconOf(later, 2).follow).toBeNull();
    const two = wave([wing(), wing({ at: [4, 11] })], [seen('infantry', [5, 7])]);
    const follow = {
      enemyId: enemyId(two),
      enemyKind: 'infantry',
      hex: at(5, 7),
      lost: false,
    } as const;
    reconOf(two, 2).follow = follow;
    expect(planOf(two, 1)).toEqual({ kind: 'move', hex: at(...B) });
    expect(planOf(two, 2)).toMatchObject({ kind: 'follow' });
  });

  it('stays at the edge of its range while its area covers the unit, then gives up', () => {
    // The wing's range ends 6 hexes away; the area covers 2 more.
    const edge = wave([wing({ uav: flying(5, 5) })], [seen('armor', [5, 4])]);
    const plan = planOf(edge) as { hex: number };
    expect(plan).toMatchObject({ kind: 'follow', at: at(5, 4) });
    const { grid } = createCtx(edge);
    expect(hexDistance(grid, plan.hex, at(5, 11))).toBe(6);
    expect(hexDistance(grid, plan.hex, at(5, 4))).toBe(1);
    // Moved too far away: it says so and returns to its mission.
    const target = { enemyId: enemyId(edge), enemyKind: 'armor', hex: at(5, 4), lost: false };
    const far = wave(
      [wing({ uav: flying(5, 5), follow: target as UavTarget })],
      [seen('armor', [5, 2])],
    );
    const ctx = createCtx(far, NEVER);
    noteFollowing(ctx);
    expect(told(ctx.events)).toEqual(['1 ended outOfReach']);
    expect(planOf(ctx.s)).toMatchObject({ kind: 'move' });
  });
});

describe('the target is gone or lost', () => {
  const start = (): GameState => end(wave([wing()], [seen('infantry', [5, 6])])).state;

  it('destroyed: the UAV returns to its mission at once', () => {
    const ctx = createCtx(start(), NEVER);
    const { s } = ctx;
    const target = s.enemies[0];
    if (!target) throw new Error('no enemy');
    damageEnemy(ctx, target, target.hp, 'fpv');
    expect(told(ctx.events)).toEqual(['1 ended gone']);
    expect(reconOf(s).follow).toBeNull();
    expect(planOf(s)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('lost: it searches the last seen spot for one more turn, then returns to its mission', () => {
    const s = start();
    const last = hexOfEnemy(s, enemyId(s));
    const lost = end(s, NEVER);
    expect(eventsOf(lost.events, 'uavTargetLost')).toEqual([
      { type: 'uavTargetLost', unitId: 1, enemyKind: 'infantry', hex: last },
    ]);
    expect(planOf(lost.state)).toMatchObject({ kind: 'follow', hex: last, lost: true });
    const over = end(lost.state, NEVER);
    expect(where(over.state)).toBe(last);
    expect(told(over.events)).toEqual(['1 ended lost']);
    expect(planOf(over.state)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('found again: it goes on following', () => {
    const lost = end(start(), NEVER).state;
    const r = end(lost);
    expect(told(r.events)).toEqual(['1 found infantry']);
    expect(planOf(r.state)).toMatchObject({ kind: 'follow', lost: false });
  });

  it('gives nothing away about a lost unit', () => {
    const lost = end(start(), NEVER).state;
    const hidden = structuredClone(lost);
    hidden.enemies = hidden.enemies.filter((e) => e.id !== reconOf(lost).follow?.enemyId);
    expect(planOf(hidden)).toEqual(planOf(lost));
  });

  it('on the last turn of flight it only returns to recharge', () => {
    const s = end(wave([wing({ uav: flying(...A, 2) })], [seen('infantry', [5, 6])])).state;
    expect(planOf(s)).toEqual({ kind: 'none' });
    const home = end(s).state;
    expect(where(home)).toBe('recharging');
    expect(reconOf(home).follow).toBeNull();
  });
});

describe('by order', () => {
  it('a ready UAV launches to the enemy unit and follows it', () => {
    const s = wave(
      [wing({ uav: { status: 'ready' }, autoLaunch: false })],
      [seen('raider', [5, 7])],
    );
    const r = act(s, order(1, enemyId(s)));
    expect(reconOf(r.state).order).toEqual({
      kind: 'follow',
      hex: at(5, 7),
      enemyId: enemyId(s),
      enemyKind: 'raider',
    });
    const next = end(r.state);
    expect(eventsOf(next.events, 'uavLaunched')).toHaveLength(1);
    expect(told(next.events)).toEqual(['1 follows raider']);
    expect(where(next.state)).toBe(at(5, 7));
    expect(planOf(next.state)).toMatchObject({ kind: 'follow' });
  });

  it('takes the unit over from another wing, which goes on with its mission', () => {
    const s = end(
      wave([wing(), wing({ at: [4, 11], watchContacts: false })], [seen('infantry', [5, 6])]),
    ).state;
    const id = enemyId(s);
    expect(reconOf(s, 1).follow?.enemyId).toBe(id);
    const ordered = act(s, order(2, id)).state;
    expect(planOf(ordered, 1)).toMatchObject({ kind: 'move' });
    const next = end(ordered).state;
    expect(reconOf(next, 1).follow).toBeNull();
    expect(reconOf(next, 2).follow?.enemyId).toBe(id);
    // A second order for the same unit replaces the first one.
    const both = act(act(s, order(2, id)).state, { type: 'cancelUavOrder', unitId: 2 }).state;
    expect(planOf(both, 1)).toMatchObject({ kind: 'follow' });
  });

  it('works for a UAV held in place, which then goes back to its mission', () => {
    const s = wave([wing({ paused: true })], [seen('infantry', [5, 6])]);
    expect(planOf(s)).toEqual({ kind: 'paused' });
    const on = end(act(s, order(1, enemyId(s))).state).state;
    expect(planOf(on)).toMatchObject({ kind: 'follow' });
    const over = end(end(on, NEVER).state, NEVER).state;
    expect(planOf(over)).toEqual({ kind: 'move', hex: at(...B) });
  });

  it('without a mission the UAV stays where it lost the unit', () => {
    const s = wave([wing({ mission: [] })], [seen('infantry', [5, 6])]);
    expect(planOf(s)).toEqual({ kind: 'none' });
    const on = end(act(s, order(1, enemyId(s))).state).state;
    const stop = act(on, { type: 'toggleMissionHold', unitId: 1 }).state;
    expect(planOf(stop)).toEqual({ kind: 'none' });
    const lost = end(on, NEVER).state;
    const over = end(lost, NEVER);
    expect(told(over.events)).toEqual(['1 ended lost (no mission)']);
    expect(planOf(over.state)).toEqual({ kind: 'none' });
  });

  it('an order for a unit destroyed before End turn is dropped', () => {
    const s = wave([wing({ watchContacts: false })], [seen('infantry', [5, 6])]);
    const ctx = createCtx(act(s, order(1, enemyId(s))).state, NEVER);
    expect(reconOf(ctx.s).order).not.toBeNull();
    const target = ctx.s.enemies[0];
    if (!target) throw new Error('no enemy');
    damageEnemy(ctx, target, target.hp, 'fpv');
    expect(reconOf(ctx.s).order).toBeNull();
  });

  it('is refused for units out of sight or reach and for UAVs that cannot fly', () => {
    const why = (spec: WingSpec, enemy: EnemySpec): unknown => {
      const s = wave([wing(spec)], [enemy]);
      return checkAction(s, order(1, enemyId(s)));
    };
    expect(why({}, { kind: 'infantry', at: [5, 6] })).toBe('enemyNotVisible');
    expect(why({}, seen('infantry', [5, 2]))).toBe('outOfRange');
    expect(why({ uav: flying(...A, 1) }, seen('infantry', [5, 6]))).toBe('uavReturning');
    const recharging: UavState = { status: 'recharging', turnsLeft: 2 };
    expect(why({ uav: recharging }, seen('infantry', [5, 6]))).toBe('uavNotReady');
    expect(why({}, seen('infantry', [5, 6]))).toBe('orderUnchanged');
    expect(why({ watchContacts: false }, seen('infantry', [5, 6]))).toBeNull();
  });

  it('legalActions lists exactly the units that can be followed', () => {
    const s = wave(
      [
        wing(),
        wing({ at: [8, 13], uav: { status: 'ready' } }),
        wing({ at: [4, 11], uav: flying(4, 8, 1) }),
      ],
      [seen('infantry', [5, 6]), seen('raider', [5, 3]), { kind: 'armor', at: [4, 7] }],
    );
    const listed = new Set(legalActions(s).map((a) => JSON.stringify(a)));
    for (const u of s.units) {
      for (const e of s.enemies) {
        const a = order(u.id, e.id);
        expect([u.id, e.kind, listed.has(JSON.stringify(a))]).toEqual([
          u.id,
          e.kind,
          tryAct(s, a).ok,
        ]);
      }
    }
  });
});
