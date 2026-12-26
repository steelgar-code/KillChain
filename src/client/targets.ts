/**
 * Unit-first striking (DESIGN.md 6.2): what a selected FPV spot can strike,
 * and what a hidden outpost can attack by surprise (DESIGN.md 6.10).
 *
 * Pure helpers over the {@link PlayerView}: the view already lists, for every
 * detected enemy and revealed mine, the FPV spots that can strike it now
 * (`strikers`) and each one's shown hit chance (`strikerChances`), computed
 * by the engine with the same conditions as `checkAction`. The controller
 * (map taps), the selection card (target buttons) and the renderer (target
 * highlights) all read their targets from here, so they always agree.
 *
 * @module
 */
import {
  getGrid,
  hexDistance,
  hitChanceOn,
  outpostHitChance,
  type EnemyView,
  type HexIndex,
  type PlayerView,
  type StrikeOdds,
  type UnitRank,
  type UnitView,
} from '../core/index.ts';

/** Something an FPV spot can strike (or a hidden outpost attack) now, with its odds. */
export type StrikeTarget =
  | {
      readonly kind: 'enemy';
      readonly id: number;
      readonly hex: HexIndex;
      /** Shown hit chance from this spot (streak bonus included). */
      readonly chance: number;
      readonly jammed: boolean;
    }
  | {
      readonly kind: 'mine';
      readonly hex: HexIndex;
      readonly chance: number;
      readonly jammed: boolean;
    };

/** This spot's chance on a target, or `null` if it cannot strike it now. */
function chanceFrom(odds: StrikeOdds, unitId: number): number | null {
  const i = odds.strikers.indexOf(unitId);
  return i < 0 ? null : (odds.strikerChances[i] ?? odds.strikeChance);
}

/** Hit chance of a hidden outpost's surprise attack on an enemy, or `null` if it cannot attack. */
function surpriseChance(view: PlayerView, unit: UnitView, enemy: EnemyView): number | null {
  if (view.phase !== 'wave' || unit.kind !== 'outpost') return null;
  if (unit.revealed || unit.deploy !== 'ready') return null;
  if (view.rules.enemies[enemy.kind].movement === 'air') return null;
  const grid = getGrid(view.width, view.height);
  if (hexDistance(grid, unit.hex, enemy.hex) !== 1) return null;
  const terrain = view.terrain[enemy.hex] ?? 'field';
  return outpostHitChance(view.rules, enemy.kind, terrain, true, unit.rank);
}

/**
 * What the rank of a unit changes in its shown chance on a target, against a
 * Veteran (DESIGN.md 6.32): below 0 for a Newbie, 0 for a Veteran.
 */
export function rankPoints(view: PlayerView, unitId: number, ref: TargetRef): number {
  const { rules } = view;
  const unit = view.units.find((u) => u.id === unitId);
  const odds = targetOdds(view, ref);
  if (unit === undefined || odds === null) return 0;
  if (unit.kind === 'fpv') {
    const veteran = { ...unit, xp: rules.experience.thresholds.fpv.veteran };
    const by = (spot: typeof unit): number => hitChanceOn(rules, spot, odds.cover, odds.jammed);
    return by(unit) - by(veteran);
  }
  const enemy = ref.kind === 'enemy' ? view.enemies.find((e) => e.id === ref.id) : undefined;
  if (unit.kind !== 'outpost' || enemy === undefined) return 0;
  const terrain = view.terrain[enemy.hex] ?? 'field';
  const by = (rank: UnitRank): number => outpostHitChance(rules, enemy.kind, terrain, true, rank);
  return by(unit.rank) - by('veteran');
}

/**
 * Every target the FPV spot `unitId` can strike now: detected enemies first
 * (in view order), then revealed mines. Empty outside a wave, for a spot that
 * already launched or has no drones, and for any other unit but a hidden
 * outpost: that one can attack the enemies next to it (same conditions as the
 * engine's `attack` action).
 */
export function strikeTargets(view: PlayerView, unitId: number): StrikeTarget[] {
  const out: StrikeTarget[] = [];
  const unit = view.units.find((u) => u.id === unitId);
  if (unit?.kind === 'outpost') {
    for (const e of view.enemies) {
      const chance = surpriseChance(view, unit, e);
      if (chance !== null) out.push({ kind: 'enemy', id: e.id, hex: e.hex, chance, jammed: false });
    }
    return out;
  }
  for (const e of view.enemies) {
    const chance = chanceFrom(e, unitId);
    if (chance !== null) {
      out.push({ kind: 'enemy', id: e.id, hex: e.hex, chance, jammed: e.jammed });
    }
  }
  for (const m of view.mines) {
    const chance = chanceFrom(m, unitId);
    if (chance !== null) out.push({ kind: 'mine', hex: m.hex, chance, jammed: m.jammed });
  }
  return out;
}

/** The first target on `hex` the spot can strike (enemies before a mine), or `undefined`. */
export function strikeTargetAt(
  view: PlayerView,
  unitId: number,
  hex: HexIndex,
): StrikeTarget | undefined {
  return strikeTargets(view, unitId).find((t) => t.hex === hex);
}

/** A strike target by identity: an enemy unit or the revealed mine on a hex. */
export type TargetRef =
  | { readonly kind: 'enemy'; readonly id: number }
  | { readonly kind: 'mine'; readonly hex: HexIndex };

/** One FPV spot, or one hidden outpost, in the target panel (DESIGN.md 6.9, 6.10). */
export interface SpotOption {
  readonly unitId: number;
  /** Shown hit chance from this spot, or `null` when it is used. */
  readonly chance: number | null;
  /** Drones left. */
  readonly stock: number;
  /** Hexes from the spot to the target. */
  readonly distance: number;
  /** In reach but already launched this turn (it struck): shown, not choosable. */
  readonly used: boolean;
  /** A hidden outpost's surprise attack instead of a strike. */
  readonly surprise: boolean;
}

/** The odds and hex of a target, or `null` when it is gone or not in sight. */
export function targetOdds(
  view: PlayerView,
  ref: TargetRef,
): (StrikeOdds & { readonly hex: HexIndex }) | null {
  if (ref.kind === 'enemy') return view.enemies.find((e) => e.id === ref.id) ?? null;
  return view.mines.find((m) => m.hex === ref.hex) ?? null;
}

/**
 * The FPV spots of the target panel, in unit order: every spot that can
 * strike the target now (with its odds), and every ready spot in reach that
 * has already launched this turn (`used`); then every hidden outpost next to
 * an enemy unit (`surprise`). Empty outside a wave or when the target is gone.
 */
export function spotOptions(view: PlayerView, ref: TargetRef): SpotOption[] {
  const odds = targetOdds(view, ref);
  if (view.phase !== 'wave' || odds === null) return [];
  const grid = getGrid(view.width, view.height);
  const fpv = view.rules.units.fpv;
  const out: SpotOption[] = [];
  for (const u of view.units) {
    if (u.kind !== 'fpv' || u.deploy !== 'ready') continue;
    const distance = hexDistance(grid, u.hex, odds.hex);
    const chance = chanceFrom(odds, u.id);
    if (chance !== null) {
      out.push({ unitId: u.id, chance, stock: u.stock, distance, used: false, surprise: false });
    } else if (u.launches >= fpv.launchesPerTurn && distance <= fpv.range) {
      out.push({
        unitId: u.id,
        chance: null,
        stock: u.stock,
        distance,
        used: true,
        surprise: false,
      });
    }
  }
  const enemy = ref.kind === 'enemy' ? view.enemies.find((e) => e.id === ref.id) : undefined;
  for (const u of enemy ? view.units : []) {
    const chance = enemy ? surpriseChance(view, u, enemy) : null;
    if (chance !== null) {
      out.push({ unitId: u.id, chance, stock: 0, distance: 1, used: false, surprise: true });
    }
  }
  return out;
}

/**
 * The spot to preselect (DESIGN.md 6.9): the best hit chance, then the most
 * drones, then the nearest (then the lowest id); `null` when none is left.
 * Never an outpost: a surprise attack gives its position away, so the player
 * picks it on purpose.
 */
export function bestSpot(options: readonly SpotOption[]): number | null {
  let best: SpotOption | null = null;
  for (const o of options) {
    if (o.used || o.surprise || o.chance === null) continue;
    if (
      best === null ||
      o.chance > (best.chance ?? 0) ||
      (o.chance === best.chance &&
        (o.stock > best.stock || (o.stock === best.stock && o.distance < best.distance)))
    ) {
      best = o;
    }
  }
  return best?.unitId ?? null;
}
