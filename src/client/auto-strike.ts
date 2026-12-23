/**
 * Auto-strike (DESIGN.md 6.22): one tap lets the FPV spots strike by
 * themselves, one after another, and then ends the turn.
 *
 * Pure helpers over the {@link PlayerView}: what is in reach, which strike
 * comes next, and which enemy units could reach the warehouse on their next
 * move. The controller carries the strikes out, the shell paces them. Only
 * what the player knows counts, so auto-strike never does more than the
 * player could do with the same screen.
 *
 * @module
 */
import {
  getGrid,
  isFiring,
  isStanding,
  moveCost,
  neighbours,
  type EnemyView,
  type HexIndex,
  type PlayerView,
} from '../core/index.ts';

/** One strike: an FPV spot and the enemy unit it strikes. */
export interface AutoStrike {
  readonly unitId: number;
  readonly enemyId: number;
}

/** The spotted enemy units an FPV spot can strike now (never mines). */
export function autoTargets(view: PlayerView): readonly EnemyView[] {
  return view.phase === 'wave' ? view.enemies.filter((e) => e.strikers.length > 0) : [];
}

/**
 * The hexes an enemy unit could step on (or attack, where an outpost stands)
 * on its next move, with every move point it may have saved. An outpost that
 * fires stops ground units next to it, and a standing outpost blocks its hex.
 */
export function nextMoveReach(view: PlayerView, enemy: EnemyView): ReadonlySet<HexIndex> {
  const { ai, enemies, terrain } = view.rules;
  const def = enemies[enemy.kind];
  const flies = def.movement === 'air';
  const grid = getGrid(view.width, view.height);
  const blocked = new Set<HexIndex>();
  const stops = new Set<HexIndex>();
  for (const u of flies ? [] : view.units) {
    if (u.kind !== 'outpost' || !isStanding(u)) continue;
    blocked.add(u.hex);
    if (isFiring(u)) for (const n of neighbours(grid, u.hex)) stops.add(n);
  }
  const budget = def.movePoints + ai.bankExtra;
  const spent = new Map<HexIndex, number>([[enemy.hex, 0]]);
  let edge: HexIndex[] = [enemy.hex];
  for (let step = 0; step < ai.maxStepsPerTurn && edge.length > 0; step++) {
    const next = new Set<HexIndex>();
    for (const from of edge) {
      if (stops.has(from) || blocked.has(from)) continue;
      for (const to of neighbours(grid, from)) {
        const cost =
          (spent.get(from) ?? 0) + moveCost({ terrain }, def.movement, view.terrain[to] ?? 'river');
        if (cost > budget || cost >= (spent.get(to) ?? Infinity)) continue;
        spent.set(to, cost);
        next.add(to);
      }
    }
    edge = [...next];
  }
  spent.delete(enemy.hex);
  return new Set(spent.keys());
}

/** True if the enemy unit could hit the warehouse, a game unit or a truck on its next move. */
function endangers(view: PlayerView, enemy: EnemyView): boolean {
  if (view.rules.enemies[enemy.kind].damage <= 0) return false;
  const reach = nextMoveReach(view, enemy);
  return (
    reach.has(view.warehouse) ||
    view.units.some((u) => u.deploy !== 'reserve' && reach.has(u.hex)) ||
    view.trucks.some((t) => t.status !== 'idle' && reach.has(t.hex))
  );
}

/** The spotted enemy units that could hit the warehouse on their next move. */
export function warehouseThreats(view: PlayerView): EnemyView[] {
  if (view.phase !== 'wave') return [];
  return view.enemies.filter(
    (e) => view.rules.enemies[e.kind].damage > 0 && nextMoveReach(view, e).has(view.warehouse),
  );
}

/** Order of the targets, lowest first; at equal rank the best hit chance goes first. */
function rank(view: PlayerView, enemy: EnemyView): number {
  const def = view.rules.enemies[enemy.kind];
  // Without the EW truck the other hit chances rise.
  if (def.jammer !== null) return 0;
  if (endangers(view, enemy)) return 1;
  return def.antiAir === null ? 3 : 2;
}

/**
 * The strike auto-strike does next, or `null` when no target is in reach of a
 * spot that can still strike. The target struck last (`lastEnemy`) goes on
 * until it is destroyed. It is struck by the spot with the fewest other
 * targets, so that the others keep their choice; then the best hit chance,
 * the most drones and the nearest spot decide.
 */
export function nextAutoStrike(view: PlayerView, lastEnemy: number | null): AutoStrike | null {
  const targets = autoTargets(view);
  const best = (e: EnemyView): number => Math.max(...e.strikerChances);
  const target =
    targets.find((e) => e.id === lastEnemy) ??
    targets
      .map((e) => ({ e, rank: rank(view, e) }))
      .sort((a, b) => a.rank - b.rank || best(b.e) - best(a.e))[0]?.e;
  if (target === undefined) return null;
  const stock = new Map(view.units.map((u) => [u.id, u.kind === 'fpv' ? u.stock : 0]));
  const spot = target.strikers
    .map((id, i) => ({
      id,
      others: targets.filter((e) => e.strikers.includes(id)).length,
      chance: target.strikerChances[i] ?? target.strikeChance,
      stock: stock.get(id) ?? 0,
    }))
    .sort((a, b) => a.others - b.others || b.chance - a.chance || b.stock - a.stock)[0];
  return spot === undefined ? null : { unitId: spot.id, enemyId: target.id };
}
