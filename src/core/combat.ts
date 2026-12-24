/**
 * Combat: FPV strikes, AA fire, outpost combat, damage and danger memory
 * (original spec, "FPV spot", "Hidden outpost", "Enemy units", "Danger
 * memory", "Turn resolution order" steps 1, 2 and 4, and "Formulas"), and
 * FPV streak protection (spec "(v1)", DESIGN.md 5.23).
 *
 * @module
 */
import type { EnemyKind, Rules, TerrainId } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { roundOdds, withCover } from './cover.ts';
import { releaseFollowers } from './follow.ts';
import { hexDistance, hexesWithin, type Grid, type HexIndex } from './hex.ts';
import { endFlight } from './mission.ts';
import { isAirborne, isJammed } from './queries.ts';
import type { Enemy, FpvSpot, GameState, Outpost } from './state.ts';
import { leaveWreck } from './wrecks.ts';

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
  releaseFollowers(ctx, enemy.id);
  return true;
}

/**
 * FPV hit chance against a target hex, before streak protection: 0.75, or
 * 0.40 if an EW truck is within 3 hexes (original spec, "Formulas"), less the
 * cover of the hex if the target is `covered` (a ground enemy unit, not a mine
 * or a flying one; DESIGN.md 6.23). With `onlyDetected` only jammers the
 * player can see count: that is the chance shown in the UI.
 */
export function strikeChance(
  state: GameState,
  rules: Rules,
  grid: Grid,
  target: HexIndex,
  covered: boolean,
  onlyDetected: boolean,
): number {
  const jammed = isJammed(state, rules, grid, target, onlyDetected);
  return baseChance(rules, covered ? (state.map.terrain[target] ?? 'field') : null, jammed);
}

type HitRules = Pick<Rules, 'units' | 'terrain' | 'cover'>;

/** FPV hit chance on a target on `terrain` (`null`: no cover) before streak protection. */
function baseChance(rules: HitRules, terrain: TerrainId | null, jammed: boolean): number {
  const fpv = rules.units.fpv;
  const chance = jammed ? fpv.jammedHitChance : fpv.hitChance;
  return terrain === null ? chance : withCover(rules, chance, terrain);
}

/**
 * Hit chance of a strike from `spot` at a target on `terrain` (`null`: a mine
 * or a flying enemy unit, without cover), streak protection included.
 */
export function hitChanceOn(
  rules: HitRules,
  spot: Pick<FpvSpot, 'dudStreak'>,
  terrain: TerrainId | null,
  jammed: boolean,
): number {
  return withStreak(rules, spot, baseChance(rules, terrain, jammed));
}

/** Adds the spot's {@link streakBonus}, up to `streakProtection.maxChance`. */
function withStreak(rules: HitRules, spot: Pick<FpvSpot, 'dudStreak'>, base: number): number {
  const bonus = streakBonus(rules, spot);
  if (bonus <= 0) {
    return base;
  }
  const cap = rules.units.fpv.streakProtection.maxChance;
  return Math.max(base, roundOdds(Math.min(cap, base + bonus)));
}

/**
 * Streak protection bonus the spot's next strike gets (original spec, "(v1)
 * streak protection"; DESIGN.md 5.23): `bonus` (+0.15) once the spot has
 * `duds` (2) duds in a row, else 0. The bonus lasts until a strike hits.
 */
export function streakBonus(rules: Pick<Rules, 'units'>, spot: Pick<FpvSpot, 'dudStreak'>): number {
  const p = rules.units.fpv.streakProtection;
  return spot.dudStreak >= p.duds ? p.bonus : 0;
}

/**
 * Hit chance of a strike from `spot` at `target`: {@link strikeChance} plus
 * the spot's {@link streakBonus}, capped at `streakProtection.maxChance`
 * (the cap never lowers a chance that is already above it). With
 * `onlyDetected` this is the chance the player is shown.
 */
export function fpvHitChance(
  state: GameState,
  rules: Rules,
  grid: Grid,
  spot: Pick<FpvSpot, 'dudStreak'>,
  target: HexIndex,
  covered: boolean,
  onlyDetected: boolean,
): number {
  return withStreak(rules, spot, strikeChance(state, rules, grid, target, covered, onlyDetected));
}

/** Outcome of one FPV drone launched at a hex. */
export interface DroneShot {
  readonly hit: boolean;
  /** The chance the player was shown (counts only detected jammers). */
  readonly shown: number;
  /** The real chance (counts every jammer). */
  readonly actual: number;
  /** Streak protection bonus included in both chances. */
  readonly streakBonus: number;
}

/** Uses one drone and the spot's launch for this turn. */
export function launchDrone(spot: FpvSpot): void {
  spot.stock--;
  spot.launches++;
}

/**
 * The hit roll of a launched drone at `target` (enemy or mine): rolls the real
 * chance once and updates the spot's dud streak (a hit resets it, a dud extends
 * it; DESIGN.md 5.23).
 */
export function rollHit(ctx: Ctx, spot: FpvSpot, target: HexIndex, covered: boolean): DroneShot {
  const { s, rules, grid } = ctx;
  const shown = fpvHitChance(s, rules, grid, spot, target, covered, true);
  const actual = fpvHitChance(s, rules, grid, spot, target, covered, false);
  const bonus = streakBonus(rules, spot);
  s.stats.strikes++;
  const hit = ctx.rng.chance(actual);
  if (hit) {
    spot.dudStreak = 0;
  } else {
    spot.dudStreak++;
    s.stats.duds++;
  }
  return { hit, shown, actual, streakBonus: bonus };
}

/** Resolves an FPV strike at once (turn step 1): launches a drone and strikes with it. */
export function resolveStrike(ctx: Ctx, spot: FpvSpot, enemy: Enemy): void {
  launchDrone(spot);
  strikeWith(ctx, spot, enemy, spot.hex);
}

/**
 * A launched drone strikes an enemy unit, coming from `from`: its spot, or the
 * hex it has searched (DESIGN.md 6.24). A dud caused by an undetected jammer is
 * flagged `possibleJamming` so the log can hint at it. Streak protection
 * applies (DESIGN.md 5.23); the event reports the bonus included in `chance`.
 */
export function strikeWith(ctx: Ctx, spot: FpvSpot, enemy: Enemy, from: HexIndex): void {
  const shot = rollHit(ctx, spot, enemy.hex, !isAirborne(ctx.rules, enemy.kind));
  const base = {
    type: 'strike',
    unitId: spot.id,
    from,
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    target: enemy.hex,
    chance: shot.shown,
    streakBonus: shot.streakBonus,
  } as const;
  if (!shot.hit) {
    emit(ctx, { ...base, outcome: 'dud', possibleJamming: shot.actual < shot.shown });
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
        endFlight(u);
        emit(ctx, { type: 'uavDown', unitId: u.id, center, enemyId: e.id });
        break;
      }
    }
  }
}

/**
 * True if an outpost fires (and so pins and is shot at): ready and not
 * holding fire. An outpost that is packing, travelling or digging in is idle
 * (DESIGN.md 6.6, 5.35).
 */
export function isFiring(outpost: Readonly<Pick<Outpost, 'holdFire' | 'deploy'>>): boolean {
  return !outpost.holdFire && outpost.deploy === 'ready';
}

/** The first firing outpost (see {@link isFiring}) adjacent to a hex, in unit order. */
export function firingOutpostNear(
  state: GameState,
  grid: Grid,
  hex: HexIndex,
): Outpost | undefined {
  for (const u of state.units) {
    if (u.kind === 'outpost' && isFiring(u) && hexDistance(grid, u.hex, hex) === 1) {
      return u;
    }
  }
  return undefined;
}

/** Removes a destroyed player unit. */
function destroyOutpost(ctx: Ctx, outpost: Outpost): void {
  ctx.s.units = ctx.s.units.filter((u) => u.id !== outpost.id);
  ctx.s.stats.unitsLost++;
  leaveWreck(ctx, 'outpost', outpost.hex);
  emit(ctx, { type: 'outpostDestroyed', unitId: outpost.id, hex: outpost.hex });
}

/** An outpost shows itself by firing (no-op when the enemy already knows it). */
function revealByFiring(ctx: Ctx, o: Outpost): void {
  if (o.revealed) return;
  o.revealed = true;
  emit(ctx, {
    type: 'outpostRevealed',
    unitId: o.id,
    hex: o.hex,
    cause: 'fired',
    enemyId: null,
  });
}

/** One shot of an outpost at an enemy next to it. */
function outpostShot(ctx: Ctx, o: Outpost, target: Enemy, surprise: boolean): void {
  const def = ctx.rules.units.outpost;
  const terrain = ctx.s.map.terrain[target.hex] ?? 'field';
  const chance = outpostHitChance(ctx.rules, target.kind, terrain, surprise);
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
    surprise,
    outcome: kills ? 'kill' : hit ? 'hit' : 'miss',
  });
  if (hit) {
    damageEnemy(ctx, target, def.damage, 'outpost');
  }
}

/**
 * Hit chance of an outpost's shot at a ground enemy unit on `terrain`; a
 * surprise attack adds its bonus, then the target's cover counts.
 */
export function outpostHitChance(
  rules: Pick<Rules, 'units' | 'enemies' | 'terrain' | 'cover'>,
  target: EnemyKind,
  terrain: TerrainId,
  surprise: boolean,
): number {
  const def = rules.units.outpost;
  const base = rules.enemies[target].armored ? def.armoredHitChance : def.hitChance;
  return withCover(rules, surprise ? Math.min(1, base + def.surpriseBonus) : base, terrain);
}

/**
 * Surprise attack of a hidden outpost, in the player's turn (DESIGN.md 6.10):
 * one shot with a bonus. It reveals the outpost and turns Hold fire off, so
 * from now on it pins and draws fire; it does not shoot again this turn. The
 * caller has validated it.
 */
export function surpriseAttack(ctx: Ctx, o: Outpost, target: Enemy): void {
  revealByFiring(ctx, o);
  if (o.holdFire) {
    o.holdFire = false;
    emit(ctx, { type: 'holdFireToggled', unitId: o.id, holdFire: false });
  }
  o.attacked = true;
  outpostShot(ctx, o, target, true);
}

/**
 * Turn step 4, outpost combat: each firing outpost (ready, not holding
 * fire) with an adjacent ground enemy reveals itself and shoots the lowest-HP
 * neighbour (ties: spawn order) at 55%, or 30% against armor. Then each
 * ground enemy next to a firing outpost attacks the first such outpost for its
 * damage value. Cover lowers both rolls (DESIGN.md 6.23). Outposts do not engage flying enemies (scout drones;
 * DESIGN.md 5.27), and idle outposts neither fire nor draw fire
 * (DESIGN.md 5.35).
 */
export function outpostCombat(ctx: Ctx): void {
  const outposts = ctx.s.units.filter((u): u is Outpost => u.kind === 'outpost' && isFiring(u));
  for (const o of outposts) {
    const adjacent = ctx.s.enemies.filter(
      (e) => !isAirborne(ctx.rules, e.kind) && hexDistance(ctx.grid, e.hex, o.hex) === 1,
    );
    if (adjacent.length === 0 || o.attacked) {
      continue;
    }
    revealByFiring(ctx, o);
    let target: Enemy | undefined;
    for (const e of adjacent) {
      if (!target || e.hp < target.hp) {
        target = e;
      }
    }
    if (target) {
      outpostShot(ctx, o, target, false);
    }
  }
  for (const o of outposts) {
    o.attacked = false; // a surprise attack skips one turn's shot
  }
  for (const e of ctx.s.enemies.filter((x) => !isAirborne(ctx.rules, x.kind))) {
    const o = firingOutpostNear(ctx.s, ctx.grid, e.hex);
    const def = ctx.rules.enemies[e.kind];
    const { damage } = def;
    if (!o || damage <= 0) {
      continue;
    }
    // The outpost has the cover of its own hex.
    const hitChance = withCover(ctx.rules, def.hitChance, ctx.s.map.terrain[o.hex] ?? 'field');
    if (!ctx.rng.chance(hitChance)) {
      emit(ctx, {
        type: 'outpostMissed',
        unitId: o.id,
        hex: o.hex,
        chance: hitChance,
        enemyId: e.id,
        enemyKind: e.kind,
      });
      continue;
    }
    o.hp = Math.max(0, o.hp - damage);
    emit(ctx, {
      type: 'outpostDamaged',
      unitId: o.id,
      hex: o.hex,
      damage,
      chance: hitChance,
      hp: o.hp,
      enemyId: e.id,
      enemyKind: e.kind,
    });
    if (o.hp <= 0) {
      destroyOutpost(ctx, o);
    }
  }
}
