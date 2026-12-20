/**
 * Detection and fog of war (original spec, "Detection and fog of war" and
 * "Formulas").
 *
 * Detection is rolled fresh every turn after enemies move (turn step 9):
 * - an outpost or the warehouse always spots enemies within 1 hex;
 * - at 2 hexes it rolls the terrain's ground chance (60%, forest 30%);
 * - a flying UAV rolls the terrain's UAV chance for enemies within its loiter
 *   radius (field 90%, forest 40%, ruins 60%, village 75%, ford 90%);
 * - every rolled chance is multiplied by 0.6 if an EW truck is within 3 hexes
 *   of the enemy (the sure 1-hex spot is not affected);
 * - a flying enemy (scout drone) gets no cover from terrain: it is rolled
 *   with the open-field chances wherever it is (DESIGN.md 5.27).
 *
 * @module
 */
import type { TerrainDef } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { hexDistance, type HexIndex } from './hex.ts';
import { isAirborne, isJammed } from './queries.ts';
import type { SpotCause } from './events.ts';
import type { Enemy } from './state.ts';

/** Ground sensors (outposts in unit order, then the warehouse). */
function groundSensors(ctx: Ctx): HexIndex[] {
  const out: HexIndex[] = [];
  for (const u of ctx.s.units) {
    if (u.kind === 'outpost') {
      out.push(u.hex);
    }
  }
  out.push(ctx.s.map.warehouse);
  return out;
}

/** Loiter centres of flying UAVs, in unit order. */
function uavCenters(ctx: Ctx): HexIndex[] {
  const out: HexIndex[] = [];
  for (const u of ctx.s.units) {
    if (u.kind === 'recon' && u.uav.status === 'flying') {
      out.push(u.uav.center);
    }
  }
  return out;
}

/**
 * The terrain whose spot chances apply to an enemy: its hex's terrain, or
 * open field for a flying enemy (no cover; DESIGN.md 5.27).
 */
function coverOf(ctx: Ctx, enemy: Enemy): TerrainDef {
  const { terrain } = ctx.rules;
  return isAirborne(ctx.rules, enemy.kind)
    ? terrain.field
    : terrain[ctx.s.map.terrain[enemy.hex] ?? 'field'];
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

/** Rolls whether one enemy is detected this turn. Stops rolling at the first success. */
function rollDetection(ctx: Ctx, enemy: Enemy, ground: HexIndex[], uavs: HexIndex[]): boolean {
  const { sensors, units } = ctx.rules;
  const t = coverOf(ctx, enemy);
  for (const g of ground) {
    if (hexDistance(ctx.grid, g, enemy.hex) <= sensors.groundSureRange) {
      return true;
    }
  }
  const jam = jamFactor(ctx, enemy.hex);
  for (const g of ground) {
    const d = hexDistance(ctx.grid, g, enemy.hex);
    if (d > sensors.groundSureRange && d <= sensors.groundRange) {
      if (ctx.rng.chance(t.groundSpotChance * jam)) {
        return true;
      }
    }
  }
  for (const c of uavs) {
    if (hexDistance(ctx.grid, c, enemy.hex) <= units.recon.loiterRadius) {
      if (ctx.rng.chance(t.uavSpotChance * jam)) {
        return true;
      }
    }
  }
  return false;
}

/** Turn step 9: rolls detection for every enemy, in spawn order. */
export function runDetection(ctx: Ctx): void {
  const ground = groundSensors(ctx);
  const uavs = uavCenters(ctx);
  for (const e of ctx.s.enemies) {
    if (rollDetection(ctx, e, ground, uavs)) {
      markDetected(ctx, e, 'sensor');
    } else {
      e.detected = false;
    }
  }
}

/**
 * Immediate scan of a UAV launched or re-tasked during a wave (original spec,
 * "Recon wing"): rolls only for enemies within the loiter radius that are not
 * already detected this turn, so it can never un-detect anything.
 */
export function uavScan(ctx: Ctx, center: HexIndex): void {
  const { units } = ctx.rules;
  for (const e of ctx.s.enemies) {
    if (e.detected || hexDistance(ctx.grid, center, e.hex) > units.recon.loiterRadius) {
      continue;
    }
    const t = coverOf(ctx, e);
    if (ctx.rng.chance(t.uavSpotChance * jamFactor(ctx, e.hex))) {
      markDetected(ctx, e, 'uavScan');
    }
  }
}
