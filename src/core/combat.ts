/**
 * Combat: FPV strikes, AA fire, outpost combat, damage and danger memory
 * (original spec, "FPV spot", "Hidden outpost", "Enemy units", "Danger
 * memory", "Turn resolution order" steps 1, 2 and 4, and "Formulas").
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { hexDistance, hexesWithin, type Grid, type HexIndex } from './hex.ts';
import { isJammed } from './queries.ts';
import type { Enemy, FpvSpot, GameState, Outpost } from './state.ts';

/**
 * Adds danger memory around a killed enemy: +3 on its hex, +1.5 at 1 hex,
 * +0.5 at 2 hexes (original spec, "Danger memory").
 */
export function addDanger(ctx: Ctx, hex: HexIndex): void {
  const amounts = ctx.rules.ai.dangerOnKill;
  for (const h of hexesWithin(ctx.grid, hex, amounts.length - 1)) {
    const add = amounts[hexDistance(ctx.grid, hex, h)] ?? 0;
    ctx.s.danger[h] = (ctx.s.danger[h] ?? 0) + add;
  }
}

/**
 * Deals damage to an enemy. At 0 HP it is removed, counted as a kill and
 * leaves danger memory.
 *
 * @returns true if the enemy was killed.
 */
export function damageEnemy(
  ctx: Ctx,
  enemy: Enemy,
  amount: number,
  by: 'fpv' | 'outpost',
): boolean {
  enemy.hp -= amount;
  if (enemy.hp > 0) {
    return false;
  }
  ctx.s.enemies = ctx.s.enemies.filter((e) => e.id !== enemy.id);
  ctx.s.stats.kills++;
  addDanger(ctx, enemy.hex);
  emit(ctx, {
    type: 'enemyKilled',
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    hex: enemy.hex,
    by,
  });
  return true;
}

/**
 * FPV hit chance against a target hex: 0.75, or 0.40 if an EW truck is within
 * 3 hexes (original spec, "Formulas"). With `onlyDetected` only jammers the
 * player can see count: that is the chance shown in the UI.
 */
export function strikeChance(
  state: GameState,
  rules: Rules,
  grid: Grid,
  target: HexIndex,
  onlyDetected: boolean,
): number {
  const fpv = rules.units.fpv;
  return isJammed(state, rules, grid, target, onlyDetected) ? fpv.jammedHitChance : fpv.hitChance;
}

/**
 * Resolves an FPV strike at once (turn step 1). Uses one drone and the spot's
 * launch for this turn. A dud caused by an undetected jammer is flagged
 * `possibleJamming` so the log can hint at it.
 */
export function resolveStrike(ctx: Ctx, spot: FpvSpot, enemy: Enemy): void {
  const shown = strikeChance(ctx.s, ctx.rules, ctx.grid, enemy.hex, true);
  const actual = strikeChance(ctx.s, ctx.rules, ctx.grid, enemy.hex, false);
  spot.stock--;
  spot.launches++;
  ctx.s.stats.strikes++;
  const hit = ctx.rng.chance(actual);
  const base = {
    type: 'strike',
    unitId: spot.id,
    from: spot.hex,
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    target: enemy.hex,
    chance: shown,
  } as const;
  if (!hit) {
    ctx.s.stats.duds++;
    emit(ctx, { ...base, outcome: 'dud', possibleJamming: actual < shown });
    return;
  }
  const killedNow = enemy.hp <= ctx.rules.units.fpv.damage;
  emit(ctx, { ...base, outcome: killedNow ? 'kill' : 'hit', possibleJamming: false });
  damageEnemy(ctx, enemy, ctx.rules.units.fpv.damage, 'fpv');
}

/**
 * Turn step 2, AA fire: each flying UAV is checked against every AA team
 * within range of its loiter centre (30% each); the first success downs it.
 */
export function aaFire(ctx: Ctx): void {
  for (const u of ctx.s.units) {
    if (u.kind !== 'recon' || u.uav.status !== 'flying') {
      continue;
    }
    const center = u.uav.center;
    for (const e of ctx.s.enemies) {
      const aa = ctx.rules.enemies[e.kind].antiAir;
      if (!aa || hexDistance(ctx.grid, e.hex, center) > aa.range) {
        continue;
      }
      if (ctx.rng.chance(aa.chance)) {
        u.uav = { status: 'lost', ordered: false };
        emit(ctx, { type: 'uavDown', unitId: u.id, center, enemyId: e.id });
        break;
      }
    }
  }
}

/** The first firing (not holding) outpost adjacent to a hex, in unit order. */
export function firingOutpostNear(
  state: GameState,
  grid: Grid,
  hex: HexIndex,
): Outpost | undefined {
  for (const u of state.units) {
    if (u.kind === 'outpost' && !u.holdFire && hexDistance(grid, u.hex, hex) === 1) {
      return u;
    }
  }
  return undefined;
}

/** Removes a destroyed player unit. */
function destroyOutpost(ctx: Ctx, outpost: Outpost): void {
  ctx.s.units = ctx.s.units.filter((u) => u.id !== outpost.id);
  ctx.s.stats.unitsLost++;
  emit(ctx, { type: 'outpostDestroyed', unitId: outpost.id, hex: outpost.hex });
}

/**
 * Turn step 4, outpost combat: each firing outpost with an adjacent enemy
 * reveals itself and shoots the lowest-HP neighbour (ties: spawn order) at
 * 55%, or 30% against armor. Then each enemy next to a firing outpost hits the
 * first such outpost for its damage value.
 */
export function outpostCombat(ctx: Ctx): void {
  const outposts = ctx.s.units.filter((u): u is Outpost => u.kind === 'outpost' && !u.holdFire);
  for (const o of outposts) {
    const adjacent = ctx.s.enemies.filter((e) => hexDistance(ctx.grid, e.hex, o.hex) === 1);
    if (adjacent.length === 0) {
      continue;
    }
    if (!o.revealed) {
      o.revealed = true;
      emit(ctx, { type: 'outpostRevealed', unitId: o.id, hex: o.hex, cause: 'fired' });
    }
    let target: Enemy | undefined;
    for (const e of adjacent) {
      if (!target || e.hp < target.hp) {
        target = e;
      }
    }
    if (!target) {
      continue;
    }
    const def = ctx.rules.units.outpost;
    const chance = ctx.rules.enemies[target.kind].armored ? def.armoredHitChance : def.hitChance;
    const hit = ctx.rng.chance(chance);
    const kills = hit && target.hp <= def.damage;
    emit(ctx, {
      type: 'outpostFired',
      unitId: o.id,
      hex: o.hex,
      enemyId: target.id,
      enemyKind: target.kind,
      target: target.hex,
      chance,
      outcome: kills ? 'kill' : hit ? 'hit' : 'miss',
    });
    if (hit) {
      damageEnemy(ctx, target, def.damage, 'outpost');
    }
  }
  for (const e of [...ctx.s.enemies]) {
    const o = firingOutpostNear(ctx.s, ctx.grid, e.hex);
    const damage = ctx.rules.enemies[e.kind].damage;
    if (!o || damage <= 0) {
      continue;
    }
    o.hp = Math.max(0, o.hp - damage);
    emit(ctx, {
      type: 'outpostDamaged',
      unitId: o.id,
      hex: o.hex,
      damage,
      hp: o.hp,
      enemyId: e.id,
      enemyKind: e.kind,
    });
    if (o.hp <= 0) {
      destroyOutpost(ctx, o);
    }
  }
}
