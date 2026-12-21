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
import type { HexIndex, PlayerView, StrikeOdds } from '../core/index.ts';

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
