/**
 * The prototype's five waves, spawning and intel (original spec, "Waves,
 * intel and progression").
 *
 * @module
 */
import type { IntelRules, SpawnRules, WaveDef } from './types.ts';

/** Prototype waves; each adds one new threat. */
export const WAVES: readonly WaveDef[] = [
  { composition: { infantry: 5 }, note: 'Basics' },
  { composition: { infantry: 4, raider: 2 }, note: 'Raiders hunt support units' },
  { composition: { infantry: 4, raider: 2, armor: 1, aa: 1 }, note: 'Armor, anti-air' },
  { composition: { infantry: 5, raider: 2, armor: 1, aa: 1, ew: 1 }, note: 'Jamming' },
  { composition: { infantry: 6, raider: 3, armor: 2, aa: 2, ew: 1 }, note: 'Everything at once' },
];

/** Base spawning numbers. */
export const SPAWNING: SpawnRules = {
  maxSpawnsPerTurn: 2,
  twoSectorChance: 0.5,
};

/** Base intel numbers. */
export const INTEL: IntelRules = {
  countError: 1,
  minEstimate: 2,
  falseSectorChance: 0.6,
};
