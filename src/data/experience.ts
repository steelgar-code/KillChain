/**
 * Unit experience (DESIGN.md 6.32). The chances in the other tables are those
 * of a Veteran unit; the other ranks multiply them. The first rank comes fast
 * and changes much, the later ones come slowly and change little.
 *
 * @module
 */
import type { ExperienceRules, UnitRank } from './types.ts';

/** Every rank, from the first to the last. */
export const UNIT_RANKS: readonly UnitRank[] = ['newbie', 'trained', 'veteran', 'elite'];

/** Ranks, what they change, and how units gain experience. */
export const EXPERIENCE: ExperienceRules = {
  ranks: {
    newbie: { own: 0.7, against: 1.3, accident: 0.15 },
    trained: { own: 0.94, against: 1.05, accident: 0.03 },
    veteran: { own: 1, against: 1, accident: 0 },
    elite: { own: 1.04, against: 0.95, accident: 0 },
  },
  maxChance: 0.95,
  thresholds: {
    fpv: { newbie: 0, trained: 8, veteran: 30, elite: 75 },
    recon: { newbie: 0, trained: 8, veteran: 30, elite: 75 },
    outpost: { newbie: 0, trained: 8, veteran: 70, elite: 180 },
  },
  startRank: { beforeWave1: 'trained', later: 'newbie' },
  gain: { launchTurn: 1, quietTurn: 0.5, airTurn: 1, watchTurn: 1, fight: 10 },
};
