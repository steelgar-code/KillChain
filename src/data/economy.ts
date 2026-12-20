/**
 * Supply pool and economy (original spec, "Supply and economy"; DESIGN.md
 * section 2 keeps the pool, start, cap, income and wave bonus).
 *
 * @module
 */
import type { EconomyRules } from './types.ts';

/** Base economy numbers. */
export const ECONOMY: EconomyRules = {
  startSupply: 30,
  supplyCap: 30,
  baseIncome: 1,
  raidTurns: 3,
  waveBonus: 5,
  removeRefundRatio: 0.5,
  warehouseHits: 3,
};
