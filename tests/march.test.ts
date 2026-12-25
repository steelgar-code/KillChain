/**
 * The march far from the player and the attack plans (DESIGN.md 6.30).
 */
import { describe, expect, it } from 'vitest';
import { isMarching } from '../src/core/ai.ts';
import { createCtx } from '../src/core/context.ts';
import { newGame } from '../src/core/game.ts';
import { getGrid, hexDistance } from '../src/core/hex.ts';
import { canPlan, isFast, leadTurns, marchEnd, orderByPlan } from '../src/core/plans.ts';
import { seedToState } from '../src/core/rng.ts';
import type { QueuedEnemy, UavState } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import { prepareWave, spawnEnemies } from '../src/core/waves.ts';
import {
  ATTACK_PLANS,
  BASE_RULES,
  MAP_SIZES,
  type AttackPlan,
  type EnemyKind,
  type MapSizeId,
} from '../src/data/index.ts';
import { act, openMap, scenario, type ScenarioSpec } from './helpers/scenario.ts';

const { march } = BASE_RULES.ai;
/** A map much deeper than the standard one; the warehouse is near the bottom. */
const DEEP = openMap(11, 34);

/** The state after one enemy turn, in which no roll succeeds. */
const step = (spec: ScenarioSpec) =>
  act(scenario({ map: DEEP, turn: 3, ...spec }), { type: 'endTurn' }, () => 0.9999).state;

/** Rows the first enemy moved down in one turn. */
const rows = (spec: ScenarioSpec, from: number): number =>
  Math.floor((step(spec).enemies[0]?.hex ?? 0) / 11) - from;

describe('the march', () => {
  it.each(['infantry', 'raider', 'armor'] as const)('far away, %s moves 6 hexes a turn', (kind) => {
    expect(march.movePoints).toBe(6);
    expect(rows({ enemies: [{ kind, at: [5, 2] }] }, 2)).toBe(6);
  });

  it('ends when the player has spotted the enemy unit, for good', () => {
    const at = [5, 2] as const;
    const spotted = scenario({ map: DEEP, enemies: [{ kind: 'infantry', at, detected: true }] });
    const grid = getGrid(11, 34);
    const [e] = spotted.enemies;
    if (!e) throw new Error('no enemy');
    expect(isMarching(spotted, BASE_RULES, grid, e)).toBe(false);
    // Out of sight again: it was seen once, so it stays slow.
    expect(isMarching(spotted, BASE_RULES, grid, { ...e, detected: false, lastSeenHex: 5 })).toBe(
      false,
    );
    expect(
      isMarching(spotted, BASE_RULES, grid, { ...e, detected: false, lastSeenHex: null }),
    ).toBe(true);
  });

  it('ends at the player’s units and trucks on the road', () => {
    const enemies = [{ kind: 'infantry', at: [5, 5] }] as const;
    // 7 rows away it steps to 3 hexes from the outpost and stops there.
    expect(rows({ enemies, units: [{ kind: 'outpost', at: [5, 12], holdFire: true }] }, 5)).toBe(4);
    // Within 3 hexes it only takes its own step.
    expect(rows({ enemies, units: [{ kind: 'outpost', at: [5, 8], holdFire: true }] }, 5)).toBe(1);
    const s = scenario({
      map: DEEP,
      enemies,
      units: [{ kind: 'fpv', at: [5, 20] }],
      trucks: [{ at: [5, 8], target: [5, 20], cargo: 1 }],
    });
    const [e] = s.enemies;
    if (!e) throw new Error('no enemy');
    expect(isMarching(s, BASE_RULES, getGrid(11, 34), e)).toBe(false);
  });

  it('ends in the area of a flying UAV, so nobody runs through it unseen', () => {
    const grid = getGrid(11, 34);
    const enemies = [{ kind: 'infantry', at: [5, 2] }] as const;
    const end = (uav: UavState): number =>
      step({ enemies, units: [{ kind: 'recon', at: [5, 28], uav }] }).enemies[0]?.hex ?? 0;
    const center = end({ status: 'ready' });
    expect(hexDistance(grid, center, 2 * 11 + 5)).toBe(march.movePoints);
    // A UAV over that hex: it stops at the edge of the area, 2 hexes before it.
    const stopped = end({ status: 'flying', center, turnsLeft: 4 });
    expect(hexDistance(grid, stopped, center)).toBe(BASE_RULES.units.recon.loiterRadius);
  });

  it('ends 10 hexes from the warehouse, without a step beyond', () => {
    let s = scenario({ map: DEEP, enemies: [{ kind: 'raider', at: [5, 2] }] });
    const grid = getGrid(11, 34);
    const away = (): number => hexDistance(grid, s.enemies[0]?.hex ?? 0, s.map.warehouse);
    const seen: number[] = [];
    while (away() > march.fromWarehouse - 2) {
      s = act(s, { type: 'endTurn' }, () => 0.9999).state;
      seen.push(away());
    }
    expect(seen).toContain(march.fromWarehouse);
    expect(seen.at(-1)).toBe(march.fromWarehouse - 2);
  });

  it('never happens on Small and Standard maps', () => {
    const end = (mapSize: MapSizeId) => marchEnd(BASE_RULES, newGame('edge', { mapSize }).map);
    expect((Object.keys(MAP_SIZES) as MapSizeId[]).map(end)).toEqual([
      Infinity,
      Infinity,
      ...Array<number>(3).fill(march.fromWarehouse),
    ]);
  });

  it('is not for scout drones, which fly as fast anyway', () => {
    const s = scenario({ map: DEEP, enemies: [{ kind: 'scout', at: [5, 2] }] });
    const [e] = s.enemies;
    if (!e) throw new Error('no enemy');
    expect(isMarching(s, BASE_RULES, getGrid(11, 34), e)).toBe(false);
  });
});

describe('attack plans', () => {
  const { map } = newGame('plans', {});
  const unit = (kind: EnemyKind): QueuedEnemy => ({ kind, sector: 'N' });
  const groups = (kinds: readonly EnemyKind[]) => kinds.map((k) => [unit(k)]);
  const MIXED = groups(['infantry', 'raider', 'infantry', 'infantry', 'raider', 'infantry']);
  const plan = (p: AttackPlan) => orderByPlan(BASE_RULES, map, p, MIXED, 2);
  const kinds = (q: readonly QueuedEnemy[]) => q.map((e) => e.kind.charAt(0)).join('');

  it('only raiders are fast, and a wave needs both to have a plan', () => {
    expect(isFast(BASE_RULES, 'raider')).toBe(true);
    for (const k of ['infantry', 'armor', 'aa', 'ew', 'scout'] as const) {
      expect(isFast(BASE_RULES, k)).toBe(false);
    }
    expect(canPlan(BASE_RULES, ['infantry', 'raider'])).toBe(true);
    expect(canPlan(BASE_RULES, ['infantry', 'scout'])).toBe(false);
    expect(canPlan(BASE_RULES, ['raider', 'aa'])).toBe(false);
  });

  it('Raid: raiders first, nobody held back', () => {
    const q = plan('raid');
    expect(kinds(q)).toBe('rriiii');
    expect(q.some((e) => 'turn' in e)).toBe(false);
  });

  it('Assault: raiders start later by their lead', () => {
    const lead = leadTurns(BASE_RULES, map, 'N', 'raider');
    // From 13 to 8 hexes away: 5 turns on foot, 2 or 3 for a raider.
    expect(lead).toBe(3);
    const q = plan('assault');
    // They would have appeared in turns 1 and 3.
    expect(q.filter((e) => e.kind === 'raider').map((e) => e.turn)).toEqual([1 + lead, 3 + lead]);
    expect(q.filter((e) => e.kind !== 'raider').some((e) => 'turn' in e)).toBe(false);
  });

  it('Breakthrough: raiders later than in an assault, spread over the second half', () => {
    const turns = (p: AttackPlan) => plan(p).flatMap((e) => e.turn ?? []);
    const late = turns('breakthrough');
    expect(late).toHaveLength(2);
    turns('assault').forEach((t, i) => {
      expect(late[i]).toBeGreaterThan(t);
    });
    expect(kinds(plan('breakthrough'))).toBe('iiiirr');
  });

  it('keeps armor and its escort together and every unit in the queue', () => {
    const escorted = [
      [unit('armor'), { ...unit('ew'), escort: true as const }],
      ...MIXED,
      [unit('armor'), { ...unit('aa'), escort: true as const }],
    ];
    for (const p of ATTACK_PLANS) {
      const q = orderByPlan(BASE_RULES, map, p, escorted, 2);
      expect(kinds(q).split('').sort().join('')).toBe('aaaeiiiirr');
      q.forEach((e, i) => {
        if (e.escort) expect(q[i - 1]?.kind).toBe('armor');
      });
    }
  });

  it('the lead is the same on all big maps, and none if the march ends at the front', () => {
    const lead = (id: MapSizeId) =>
      leadTurns(BASE_RULES, newGame('lead', { mapSize: id }).map, 'N', 'raider');
    expect(Object.keys(MAP_SIZES).map((id) => lead(id as MapSizeId))).toEqual([1, 3, 1, 1, 1]);
    expect(
      leadTurns(
        { ...BASE_RULES, ai: { ...BASE_RULES.ai, march: { ...march, fromWarehouse: 5 } } },
        newGame('lead', { mapSize: 'large' }).map,
        'N',
        'raider',
      ),
    ).toBe(0);
  });
});

describe('a wave with a plan', () => {
  const prepared = (wave: number, seed: number) => {
    const s = scenario({ phase: 'planning', wave });
    s.rng = seedToState(`plan-${seed}`);
    const ctx = createCtx(s);
    prepareWave(ctx);
    return ctx;
  };
  /** The plan the queue follows, read from the raiders' places. */
  const actual = (queue: readonly QueuedEnemy[]): AttackPlan | 'held' =>
    queue.some((e) => e.turn !== undefined) ? 'held' : 'raid';

  it('wave 1 has none; later ones draw each plan, and intel is right most of the time', () => {
    expect(prepared(1, 1).s.intel.plan).toBeNull();
    const hints = new Map<string, number>();
    let raids = 0;
    let rightRaids = 0;
    for (let seed = 0; seed < 300; seed++) {
      const { queue, intel } = prepared(6, seed).s;
      hints.set(intel.plan ?? 'none', (hints.get(intel.plan ?? 'none') ?? 0) + 1);
      if (actual(queue) === 'raid') {
        raids++;
        if (intel.plan === 'raid') rightRaids++;
      }
    }
    expect([...hints.keys()].sort()).toEqual([...ATTACK_PLANS].sort());
    for (const n of hints.values()) expect(n).toBeGreaterThan(60);
    expect(raids).toBeGreaterThan(60);
    expect(rightRaids / raids).toBeGreaterThan(0.6);
    expect(rightRaids / raids).toBeLessThan(0.9);
  });

  const queue: QueuedEnemy[] = [
    { kind: 'raider', sector: 'N', turn: 4 },
    { kind: 'infantry', sector: 'N' },
    { kind: 'infantry', sector: 'N' },
  ];

  it('the others pass a raider that is held back', () => {
    const ctx = createCtx(
      scenario({ turn: 1, queue, enemies: [{ kind: 'infantry', at: [2, 6] }] }),
    );
    spawnEnemies(ctx);
    expect(ctx.s.queue).toEqual([queue[0]]);
    ctx.s.turn = 3;
    spawnEnemies(ctx);
    expect(ctx.s.queue).toHaveLength(1);
    ctx.s.turn = 4;
    spawnEnemies(ctx);
    expect(ctx.s.queue).toEqual([]);
  });

  it('it comes at once when no fighting enemy unit is left on the map', () => {
    const ctx = createCtx(
      scenario({
        turn: 2,
        queue: [
          { kind: 'raider', sector: 'N', turn: 9 },
          { kind: 'raider', sector: 'N', turn: 9 },
        ],
        enemies: [{ kind: 'aa', at: [2, 6] }],
      }),
    );
    spawnEnemies(ctx);
    // One now; the next one waits for its turn again.
    expect(ctx.s.enemies.map((e) => e.kind)).toEqual(['aa', 'raider']);
    expect(ctx.s.queue).toHaveLength(1);
  });

  it('the player sees the hint, not the queue', () => {
    const { s } = prepared(6, 2);
    expect(view(s).intel.plan).toBe(s.intel.plan);
    expect(view(s)).not.toHaveProperty('queue');
  });
});
