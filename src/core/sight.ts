/**
 * What outposts and the warehouse can see from the ground (DESIGN.md 6.23):
 * every hex next to them, and hexes 2 away unless forest is in the way.
 *
 * @module
 */
import type { Rules, TerrainId } from '../data/index.ts';
import { hexDistance, hexesWithin, neighbours, type Grid, type HexIndex } from './hex.ts';

/**
 * True if a ground sensor on `from` has a view of `to`: within
 * `sensors.groundRange`, and beyond the next hex only if at least one hex
 * between them does not block sight (forest does). The terrain of `to` itself
 * does not matter here; it lowers the chance instead.
 */
export function groundSees(
  rules: Pick<Rules, 'terrain' | 'sensors'>,
  grid: Grid,
  terrain: readonly TerrainId[],
  from: HexIndex,
  to: HexIndex,
): boolean {
  const d = hexDistance(grid, from, to);
  if (d > rules.sensors.groundRange) return false;
  if (d <= 1) return true;
  return neighbours(grid, from).some(
    (n) => hexDistance(grid, n, to) < d && !rules.terrain[terrain[n] ?? 'river'].blocksSight,
  );
}

/** Every hex a ground sensor on `from` has a view of, its own hex included. */
export function groundSight(
  rules: Pick<Rules, 'terrain' | 'sensors'>,
  grid: Grid,
  terrain: readonly TerrainId[],
  from: HexIndex,
): HexIndex[] {
  return hexesWithin(grid, from, rules.sensors.groundRange).filter((h) =>
    groundSees(rules, grid, terrain, from, h),
  );
}
