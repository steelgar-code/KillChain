/**
 * Attack plans (DESIGN.md 6.30): when the fast fighting units (raiders) of a
 * wave come, so that waves do not always arrive in the same order.
 *
 * A raider overtakes the others on the last stretch to the front. Each plan
 * uses or evens out that lead:
 * - `raid`: the raiders appear first and come well ahead;
 * - `assault`: each raider starts later by its lead, so all come together;
 * - `breakthrough`: the raiders come behind most of the others.
 *
 * @module
 */
import type { AttackPlan, EnemyKind, Rules, SectorId } from '../data/index.ts';
import { getGrid, hexDistance } from './hex.ts';
import type { GameMap, QueuedEnemy } from './state.ts';

/** A fighting unit that overtakes the others: more than 1 move point. */
export function isFast(rules: Rules, kind: EnemyKind): boolean {
  const def = rules.enemies[kind];
  return !def.support && def.movePoints > 1;
}

/** True if the order of a wave of these kinds can vary: it has fast and slow fighting units. */
export function canPlan(rules: Rules, kinds: readonly EnemyKind[]): boolean {
  const fighting = kinds.filter((k) => !rules.enemies[k].support);
  return fighting.some((k) => isFast(rules, k)) && fighting.some((k) => !isFast(rules, k));
}

/**
 * Hexes from the warehouse where the march ends (`ai.march.fromWarehouse`),
 * or `Infinity` on a map too small for it (DESIGN.md 6.30).
 */
export function marchEnd(rules: Rules, map: GameMap): number {
  const { mapDepth, fromWarehouse } = rules.ai.march;
  const grid = getGrid(map.width, map.height);
  const deep = Object.values(map.sectors).some((hexes) =>
    hexes.some((h) => hexDistance(grid, h, map.warehouse) > mapDepth),
  );
  return deep ? fromWarehouse : Infinity;
}

/**
 * Turns a fast unit from `sector` gains on a unit with 1 move point before
 * the front (`spawning.plans.front` hexes from the warehouse). On the march
 * all keep the same pace, so only the stretch after it counts.
 */
export function leadTurns(rules: Rules, map: GameMap, sector: SectorId, kind: EnemyKind): number {
  const hexes = map.sectors[sector];
  if (hexes.length === 0) return 0;
  const grid = getGrid(map.width, map.height);
  const away = hexes.reduce((n, h) => n + hexDistance(grid, h, map.warehouse), 0) / hexes.length;
  const stretch = Math.min(away, marchEnd(rules, map)) - rules.spawning.plans.front;
  return Math.max(0, Math.round(stretch * (1 - 1 / rules.enemies[kind].movePoints)));
}

/**
 * Puts the queue of a wave in the order of `plan`. `groups` are the enemies
 * that appear together (one, or armor and its escort) in random order. The
 * slow units keep their order; a fast one gets the first turn it may appear
 * in (`QueuedEnemy.turn`) when the plan holds it back.
 */
export function orderByPlan(
  rules: Rules,
  map: GameMap,
  plan: AttackPlan,
  groups: readonly (readonly QueuedEnemy[])[],
  perTurn: number,
): QueuedEnemy[] {
  const fast = (g: readonly QueuedEnemy[]): boolean => g.some((e) => isFast(rules, e.kind));
  if (plan === 'raid') {
    return [...groups.filter(fast), ...groups.filter((g) => !fast(g))].flat();
  }
  const slotTurn = (index: number): number => 1 + Math.floor(index / perTurn);
  const fastCount = groups.filter(fast).length;
  let nth = 0;
  const timed = groups.map((group, i) => {
    if (!fast(group)) return { turn: slotTurn(i), group };
    let start = slotTurn(i);
    if (plan === 'breakthrough') {
      // Spread over the second half of the wave, and a little behind it.
      const place = 0.5 + (0.5 * (nth++ + 0.5)) / fastCount;
      start = slotTurn(Math.floor(groups.length * place)) + rules.spawning.plans.trail;
    }
    const held = group.map((e) => ({
      ...e,
      turn: start + leadTurns(rules, map, e.sector, e.kind),
    }));
    return { turn: Math.max(...held.map((e) => e.turn)), group: held };
  });
  // A stable sort: units of the same turn keep their random order.
  return timed.sort((a, b) => a.turn - b.turn).flatMap((t) => t.group);
}
