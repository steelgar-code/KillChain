/**
 * Wave preparation, intel and spawning (original spec, "Waves, intel and
 * progression" and "Turn resolution order" step 7).
 *
 * @module
 */
import { ATTACK_PLANS, ENEMY_KINDS, SECTOR_IDS } from '../data/index.ts';
import type { EnemyKind, SectorId, WaveDef } from '../data/index.ts';
import { overrunSupportAt } from './ai.ts';
import { emit, type Ctx } from './context.ts';
import { canPlan, orderByPlan } from './plans.ts';
import { hasRoomFor, isAirborne } from './queries.ts';
import { shuffle } from './rng.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import { waveDef } from './rules.ts';
import { revealAround } from './scout.ts';
import type { Enemy, QueuedEnemy } from './state.ts';

/**
 * The enemy kinds of `kinds` that no wave before `wave` (1-based) had: the
 * ones the player meets for the first time in the campaign (DESIGN.md 6.8,
 * the NEW marks of the intel brief). Reads only the waves before `wave`, so
 * nothing about later waves is revealed. Keeps the order of `kinds`.
 */
export function firstMetKinds(
  waves: readonly Pick<WaveDef, 'composition'>[],
  wave: number,
  kinds: readonly EnemyKind[],
): EnemyKind[] {
  const met = new Set<EnemyKind>();
  for (const def of waves.slice(0, Math.max(0, wave - 1))) {
    for (const [kind, n] of Object.entries(def.composition) as [EnemyKind, number][]) {
      if (n > 0) met.add(kind);
    }
  }
  return kinds.filter((k) => !met.has(k));
}

/**
 * Puts an AA team or an EW truck right behind every armor unit, as far as
 * there are any (DESIGN.md 6.29). The rest keeps its order.
 */
function withEscorts(kinds: readonly EnemyKind[]): EnemyKind[][] {
  const support = kinds.filter((k) => k === 'aa' || k === 'ew');
  const armor = kinds.filter((k) => k === 'armor').length;
  const escorts = support.slice(0, armor);
  let toSkip = escorts.length;
  const groups: EnemyKind[][] = [];
  for (const kind of kinds) {
    if ((kind === 'aa' || kind === 'ew') && toSkip > 0) {
      toSkip--; // it comes with an armor unit
      continue;
    }
    const escort = kind === 'armor' ? escorts.shift() : undefined;
    groups.push(escort === undefined ? [kind] : [kind, escort]);
  }
  return groups;
}

/**
 * Prepares the queue and intel of wave `ctx.s.wave`:
 * - the wave uses 1 or 2 sectors (50/50), or exactly `def.sectors` if the
 *   wave fixes it (wave 10: 3; DESIGN.md 5.31);
 * - the queue holds the wave's enemies, shuffled, each assigned one of the
 *   wave's sectors; armor and the support unit that follows it stay together
 *   (from `escortsFromWave` on; DESIGN.md 6.29);
 * - a wave with raiders and slower fighting units gets a random attack plan,
 *   which decides when the raiders come (`plans.ts`, DESIGN.md 6.30);
 * - intel shows the count +-1 (minimum 2), the kinds present and the likely
 *   sectors; with a single sector it adds a false second one 60% of the time.
 *   With several real sectors intel shows exactly those. It names the attack
 *   plan, 25% of the time a wrong one.
 */
export function prepareWave(ctx: Ctx): void {
  const { s, rules, rng } = ctx;
  const def = waveDef(rules, s.wave);
  if (!def) {
    throw new Error(`No wave ${s.wave}`);
  }
  // A fixed count draws no "two sectors?" roll, so the RNG use of waves
  // without one is unchanged.
  const sectorCount = Math.min(
    SECTOR_IDS.length,
    def.sectors ?? (rng.chance(rules.spawning.twoSectorChance) ? 2 : 1),
  );
  const active: SectorId[] = [];
  while (active.length < sectorCount) {
    active.push(rng.pick(SECTOR_IDS.filter((id) => !active.includes(id))));
  }
  const shown = [...active];
  if (sectorCount === 1 && rng.chance(rules.intel.falseSectorChance)) {
    shown.push(rng.pick(SECTOR_IDS.filter((id) => !shown.includes(id))));
  }
  const kinds: EnemyKind[] = [];
  for (const kind of ENEMY_KINDS) {
    for (let i = 0; i < (def.composition[kind] ?? 0); i++) {
      kinds.push(kind);
    }
  }
  shuffle(rng, kinds);
  const { escortsFromWave } = rules.spawning;
  const groups =
    escortsFromWave !== null && s.wave >= escortsFromWave
      ? withEscorts(kinds)
      : kinds.map((kind) => [kind]);
  const queued = groups.map((group) => {
    const sector = rng.pick(active);
    return group.map((kind, i): QueuedEnemy =>
      i === 0 ? { kind, sector } : { kind, sector, escort: true },
    );
  });
  const error = rules.intel.countError;
  const estimate = kinds.length + rng.intBetween(-error, error);
  const plan = canPlan(rules, kinds) ? rng.pick(ATTACK_PLANS) : null;
  const perTurn = def.spawnsPerTurn ?? rules.spawning.maxSpawnsPerTurn;
  s.queue = plan === null ? queued.flat() : orderByPlan(rules, s.map, plan, queued, perTurn);
  s.intel = {
    wave: s.wave,
    estimatedCount: Math.max(rules.intel.minEstimate, estimate),
    kinds: ENEMY_KINDS.filter((k) => (def.composition[k] ?? 0) > 0),
    sectors: SECTOR_IDS.filter((id) => shown.includes(id)),
    plan:
      plan !== null && rng.chance(rules.intel.falsePlanChance)
        ? rng.pick(ATTACK_PLANS.filter((p) => p !== plan))
        : plan,
  };
}

/**
 * True when no fighting enemy is left, on the map or still to come. Support
 * units (AA teams, EW trucks, scout drones) do not count (DESIGN.md 6.14).
 */
export function waveFought(ctx: Ctx): boolean {
  const { s, rules } = ctx;
  return [...s.enemies, ...s.queue].every((e) => rules.enemies[e.kind].support);
}

/** The wave is over: its remaining support units withdraw (DESIGN.md 6.14). */
export function withdrawSupport(ctx: Ctx): void {
  const { s } = ctx;
  const count = s.enemies.length + s.queue.length;
  s.enemies = [];
  s.queue = [];
  if (count > 0) emit(ctx, { type: 'supportWithdrew', count });
}

/** The hex of `hexes` closest to `from`; the first one of equals. */
function closest(grid: Grid, from: HexIndex, hexes: readonly HexIndex[]): HexIndex {
  return hexes.reduce(
    (best, h) => (hexDistance(grid, from, h) < hexDistance(grid, from, best) ? h : best),
    hexes[0] ?? from,
  );
}

/**
 * Place in the queue of the enemy that appears next, or -1. Raiders held back
 * by the attack plan let the others pass; they come at once when no fighting
 * enemy is left on the map, so nobody waits for them (DESIGN.md 6.30).
 */
function nextInQueue(ctx: Ctx): number {
  const { s, rules } = ctx;
  const ready = s.queue.findIndex((e) => (e.turn ?? 0) <= s.turn);
  if (ready >= 0 || s.queue.length === 0) return ready;
  return s.enemies.some((e) => !rules.enemies[e.kind].support) ? -1 : 0;
}

/**
 * Turn step 7: up to `maxSpawnsPerTurn` queued enemies (or the wave's own
 * `spawnsPerTurn`, and in turn 1 its `firstTurnSpawns`, if set; DESIGN.md
 * 6.11, 6.29) appear on a random hex of their sector with room for them:
 * fewer than 2 ground enemies, and no other armor for armor (DESIGN.md 6.26).
 * Raiders may be held back until a later turn (`nextInQueue`). If the next
 * one has no free hex, spawning stops for this turn.
 * Spawning onto a truck
 * destroys it (DESIGN.md 5.14). A flying enemy may spawn on any hex of its
 * sector, destroys nothing and reveals the outposts around it at once
 * (DESIGN.md 5.27).
 *
 * The support unit that comes with an armor unit appears in the same turn,
 * even as one more than the limit, on the armor's hex or the closest one with
 * room, and follows it from the start (DESIGN.md 6.29).
 */
export function spawnEnemies(ctx: Ctx): void {
  const { s, rules, grid, rng } = ctx;
  const def = waveDef(rules, s.wave);
  const perTurn = def?.spawnsPerTurn ?? rules.spawning.maxSpawnsPerTurn;
  const limit = s.turn === 1 ? (def?.firstTurnSpawns ?? perTurn) : perTurn;
  let leader: Enemy | null = null;
  for (let k = 0; ; k++) {
    const place = nextInQueue(ctx);
    const head = s.queue[place];
    if (!head) {
      return;
    }
    const follows: Enemy | null = head.escort === true ? leader : null;
    if (k >= limit && follows === null) {
      return;
    }
    const flies = isAirborne(rules, head.kind);
    const free = s.map.sectors[head.sector].filter(
      (h) => flies || hasRoomFor(s, rules, h, head.kind),
    );
    if (free.length === 0) {
      return;
    }
    s.queue.splice(place, 1);
    const hex = follows === null ? rng.pick(free) : closest(grid, follows.hex, free);
    const enemy: Enemy = {
      id: s.nextId++,
      kind: head.kind,
      hex,
      hp: rules.enemies[head.kind].maxHp,
      bank: 0,
      detected: false,
      lastSeenHex: null,
      lastSeenTurn: null,
      swept: [],
      mines: rules.enemies[head.kind].minelayer?.mines ?? 0,
      targetId: follows?.id ?? null,
    };
    s.enemies.push(enemy);
    leader = enemy;
    emit(ctx, {
      type: 'enemySpawned',
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      hex,
      sector: head.sector,
    });
    if (flies) {
      revealAround(ctx, enemy);
    } else {
      overrunSupportAt(ctx, hex, enemy);
    }
  }
}
