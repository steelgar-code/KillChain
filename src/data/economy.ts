/**
 * Supply pool and economy (original spec, "Supply and economy"; DESIGN.md
 * section 2 keeps the pool, start, cap and wave bonus; DESIGN.md 6.1 replaces
 * the village income with a fixed income per wave turn).
 *
 * @module
 */
import type { EconomyRules } from './types.ts';

/** Base economy numbers. */
export const ECONOMY: EconomyRules = {
  startSupply: 30,
  supplyCap: 30,
  incomePerTurn: 5,
  waveBonus: 5,
  removeRefundRatio: 0.5,
  warehouseHits: 3,
};
