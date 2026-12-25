/**
 * The 10-wave campaign, spawning and intel (original spec, "Waves, intel and
 * progression" incl. "(v1) Campaign").
 *
 * Gradual progression (DESIGN.md 6.8, 6.11): wave 1 is infantry only, raiders
 * join in wave 2, then at most one new enemy kind per wave (AA team, armor,
 * EW team, scout), and wave 10 attacks from 3 sectors. Sappers are in no wave
 * for now (DESIGN.md 6.12); their rules stay in the engine. AA and EW teams
 * do not keep a wave going (DESIGN.md 6.14), so from wave 5 on each of them is
 * matched by one more infantry or armor unit than before.
 *
 * @module
 */
import type {
  AttackPlan,
  EnemyKind,
  IntelRules,
  SpawnRules,
  WaveDef,
  WaveGrowth,
} from './types.ts';

/** Campaign waves; each adds one new threat or more pressure. */
export const WAVES: readonly WaveDef[] = [
  { composition: { infantry: 5 }, note: 'Basics', firstTurnSpawns: 3 },
  { composition: { infantry: 5, raider: 2 }, note: 'Raiders hunt support units' },
  { composition: { infantry: 4, raider: 1 }, note: 'Practice' },
  { composition: { infantry: 5, raider: 2 }, note: 'More raiders' },
  { composition: { infantry: 6, raider: 2, aa: 1 }, note: 'Anti-air' },
  { composition: { infantry: 6, raider: 2, aa: 1, armor: 1 }, note: 'Armor' },
  { composition: { infantry: 7, raider: 2, aa: 1, armor: 2, ew: 1 }, note: 'Jamming' },
  {
    composition: { infantry: 7, raider: 3, aa: 1, armor: 3, ew: 1, scout: 1 },
    note: 'Scout drones reveal outposts',
  },
  {
    composition: { infantry: 9, raider: 3, aa: 2, armor: 3, ew: 1, scout: 1 },
    note: 'More of everything',
  },
  {
    composition: { infantry: 10, raider: 4, aa: 2, armor: 5, ew: 2, scout: 2 },
    note: 'Three-sector assault',
    sectors: 3,
  },
];

/**
 * The 15 waves of Hard (DESIGN.md 6.29). Armor arrives one wave earlier, and
 * from wave 5 on there are at least as many AA teams and EW trucks as armor
 * units, so each armor unit gets one that follows it.
 */
export const HARD_WAVES: readonly WaveDef[] = [
  { composition: { infantry: 5 }, note: 'Basics', firstTurnSpawns: 3 },
  { composition: { infantry: 5, raider: 2 }, note: 'Raiders hunt support units' },
  { composition: { infantry: 5, raider: 2 }, note: 'Practice' },
  { composition: { infantry: 6, raider: 2 }, note: 'Last wave without armor' },
  { composition: { infantry: 6, raider: 2, armor: 1, aa: 1 }, note: 'Armor with anti-air' },
  { composition: { infantry: 6, raider: 3, armor: 1, aa: 1 }, note: 'More raiders' },
  { composition: { infantry: 7, raider: 2, armor: 2, aa: 1, ew: 1 }, note: 'Jamming' },
  {
    composition: { infantry: 7, raider: 3, armor: 2, aa: 1, ew: 1, scout: 1 },
    note: 'Scout drones reveal outposts',
  },
  {
    composition: { infantry: 8, raider: 3, armor: 3, aa: 2, ew: 1, scout: 1 },
    note: 'More of everything',
  },
  {
    composition: { infantry: 10, raider: 4, armor: 3, aa: 2, ew: 2, scout: 1 },
    note: 'Three-sector assault',
    sectors: 3,
  },
  {
    composition: { infantry: 9, raider: 4, armor: 4, aa: 2, ew: 2, scout: 1 },
    note: 'Fewer sides, more armor',
  },
  {
    composition: { infantry: 10, raider: 4, armor: 4, aa: 2, ew: 2, scout: 2 },
    note: 'More scouts',
  },
  {
    composition: { infantry: 10, raider: 4, armor: 5, aa: 3, ew: 2, scout: 2 },
    note: 'More anti-air',
  },
  {
    composition: { infantry: 11, raider: 4, armor: 5, aa: 3, ew: 3, scout: 2 },
    note: 'More jamming',
  },
  {
    composition: { infantry: 12, raider: 4, armor: 6, aa: 4, ew: 3, scout: 2 },
    note: 'The final assault',
    sectors: 3,
  },
];

/** Survival starts like the campaign; every later wave grows ({@link GROWTH}). */
export const SURVIVAL_WAVES: readonly WaveDef[] = WAVES.slice(0, 1);

/** Five waves add 5 infantry, 2 raiders, 2 armor with an AA team and an EW truck, 1 scout. */
export const GROWTH: WaveGrowth = {
  steps: [
    { infantry: 1, raider: 1 },
    { infantry: 2 },
    { armor: 1, aa: 1 },
    { infantry: 1, raider: 1, scout: 1 },
    { infantry: 1, armor: 1, ew: 1 },
  ],
  fasterEvery: 5,
  maxSpawnsPerTurn: 4,
  threeSectorsFrom: 25,
};

/** The enemy kinds that appear in at least one of the waves. */
export function kindsIn(waves: readonly Pick<WaveDef, 'composition'>[]): ReadonlySet<EnemyKind> {
  const kinds = new Set<EnemyKind>();
  for (const { composition } of waves) {
    for (const [kind, n] of Object.entries(composition) as [EnemyKind, number][]) {
      if (n > 0) kinds.add(kind);
    }
  }
  return kinds;
}

/** Base spawning numbers. */
export const SPAWNING: SpawnRules = {
  maxSpawnsPerTurn: 2,
  twoSectorChance: 0.5,
  escortsFromWave: null,
  plans: { front: 8, trail: 2 },
};

/** Every attack plan (DESIGN.md 6.30). */
export const ATTACK_PLANS: readonly AttackPlan[] = ['raid', 'assault', 'breakthrough'];

/** Base intel numbers. */
export const INTEL: IntelRules = {
  countError: 1,
  minEstimate: 2,
  falseSectorChance: 0.6,
  falsePlanChance: 0.25,
};
