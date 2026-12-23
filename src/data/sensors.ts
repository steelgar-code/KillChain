/**
 * Detection numbers (original spec, "Detection and fog of war"). Per-terrain
 * spot chances live in the terrain table.
 *
 * @module
 */
import type { CoverRules, SensorRules } from './types.ts';

/** Base sensor numbers. */
export const SENSORS: SensorRules = {
  groundSureRange: 1,
  groundRange: 2,
  jammedDetectionMultiplier: 0.6,
  watchedLossMultiplier: 0.25,
  lastSeenTurns: 2,
};

/** Cover rounds down for low chances, so that no roll becomes hopeless (DESIGN.md 6.23). */
export const COVER: CoverRules = { lowChance: 0.4, lowFactor: 0.5 };
