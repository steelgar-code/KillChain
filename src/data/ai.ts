/**
 * Enemy movement and danger memory numbers (original spec, "Enemy units",
 * movement rules, and "Enemy AI and pathfinding").
 *
 * @module
 */
import type { AiRules } from './types.ts';

/** Base AI numbers. */
export const AI: AiRules = {
  dangerOnKill: [3, 1.5, 0.5],
  dangerDecay: 0.85,
  revealedOutpostAvoid: 3,
  revealedOutpostAvoidRange: 1,
  bankExtra: 1,
  maxStepsPerTurn: 4,
  maxEnemiesPerHex: 2,
  maxArmorPerHex: 1,
  laneSpreadCost: 0.5,
  // 13 hexes is as far as the edge of the standard map: nothing marches there.
  march: { mapDepth: 13, movePoints: 6, fromWarehouse: 10, fromUnits: 3 },
};
