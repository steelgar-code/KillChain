/**
 * Unit-first striking (DESIGN.md 6.2): what a selected FPV spot can strike.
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
  type HexIndex,
  type PlayerView,
  type StrikeOdds,
} from '../core/index.ts';

/** Something an FPV spot can strike now, with that spot's odds. */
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

/**
 * Every target the FPV spot `unitId` can strike now: detected enemies first
 * (in view order), then revealed mines. Empty outside a wave, for a spot that
 * already launched or has no drones, and for any other unit.
 */
export function strikeTargets(view: PlayerView, unitId: number): StrikeTarget[] {
  const out: StrikeTarget[] = [];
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

/** One FPV spot in the target panel (DESIGN.md 6.9). */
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
 * has already launched this turn (`used`). Empty outside a wave or when the
 * target is gone.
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
      out.push({ unitId: u.id, chance, stock: u.stock, distance, used: false });
    } else if (u.launches >= fpv.launchesPerTurn && distance <= fpv.range) {
      out.push({ unitId: u.id, chance: null, stock: u.stock, distance, used: true });
    }
  }
  return out;
}

/**
 * The spot to preselect (DESIGN.md 6.9): the best hit chance, then the most
 * drones, then the nearest (then the lowest id); `null` when none is left.
 */
export function bestSpot(options: readonly SpotOption[]): number | null {
  let best: SpotOption | null = null;
  for (const o of options) {
    if (o.used || o.chance === null) continue;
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
