/**
 * Per-turn route planning for enemy movement (original spec, "Enemy AI and
 * pathfinding" and its "(v1) improvements"; DESIGN.md 5.25 and 5.26).
 *
 * One {@link MovePlanner} lives for one enemy movement step (turn step 3).
 * It caches, for that turn:
 *
 * - the **base cost field** of each enemy kind (terrain, preference, danger
 *   memory, revealed-outpost avoidance; `enemyCostField`), shared by every
 *   enemy of the kind until an outpost is revealed mid-turn;
 * - **distance fields** per (cost field, goal), shared by every enemy with
 *   the same costs and goal and by every step of the turn, so an enemy's
 *   "re-plan before every step" is a cheap {@link descend} instead of a
 *   fresh Dijkstra;
 * - **lane traffic**: how many enemies already planned their route through
 *   each hex this turn. Enemies pay `ai.laneSpreadCost` (0.5) per such route
 *   on a hex, so a wave that shares a sector splits across 2 or 3 lanes.
 *   "Already" means earlier in spawn order: an enemy's own route is added
 *   only after it has moved. Flying enemies neither pay nor add traffic.
 *
 * @module
 */
import type { EnemyKind } from '../data/index.ts';
import type { Ctx } from './context.ts';
import { hexDistance, type HexIndex } from './hex.ts';
import { isAirborne } from './queries.ts';
import {
  descend,
  descentPath,
  distanceField,
  enemyCostField,
  type CostField,
} from './pathfinding.ts';

/** A goal hex and how close an enemy wants to get to it. */
export interface RouteTarget {
  readonly hex: HexIndex;
  /** The enemy stops once within this many hexes of `hex` (0 = it enters it). */
  readonly stopWithin: number;
}

/** Turn-scoped cost fields, distance fields and lane traffic for enemy movement. */
export class MovePlanner {
  private readonly ctx: Ctx;
  /** Routes planned through each hex this turn, by enemies that already moved. */
  private readonly traffic: Float64Array;
  /** Bumped whenever `traffic` changes. */
  private trafficVersion = 0;
  /** Bumped whenever the base cost fields change (an outpost was revealed). */
  private baseVersion = 0;
  private readonly baseFields = new Map<EnemyKind, CostField>();
  private readonly spreadFields = new Map<EnemyKind, { key: string; field: CostField }>();
  /** Distance fields over cost fields without lane spread (kept all turn). */
  private readonly fixedDistances = new Map<string, Float64Array>();
  /** Distance fields over lane-spread cost fields (dropped when traffic changes). */
  private readonly laneDistances = new Map<string, Float64Array>();

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    this.traffic = new Float64Array(ctx.grid.size);
  }

  /** Planned routes through each hex so far this turn (read-only view for tests). */
  get laneTraffic(): Readonly<Float64Array> {
    return this.traffic;
  }

  /**
   * Drops the base cost fields: call after something changes them mid-turn
   * (a newly revealed outpost changes the avoid costs).
   */
  invalidate(): void {
    this.baseVersion++;
    this.baseFields.clear();
    this.spreadFields.clear();
    this.fixedDistances.clear();
    this.laneDistances.clear();
  }

  /** True if lane spread applies to this kind: ground enemies only (DESIGN.md 5.25). */
  private spreads(kind: EnemyKind): boolean {
    return !isAirborne(this.ctx.rules, kind);
  }

  private baseField(kind: EnemyKind): CostField {
    let f = this.baseFields.get(kind);
    if (!f) {
      f = enemyCostField(this.ctx.s, this.ctx.rules, this.ctx.grid, kind);
      this.baseFields.set(kind, f);
    }
    return f;
  }

  /** Cache key of the cost field a kind uses right now. */
  private fieldKey(kind: EnemyKind): string {
    const lane = this.spreads(kind) ? this.trafficVersion : '-';
    return `${kind}|${this.baseVersion}|${lane}`;
  }

  /** The cost field of a kind right now: its base field plus lane spread. */
  costField(kind: EnemyKind): CostField {
    const base = this.baseField(kind);
    if (!this.spreads(kind) || this.trafficVersion === 0) {
      return base;
    }
    const key = this.fieldKey(kind);
    const cached = this.spreadFields.get(kind);
    if (cached?.key === key) {
      return cached.field;
    }
    const w = this.ctx.rules.ai.laneSpreadCost;
    const field = new Float64Array(base);
    for (let h = 0; h < field.length; h++) {
      const t = this.traffic[h] ?? 0;
      if (t > 0) {
        field[h] = (field[h] ?? Infinity) + w * t;
      }
    }
    this.spreadFields.set(kind, { key, field });
    return field;
  }

  /** Distance field to `goal` over the kind's current cost field (cached). */
  distanceTo(kind: EnemyKind, goal: HexIndex): Float64Array {
    const cache =
      this.spreads(kind) && this.trafficVersion > 0 ? this.laneDistances : this.fixedDistances;
    const key = `${this.fieldKey(kind)}|${goal}`;
    let d = cache.get(key);
    if (!d) {
      d = distanceField(this.ctx.grid, goal, this.costField(kind));
      cache.set(key, d);
    }
    return d;
  }

  /** Next hex of a cheapest route from `from` to `goal`, or `null`. */
  nextStep(kind: EnemyKind, from: HexIndex, goal: HexIndex): HexIndex | null {
    return descend(this.ctx.grid, from, this.costField(kind), this.distanceTo(kind, goal));
  }

  /**
   * The route an enemy of `kind` at `from` plans toward `target` now: the
   * hexes it would enter, up to the first one within `stopWithin` of the
   * goal.
   */
  plannedRoute(kind: EnemyKind, from: HexIndex, target: RouteTarget): HexIndex[] {
    const { grid } = this.ctx;
    if (hexDistance(grid, from, target.hex) <= target.stopWithin) {
      return [];
    }
    const full = descentPath(grid, from, this.costField(kind), this.distanceTo(kind, target.hex));
    const end = full.findIndex((h) => hexDistance(grid, h, target.hex) <= target.stopWithin);
    return end < 0 ? full : full.slice(0, end + 1);
  }

  /** Records a route planned by an enemy that has finished moving. */
  addTraffic(kind: EnemyKind, route: readonly HexIndex[]): void {
    if (!this.spreads(kind) || route.length === 0) {
      return;
    }
    for (const h of route) {
      this.traffic[h] = (this.traffic[h] ?? 0) + 1;
    }
    this.trafficVersion++;
    this.laneDistances.clear();
  }
}
