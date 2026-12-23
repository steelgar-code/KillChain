/**
 * Cover (DESIGN.md 6.23): the terrain where the target stands lowers every
 * hit roll against it, the same for game units and enemy units. Flying enemy
 * units and mines have none.
 *
 * @module
 */
import type { Rules, TerrainId } from '../data/index.ts';

/** Rounds odds to 6 decimals so sums like 0.55 + 0.15 stay readable (0.7). */
export function roundOdds(p: number): number {
  return Math.round(p * 1e6) / 1e6;
}

/**
 * A hit chance after the cover of `terrain`: forest takes 10 points, villages
 * and ruins 20; half of that from a chance of 40% or less, so that no roll
 * becomes hopeless.
 */
export function withCover(
  rules: Pick<Rules, 'terrain' | 'cover'>,
  chance: number,
  terrain: TerrainId,
): number {
  const { cover } = rules.terrain[terrain];
  const { lowChance, lowFactor } = rules.cover;
  return roundOdds(Math.max(0, chance - (chance <= lowChance ? cover * lowFactor : cover)));
}
