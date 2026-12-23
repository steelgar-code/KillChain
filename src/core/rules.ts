/**
 * Effective rules of a game.
 *
 * All rules code reads numbers through {@link rulesFor} instead of importing
 * the data modules. M1 has no modifiers, so it returns the base rules; v1
 * upgrades (e.g. "Thermal cameras") and difficulty settings will derive a
 * modified copy here from `state.options` and the upgrades held in the state,
 * without touching any rules code.
 *
 * @module
 */
import { BASE_RULES } from '../data/index.ts';
import type { MovementClass, Rules, TerrainId } from '../data/index.ts';
import type { GameState } from './state.ts';

/** The rules in effect for a game. Never mutate the result. */
export function rulesFor(_state: Pick<GameState, 'options'>): Rules {
  // Extension point: derive effective rules from state.options (difficulty)
  // and state upgrades (v1). Cache by input identity if that becomes costly.
  return BASE_RULES;
}

/** Move cost of a terrain for a movement class; `Infinity` when impassable. */
export function moveCost(
  rules: Pick<Rules, 'terrain'>,
  movement: MovementClass,
  terrain: TerrainId,
): number {
  return rules.terrain[terrain].moveCost[movement] ?? Infinity;
}
