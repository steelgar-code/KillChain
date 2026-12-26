/**
 * Detection and fog of war (original spec, "Detection and fog of war" and
 * "Formulas").
 *
 * Detection is rolled every turn after enemies move (turn step 9):
 * - the warehouse always spots enemies next to it, and a firing outpost the
 *   ground enemies next to it (they are in a fight);
 * - every other chance is in the terrain table, by the enemy's `signature`
 *   (DESIGN.md 6.23): `near` for a quiet outpost next to it, `far` for an
 *   outpost or the warehouse 2 hexes away with a view of the hex (forest
 *   between them blocks it), `uav` for a flying UAV within its loiter radius;
 * - an outpost's and a UAV's chance is multiplied by its unit's rank factor
 *   (DESIGN.md 6.32); the warehouse counts as a Veteran;
 * - every rolled chance is multiplied by 0.6 if an EW truck is within 3 hexes
 *   of the enemy;
 * - an enemy unit in sight since the last turn is watched: the chance to miss
 *   it is a quarter of the usual, after jamming (UAV over a field 97.5%
 *   instead of 90%; DESIGN.md 6.21). It can still be lost, and outside every
 *   sensor's range it is out of sight;
 * - a flying enemy (scout drone) gets no cover from terrain: it is rolled
 *   with the open-field chances wherever it is, and forest does not hide it
 *   from an outpost (DESIGN.md 5.27);
 * - after the enemies, every hidden mine is rolled with the chances of an
 *   infantry on its hex; a detected mine stays revealed (DESIGN.md 5.28).
 *
 * A UAV sees its loiter area only in this step: launching or re-tasking it is
 * an order carried out at the start of the enemy turn, so the new area is
 * first rolled on the next turn (no immediate scan; DESIGN.md 6.3).
 *
 * @module
 */
import type { SpotChances, TerrainId, UnitRank } from '../data/index.ts';
import { isFiring } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import { ownChance, rankOf } from './experience.ts';
import { hexDistance, type HexIndex } from './hex.ts';
import { isAirborne, isJammed, isReady } from './queries.ts';
import type { SpotCause } from './events.ts';
import { revealMine } from './mines.ts';
import { groundSees } from './sight.ts';
import type { Enemy } from './state.ts';

/** An outpost or the warehouse, with what it surely sees next to it. */
interface GroundSensor {
  readonly hex: HexIndex;
  readonly sure: 'all' | 'ground' | 'none';
  readonly rank: UnitRank;
}

/** A flying UAV: the centre of its area and the rank of its wing. */
interface UavSensor {
  readonly hex: HexIndex;
  readonly rank: UnitRank;
}

/** Something to find: where it is, its chances, and whether it flies. */
interface Hidden {
  readonly hex: HexIndex;
  readonly chances: SpotChances;
  readonly flies: boolean;
}

/**
 * Ground sensors: ready outposts in unit order (idle ones do not detect,
 * DESIGN.md 6.6), then the warehouse.
 */
function groundSensors(ctx: Ctx): GroundSensor[] {
  const out: GroundSensor[] = [];
  for (const u of ctx.s.units) {
    if (u.kind === 'outpost' && isReady(u)) {
      out.push({
        hex: u.hex,
        sure: isFiring(u) ? 'ground' : 'none',
        rank: rankOf(ctx.rules, u),
      });
    }
  }
  out.push({ hex: ctx.s.map.warehouse, sure: 'all', rank: 'veteran' });
  return out;
}

/** Flying UAVs, in unit order. */
function uavSensors(ctx: Ctx): UavSensor[] {
  const out: UavSensor[] = [];
  for (const u of ctx.s.units) {
    if (u.kind === 'recon' && u.uav.status === 'flying') {
      out.push({ hex: u.uav.center, rank: rankOf(ctx.rules, u) });
    }
  }
  return out;
}

/**
 * An enemy unit to find: the chances of its hex's terrain, or of the open
 * field for a flying one (no cover; DESIGN.md 5.27).
 */
function hiddenEnemy(ctx: Ctx, enemy: Enemy): Hidden {
  const flies = isAirborne(ctx.rules, enemy.kind);
  const { signature } = ctx.rules.enemies[enemy.kind];
  const terrain = flies ? 'field' : terrainAt(ctx, enemy.hex);
  return { hex: enemy.hex, chances: ctx.rules.terrain[terrain].spot[signature], flies };
}

/** Detection multiplier for an enemy's hex (jamming). */
function jamFactor(ctx: Ctx, hex: HexIndex): number {
  return isJammed(ctx.s, ctx.rules, ctx.grid, hex, false)
    ? ctx.rules.sensors.jammedDetectionMultiplier
    : 1;
}

/**
 * Marks an enemy as detected this turn and records the sighting. Emits
 * `enemySpotted` if it was not already detected.
 */
export function markDetected(ctx: Ctx, enemy: Enemy, cause: SpotCause): void {
  const was = enemy.detected;
  enemy.detected = true;
  enemy.lastSeenHex = enemy.hex;
  enemy.lastSeenTurn = ctx.s.turn;
  if (!was) {
    emit(ctx, {
      type: 'enemySpotted',
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      hex: enemy.hex,
      cause,
    });
  }
}

/**
 * Rolls whether something hidden is found this turn. Stops rolling at the
 * first success. `watched`: it was in sight until now.
 */
function rollSpot(
  ctx: Ctx,
  what: Hidden,
  ground: readonly GroundSensor[],
  uavs: readonly UavSensor[],
  watched = false,
): boolean {
  const { grid, rules } = ctx;
  const { sensors, units } = rules;
  const { hex, chances, flies } = what;
  for (const g of ground) {
    if (
      hexDistance(grid, g.hex, hex) <= sensors.groundSureRange &&
      (g.sure === 'all' || (g.sure === 'ground' && !flies))
    ) {
      return true;
    }
  }
  const jam = jamFactor(ctx, hex);
  const spots = (chance: number, rank: UnitRank): boolean => {
    const p = ownChance(rules, rank, chance) * jam;
    return ctx.rng.chance(watched ? 1 - (1 - p) * sensors.watchedLossMultiplier : p);
  };
  for (const g of ground) {
    const d = hexDistance(grid, g.hex, hex);
    if (d > sensors.groundRange) continue;
    if (d <= sensors.groundSureRange) {
      if (spots(chances.near, g.rank)) return true;
    } else if (flies || groundSees(rules, grid, ctx.s.map.terrain, g.hex, hex)) {
      if (spots(chances.far, g.rank)) return true;
    }
  }
  for (const u of uavs) {
    if (hexDistance(grid, u.hex, hex) > units.recon.loiterRadius) continue;
    if (spots(chances.uav, u.rank)) return true;
  }
  return false;
}

/** The terrain of a hex. */
function terrainAt(ctx: Ctx, hex: HexIndex): TerrainId {
  return ctx.s.map.terrain[hex] ?? 'field';
}

/**
 * Turn step 9: rolls detection for every enemy, in spawn order, then for
 * every hidden mine, in planting order (DESIGN.md 5.28).
 */
export function runDetection(ctx: Ctx): void {
  const ground = groundSensors(ctx);
  const uavs = uavSensors(ctx);
  for (const e of ctx.s.enemies) {
    if (rollSpot(ctx, hiddenEnemy(ctx, e), ground, uavs, e.detected)) {
      markDetected(ctx, e, 'sensor');
    } else {
      e.detected = false;
    }
  }
  for (const m of ctx.s.mines) {
    if (m.revealed) continue;
    const chances = ctx.rules.terrain[terrainAt(ctx, m.hex)].spot.quiet;
    if (rollSpot(ctx, { hex: m.hex, chances, flies: false }, ground, uavs)) {
      revealMine(ctx, m, 'sensor');
    }
  }
}
