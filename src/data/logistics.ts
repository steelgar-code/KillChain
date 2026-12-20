/**
 * Truck fleet numbers (DESIGN.md section 2, all marked tunable).
 *
 * @module
 */
import type { LogisticsRules } from './types.ts';

/** Base logistics numbers. */
export const LOGISTICS: LogisticsRules = {
  startTrucks: 1,
  truckCost: 6,
  maxFleet: 4,
  truckCapacity: 2,
  crateCost: 2,
  dronesPerCrate: 1,
  truckMovePoints: 3,
  enemyAdjacentPenalty: 3,
  lastSeenPenalty: 1.5,
};
