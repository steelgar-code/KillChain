/**
 * The 10-wave campaign, spawning and intel (original spec, "Waves, intel and
 * progression" incl. "(v1) Campaign").
 *
 * Waves 1-5 are the prototype's. Waves 6-10 add about 2 enemies each (14 ->
 * 24): scout drones from wave 6, sappers from wave 7, and wave 10 attacks
 * from 3 sectors (DESIGN.md 5.31, Slice 1).
 *
 * @module
 */
import type { IntelRules, SpawnRules, WaveDef } from './types.ts';

/** Campaign waves; each adds one new threat or more pressure. */
export const WAVES: readonly WaveDef[] = [
  { composition: { infantry: 5 }, note: 'Basics' },
  { composition: { infantry: 4, raider: 2 }, note: 'Raiders hunt support units' },
  { composition: { infantry: 4, raider: 2, armor: 1, aa: 1 }, note: 'Armor, anti-air' },
  { composition: { infantry: 5, raider: 2, armor: 1, aa: 1, ew: 1 }, note: 'Jamming' },
  { composition: { infantry: 6, raider: 3, armor: 2, aa: 2, ew: 1 }, note: 'Everything at once' },
  {
    composition: { infantry: 6, raider: 3, armor: 2, aa: 2, ew: 1, scout: 2 },
    note: 'Scout drones reveal outposts',
  },
  {
    composition: { infantry: 7, raider: 3, armor: 2, aa: 2, ew: 1, scout: 1, sapper: 2 },
    note: 'Sappers mine truck routes',
  },
  {
    composition: { infantry: 7, raider: 4, armor: 2, aa: 2, ew: 1, scout: 2, sapper: 2 },
    note: 'More raiders',
  },
  {
    composition: { infantry: 8, raider: 4, armor: 3, aa: 2, ew: 2, scout: 1, sapper: 2 },
    note: 'Heavy armor, double jamming',
  },
  {
    composition: { infantry: 8, raider: 4, armor: 3, aa: 3, ew: 2, scout: 2, sapper: 2 },
    note: 'Three-sector assault',
    sectors: 3,
  },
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
