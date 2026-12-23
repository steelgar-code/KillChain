/**
 * Wave preparation, intel and spawning (original spec, "Waves, intel and
 * progression" and "Turn resolution order" step 7).
 *
 * @module
 */
import { ENEMY_KINDS, SECTOR_IDS } from '../data/index.ts';
import type { EnemyKind, SectorId, WaveDef } from '../data/index.ts';
import { overrunSupportAt } from './ai.ts';
import { emit, type Ctx } from './context.ts';
import { hasRoomFor, isAirborne } from './queries.ts';
import { shuffle } from './rng.ts';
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
 * Prepares the queue and intel of wave `ctx.s.wave`:
 * - the wave uses 1 or 2 sectors (50/50), or exactly `def.sectors` if the
 *   wave fixes it (wave 10: 3; DESIGN.md 5.31);
 * - the queue holds the wave's enemies, shuffled, each assigned one of the
 *   wave's sectors;
 * - intel shows the count +-1 (minimum 2), the kinds present and the likely
 *   sectors; with a single sector it adds a false second one 60% of the time.
 *   With several real sectors intel shows exactly those.
 */
export function prepareWave(ctx: Ctx): void {
  const { s, rules, rng } = ctx;
  const def = rules.waves[s.wave - 1];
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
  s.queue = kinds.map((kind): QueuedEnemy => ({ kind, sector: rng.pick(active) }));
  const error = rules.intel.countError;
  s.intel = {
    wave: s.wave,
    estimatedCount: Math.max(rules.intel.minEstimate, kinds.length + rng.intBetween(-error, error)),
    kinds: ENEMY_KINDS.filter((k) => (def.composition[k] ?? 0) > 0),
    sectors: SECTOR_IDS.filter((id) => shown.includes(id)),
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

/**
 * Turn step 7: up to `maxSpawnsPerTurn` queued enemies (in turn 1 the wave's
 * own `firstTurnSpawns`, if set; DESIGN.md 6.11) appear on a random hex
 * of their sector with room for them: fewer than 2 ground enemies, and no
 * other armor for armor (DESIGN.md 6.26). If the head of the
 * queue has no free hex, spawning stops for this turn. Spawning onto a truck
 * destroys it (DESIGN.md 5.14). A flying enemy may spawn on any hex of its
 * sector, destroys nothing and reveals the outposts around it at once
 * (DESIGN.md 5.27).
 */
export function spawnEnemies(ctx: Ctx): void {
  const { s, rules, rng } = ctx;
  const { maxSpawnsPerTurn } = rules.spawning;
  const limit =
    s.turn === 1
      ? (rules.waves[s.wave - 1]?.firstTurnSpawns ?? maxSpawnsPerTurn)
      : maxSpawnsPerTurn;
  for (let k = 0; k < limit; k++) {
    const head = s.queue[0];
    if (!head) {
      return;
    }
    const flies = isAirborne(rules, head.kind);
    const free = s.map.sectors[head.sector].filter(
      (h) => flies || hasRoomFor(s, rules, h, head.kind),
    );
    if (free.length === 0) {
      return;
    }
    s.queue.shift();
    const hex = rng.pick(free);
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
      targetId: null,
    };
    s.enemies.push(enemy);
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
