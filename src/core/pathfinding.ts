/**
 * Shortest paths over the hex grid (original spec, "Enemy AI and
 * pathfinding" incl. its "(v1) improvements"; DESIGN.md 2.4 for trucks).
 *
 * {@link dijkstra} uses a binary heap and breaks ties by hex index, so paths
 * are fully deterministic. Costs are *enter* costs: the cost of a path is the
 * sum of the costs of every hex entered (the start hex is free).
 *
 * Enemies move on *distance fields* ("flow fields"): {@link distanceField}
 * runs one Dijkstra backwards from a goal and gives every hex its cost to
 * reach it; {@link descend} then picks the next hex of a cheapest path from
 * anywhere in O(neighbours). One field serves every enemy with the same
 * goal and costs, and every step of a turn (DESIGN.md 5.26).
 *
 * @module
 */
import type { EnemyKind, MovementClass, Rules, TerrainId } from '../data/index.ts';
import { hexDistance, hexesWithin, type Grid, type HexIndex } from './hex.ts';
import { isStanding } from './queries.ts';
import { moveCost } from './rules.ts';
import type { GameState } from './state.ts';

/** Cost to enter each hex, indexed by {@link HexIndex}; `Infinity` = impassable. */
export type CostField = Float64Array;

/** Distances and predecessors from one source. */
export interface ShortestPaths {
  readonly source: HexIndex;
  /** Path cost from the source; `Infinity` if unreachable. */
  readonly dist: Float64Array;
  /** Previous hex on the best path; -1 for the source and unreachable hexes. */
  readonly prev: Int32Array;
}

/** Min-heap of (priority, hex) pairs, ordered by priority then hex index. */
class HexHeap {
  private readonly prio: number[] = [];
  private readonly hex: number[] = [];

  get size(): number {
    return this.hex.length;
  }

  push(priority: number, hex: number): void {
    this.prio.push(priority);
    this.hex.push(hex);
    let i = this.hex.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) {
        break;
      }
      this.swap(i, parent);
      i = parent;
    }
  }

  /** Removes the minimum; returns [priority, hex]. The heap must not be empty. */
  pop(): [number, number] {
    const top: [number, number] = [this.prio[0] ?? Infinity, this.hex[0] ?? -1];
    const lastP = this.prio.pop() ?? Infinity;
    const lastH = this.hex.pop() ?? -1;
    if (this.hex.length > 0) {
      this.prio[0] = lastP;
      this.hex[0] = lastH;
      let i = 0;
      const n = this.hex.length;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < n && this.less(l, m)) {
          m = l;
        }
        if (r < n && this.less(r, m)) {
          m = r;
        }
        if (m === i) {
          break;
        }
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private less(a: number, b: number): boolean {
    const pa = this.prio[a] ?? Infinity;
    const pb = this.prio[b] ?? Infinity;
    return pa < pb || (pa === pb && (this.hex[a] ?? 0) < (this.hex[b] ?? 0));
  }

  private swap(a: number, b: number): void {
    const p = this.prio[a] ?? Infinity;
    this.prio[a] = this.prio[b] ?? Infinity;
    this.prio[b] = p;
    const h = this.hex[a] ?? -1;
    this.hex[a] = this.hex[b] ?? -1;
    this.hex[b] = h;
  }
}

/**
 * Dijkstra from `source` with per-hex enter costs. Stops early once `target`
 * is settled, if given.
 */
export function dijkstra(
  grid: Grid,
  source: HexIndex,
  cost: CostField,
  target?: HexIndex,
): ShortestPaths {
  const dist = new Float64Array(grid.size).fill(Infinity);
  const prev = new Int32Array(grid.size).fill(-1);
  const done = new Uint8Array(grid.size);
  dist[source] = 0;
  const heap = new HexHeap();
  heap.push(0, source);
  while (heap.size > 0) {
    const [d, h] = heap.pop();
    if (done[h] === 1) {
      continue;
    }
    done[h] = 1;
    if (h === target) {
      break;
    }
    for (const n of grid.neighbours[h] ?? []) {
      const c = cost[n] ?? Infinity;
      if (c === Infinity || done[n] === 1) {
        continue;
      }
      const nd = d + c;
      if (nd < (dist[n] ?? Infinity)) {
        dist[n] = nd;
        prev[n] = h;
        heap.push(nd, n);
      }
    }
  }
  return { source, dist, prev };
}

/**
 * The path from the source of `paths` to `target`: the hexes entered in
 * order, excluding the source. `[]` if target is the source, `null` if
 * unreachable.
 */
export function pathFrom(paths: ShortestPaths, target: HexIndex): HexIndex[] | null {
  if (target === paths.source) {
    return [];
  }
  if ((paths.dist[target] ?? Infinity) === Infinity) {
    return null;
  }
  const out: HexIndex[] = [];
  for (let h = target; h !== paths.source; h = paths.prev[h] ?? -1) {
    if (h < 0) {
      return null;
    }
    out.push(h);
  }
  return out.reverse();
}

/**
 * Steps (hexes entered) of the cheapest path from the source of `paths` to
 * `target`: 0 at the source, `Infinity` if unreachable or longer than
 * `limit`.
 */
export function pathSteps(paths: ShortestPaths, target: HexIndex, limit = Infinity): number {
  if ((paths.dist[target] ?? Infinity) === Infinity) {
    return Infinity;
  }
  let steps = 0;
  for (let h = target; h !== paths.source; h = paths.prev[h] ?? -1) {
    steps++;
    if (h < 0 || steps > limit) {
      return Infinity;
    }
  }
  return steps;
}

/**
 * The candidates an enemy at `from` can *walk* to within `range` steps over
 * `cost` (the steps of its cheapest path), not just reach in a straight line
 * (DESIGN.md 5.29). Candidates more than `range` hexes away are dropped
 * without a search; one Dijkstra serves all the others. Keeps their order.
 */
export function withinWalk<T extends { readonly hex: HexIndex }>(
  grid: Grid,
  from: HexIndex,
  candidates: readonly T[],
  range: number,
  cost: CostField,
): T[] {
  const near = candidates.filter((c) => hexDistance(grid, from, c.hex) <= range);
  if (near.length === 0) {
    return near;
  }
  const paths = dijkstra(grid, from, cost);
  return near.filter((c) => pathSteps(paths, c.hex, range) <= range);
}

/** Cheapest path from `from` to `to` over `cost`; see {@link pathFrom}. */
export function findPath(
  grid: Grid,
  from: HexIndex,
  to: HexIndex,
  cost: CostField,
): HexIndex[] | null {
  return pathFrom(dijkstra(grid, from, cost, to), to);
}

/**
 * Cost of a cheapest path from every hex to `goal` (enter costs, the start
 * hex free): one Dijkstra run backwards from the goal. `Infinity` where the
 * goal cannot be reached; 0 at the goal. A hex whose own cost is `Infinity`
 * still gets a distance (an enemy may stand there), but no path enters it.
 */
export function distanceField(grid: Grid, goal: HexIndex, cost: CostField): Float64Array {
  const dist = new Float64Array(grid.size).fill(Infinity);
  const done = new Uint8Array(grid.size);
  dist[goal] = 0;
  const heap = new HexHeap();
  heap.push(0, goal);
  while (heap.size > 0) {
    const [d, n] = heap.pop();
    if (done[n] === 1) {
      continue;
    }
    done[n] = 1;
    // Every neighbour h reaches the goal through n by entering n.
    const nd = d + (cost[n] ?? Infinity);
    if (nd === Infinity) {
      continue;
    }
    for (const h of grid.neighbours[n] ?? []) {
      if (done[h] === 0 && nd < (dist[h] ?? Infinity)) {
        dist[h] = nd;
        heap.push(nd, h);
      }
    }
  }
  return dist;
}

/**
 * The next hex of a cheapest path from `from` to the goal of `dist` (a
 * {@link distanceField} over the same `cost`): the passable neighbour with
 * the lowest `cost + dist`, ties broken by the lowest hex index. `null` at
 * the goal or when the goal cannot be reached.
 */
export function descend(
  grid: Grid,
  from: HexIndex,
  cost: CostField,
  dist: Float64Array,
): HexIndex | null {
  const here = dist[from] ?? Infinity;
  if (here === 0 || here === Infinity) {
    return null;
  }
  let best: HexIndex | null = null;
  let bestValue = Infinity;
  for (const n of grid.neighbours[from] ?? []) {
    const v = (cost[n] ?? Infinity) + (dist[n] ?? Infinity);
    if (v < bestValue || (v === bestValue && best !== null && n < best)) {
      best = n;
      bestValue = v;
    }
  }
  return bestValue === Infinity ? null : best;
}

/**
 * The hexes a {@link descend} walk enters from `from` until it reaches the
 * goal (excluding `from`; `[]` at the goal or when unreachable).
 */
export function descentPath(
  grid: Grid,
  from: HexIndex,
  cost: CostField,
  dist: Float64Array,
): HexIndex[] {
  const out: HexIndex[] = [];
  // Costs are positive, so each step strictly lowers the distance; the
  // bound is a safety net.
  for (let h = descend(grid, from, cost, dist); h !== null && out.length < grid.size;) {
    out.push(h);
    h = descend(grid, h, cost, dist);
  }
  return out;
}

/** Sum of enter costs along a path (excluding its start). */
export function pathCost(path: readonly HexIndex[], cost: CostField): number {
  let total = 0;
  for (const h of path) {
    total += cost[h] ?? Infinity;
  }
  return total;
}

/**
 * Enemy path cost per hex (original spec, "Enemy AI and pathfinding"):
 *
 * `cost(h) = move(type, h) + pref(type, h) + w_type * danger(h) + avoid(type, h)`
 *
 * - move: terrain move cost for the enemy's movement class (river impassable);
 * - pref: the preference penalty on terrain the type does not prefer
 *   (infantry: +0.6 off forest and ruins);
 * - danger: the danger memory, weighted per type;
 * - avoid: +3 for every revealed outpost standing within 1 hex (not
 *   travelling; DESIGN.md 5.35), unless the type seeks outposts (armor).
 */
export function enemyCostField(
  state: GameState,
  rules: Rules,
  grid: Grid,
  kind: EnemyKind,
): CostField {
  const def = rules.enemies[kind];
  const field = new Float64Array(grid.size);
  const terrain = state.map.terrain;
  for (let h = 0; h < grid.size; h++) {
    const t = terrain[h] ?? 'river';
    let c = moveCost(rules, def.movement, t);
    if (c !== Infinity) {
      const pref = def.terrainPreference;
      if (pref && !pref.preferred.includes(t)) {
        c += pref.penalty;
      }
      c += def.dangerWeight * (state.danger[h] ?? 0);
    }
    field[h] = c;
  }
  if (def.avoidsRevealedOutposts) {
    const { revealedOutpostAvoid, revealedOutpostAvoidRange } = rules.ai;
    for (const u of state.units) {
      if (u.kind === 'outpost' && u.revealed && isStanding(u)) {
        for (const h of hexesWithin(grid, u.hex, revealedOutpostAvoidRange)) {
          field[h] = (field[h] ?? 0) + revealedOutpostAvoid;
        }
      }
    }
  }
  return field;
}

/** Hexes reachable from `source` over `cost` (finite distance), including it. */
export function reachableFrom(grid: Grid, source: HexIndex, cost: CostField): Set<HexIndex> {
  const { dist } = dijkstra(grid, source, cost);
  const out = new Set<HexIndex>();
  for (let h = 0; h < grid.size; h++) {
    if ((dist[h] ?? Infinity) !== Infinity) {
      out.add(h);
    }
  }
  return out;
}

/** Plain terrain cost field for a movement class (used by map validation). */
export function terrainCostField(
  terrain: readonly TerrainId[],
  rules: Rules,
  movement: MovementClass,
): CostField {
  const field = new Float64Array(terrain.length);
  for (let h = 0; h < terrain.length; h++) {
    field[h] = moveCost(rules, movement, terrain[h] ?? 'river');
  }
  return field;
}
