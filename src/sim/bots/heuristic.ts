/**
 * The parametrised heuristic player behind the strategies `balanced`,
 * `outpost-heavy`, `fpv-heavy` and `recon-heavy`.
 *
 * One decision procedure, many weight sets ({@link Strategy}). The bot is
 * stateless between decisions except for caches of static map facts; it
 * returns one action per call and is called again with the new view.
 *
 * Planning (in order): cancel or order back to base the FPV spots no truck
 * can reach, order a lost UAV, buy units by "stride scheduling" (the kind
 * furthest below its share of the build mix), each ordered to the
 * best-scoring legal hex, keeping a supply reserve for crates; plan the UAV
 * launches for turn 1 (wings that are ready only); then start. New units
 * travel from the warehouse when the wave starts (DESIGN.md 6.6), so the
 * placement scores count every unit where it will stand.
 *
 * Wave (in order): strike the most dangerous visible enemy worth a drone,
 * search a last-seen marker with a spare drone (DESIGN.md 6.24),
 * plan the UAV flights for the next turn (UAV orders execute at the start of
 * the enemy turn, DESIGN.md 6.3: launch, re-task away from detected AA,
 * towards where the enemy front will be), order lost UAVs, buy trucks when
 * deliveries lag, set truck priority and hold fire, end the turn.
 *
 * @module
 */
import {
  hexDistance,
  type Action,
  type EnemyKind,
  type EnemyView,
  type HexIndex,
  type PlayerView,
  type UnitKind,
  type UnitView,
} from '../../core/index.ts';
import { analyseMap, approachHeat, at, frontHeat, type MapInfo } from './geometry.ts';
import { hashSeed, seededRandom, type Bot, type BotFactory, type BotInput } from './types.ts';

/** The weights that distinguish one heuristic strategy from another. */
export interface Strategy {
  /** Strategy id used on the command line and in reports. */
  readonly id: string;
  /** Target share of each unit kind in the build mix. */
  readonly shares: Readonly<Record<UnitKind, number>>;
  /** Units of each kind to own before the mix applies. */
  readonly minimum: Readonly<Record<UnitKind, number>>;
  /** Hard cap per kind. */
  readonly maximum: Readonly<Record<UnitKind, number>>;
  /** Supply kept back for crates, trucks and UAV orders when building. */
  readonly reserve: number;
  /** Trucks wanted: `fleetBase + floor(fpvSpots / fpvPerExtraTruck)`. */
  readonly fleetBase: number;
  readonly fpvPerExtraTruck: number;
  /** Minimum strike value (hit chance x threat / hit points) to spend a drone. */
  readonly strikeThreshold: number;
  /** Preferred distance band from the warehouse, per kind (hexes). */
  readonly band: Readonly<Record<UnitKind, readonly [number, number]>>;
  /** Placement bonus for an outpost next to a support unit (and vice versa). */
  readonly shield: number;
  /** Lowest UAV loiter score worth launching for. */
  readonly minLaunchScore: number;
  /** Use hold fire on outposts when armor approaches. */
  readonly holdFire: boolean;
  /** Score gain needed to re-task a flying UAV. */
  readonly retaskGain: number;
}

/** Drones an FPV spot must have before it spends one on a search. */
const SEARCH_STOCK = 3;

const ZERO_KINDS: Readonly<Record<UnitKind, number>> = { fpv: 0, recon: 0, outpost: 0 };

/** The four heuristic strategies required by the spec. */
export const STRATEGIES: readonly Strategy[] = [
  {
    id: 'balanced',
    shares: { outpost: 0.45, fpv: 0.4, recon: 0.15 },
    minimum: { outpost: 1, fpv: 1, recon: 1 },
    maximum: { outpost: 10, fpv: 8, recon: 2 },
    reserve: 0,
    fleetBase: 2,
    fpvPerExtraTruck: 4,
    strikeThreshold: 0.9,
    band: { outpost: [3, 6], fpv: [1, 2], recon: [1, 3] },
    shield: 1,
    minLaunchScore: 1,
    holdFire: true,
    retaskGain: 1.5,
  },
  {
    id: 'outpost-heavy',
    shares: { outpost: 0.6, fpv: 0.3, recon: 0.1 },
    minimum: { outpost: 2, fpv: 1, recon: 1 },
    maximum: { outpost: 12, fpv: 5, recon: 1 },
    reserve: 0,
    fleetBase: 1,
    fpvPerExtraTruck: 3,
    strikeThreshold: 0.9,
    band: { outpost: [3, 7], fpv: [1, 2], recon: [1, 3] },
    shield: 1,
    minLaunchScore: 1,
    holdFire: false,
    retaskGain: 1.5,
  },
  {
    id: 'fpv-heavy',
    shares: { outpost: 0.25, fpv: 0.6, recon: 0.15 },
    minimum: { outpost: 1, fpv: 2, recon: 1 },
    maximum: { outpost: 5, fpv: 10, recon: 2 },
    reserve: 0,
    fleetBase: 2,
    fpvPerExtraTruck: 3,
    strikeThreshold: 0.7,
    band: { outpost: [3, 6], fpv: [1, 3], recon: [1, 3] },
    shield: 1,
    minLaunchScore: 1,
    holdFire: true,
    retaskGain: 1.5,
  },
  {
    id: 'recon-heavy',
    shares: { outpost: 0.25, fpv: 0.35, recon: 0.4 },
    minimum: { outpost: 1, fpv: 1, recon: 2 },
    maximum: { outpost: 6, fpv: 7, recon: 3 },
    reserve: 0,
    fleetBase: 2,
    fpvPerExtraTruck: 4,
    strikeThreshold: 0.9,
    band: { outpost: [3, 6], fpv: [1, 2], recon: [1, 3] },
    shield: 1,
    minLaunchScore: 1,
    holdFire: true,
    retaskGain: 1.0,
  },
];

type PlaceAction = Extract<Action, { type: 'place' }>;

/** Base value of killing each enemy kind. */
const BASE_THREAT: Readonly<Record<EnemyKind, number>> = {
  infantry: 2,
  raider: 3.5,
  armor: 3,
  aa: 3.5,
  ew: 4,
  scout: 3,
  sapper: 3.5,
};

/**
 * Where a recon wing's UAV will loiter next turn: its pending launch or
 * re-task target, else its current centre if flying (none after a recall).
 */
function plannedCenter(u: UnitView): HexIndex | null {
  if (u.kind !== 'recon') return null;
  if (u.order !== null) return u.order.hex;
  return u.uav.status === 'flying' ? u.uav.center : null;
}

/**
 * Where a unit will stand once its order is carried out (DESIGN.md 6.6): its
 * destination, else its hex; `null` for a unit ordered back to base.
 */
function plannedHex(v: PlayerView, u: UnitView): HexIndex | null {
  if (u.destination === null) return u.hex;
  return u.destination === v.warehouse ? null : u.destination;
}

/** Planned hexes (see {@link plannedHex}) of the units matching `pred`. */
function plannedHexes(v: PlayerView, pred: (u: UnitView) => boolean): HexIndex[] {
  const out: HexIndex[] = [];
  for (const u of v.units) {
    const h = pred(u) ? plannedHex(v, u) : null;
    if (h !== null) out.push(h);
  }
  return out;
}

function find<T extends Action['type']>(
  legal: readonly Action[],
  type: T,
  pred: (a: Extract<Action, { type: T }>) => boolean = () => true,
): Extract<Action, { type: T }> | undefined {
  for (const a of legal) {
    if (a.type === type && pred(a as Extract<Action, { type: T }>)) {
      return a as Extract<Action, { type: T }>;
    }
  }
  return undefined;
}

/** Builds a bot factory from a {@link Strategy}. */
export function heuristicBot(strategy: Strategy): BotFactory {
  return (gameSeed) => new HeuristicBot(strategy, gameSeed);
}

class HeuristicBot implements Bot {
  readonly id: string;
  private info: MapInfo | null = null;
  private readonly random: () => number;

  private readonly s: Strategy;

  constructor(strategy: Strategy, gameSeed: string | number) {
    this.s = strategy;
    this.id = strategy.id;
    this.random = seededRandom(hashSeed(gameSeed) ^ hashSeed(strategy.id));
  }

  decide(input: BotInput): Action {
    const { view, legal } = input;
    this.info ??= analyseMap(view);
    const action =
      view.phase === 'planning'
        ? this.planning(view, legal, this.info)
        : this.wave(view, legal, this.info);
    const fallback = action ?? find(legal, 'startWave') ?? find(legal, 'endTurn') ?? legal[0];
    if (!fallback) throw new Error(`${this.id}: no legal action`);
    return fallback;
  }

  /** Tiny seeded jitter so equal scores are broken deterministically. */
  private jitter(): number {
    return this.random() * 1e-6;
  }

  // ---------------------------------------------------------------- planning

  private planning(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    // 1. Drop FPV spots that no truck can reach: a planned one is cancelled
    // (full refund), a deployed one ordered back to base (refunded when it
    // arrives; DESIGN.md 6.6).
    for (const u of v.units) {
      if (u.kind === 'fpv' && !u.reachable) {
        const rm =
          u.deploy === 'reserve'
            ? find(legal, 'cancelUnitOrder', (a) => a.unitId === u.id)
            : find(legal, 'returnUnit', (a) => a.unitId === u.id);
        if (rm) return rm;
      }
    }
    // 2. Re-order a lost UAV.
    if (v.supply >= 6) {
      const order = find(legal, 'orderUav');
      if (order) return order;
    }
    // 3. Units, by stride scheduling. Trucks are bought during the wave, out
    // of the income that would otherwise hit the supply cap.
    const kind = this.nextKind(v);
    if (kind) {
      const place = this.bestPlacement(v, legal, info, kind);
      if (place) return place;
    }
    // 4. Plan the UAV launches: orders given now fly when the wave starts.
    return this.uavOrders(v, legal, info) ?? find(legal, 'startWave');
  }

  /** The unit kind to buy next, or `null` if nothing fits the budget or caps. */
  private nextKind(v: PlayerView): UnitKind | null {
    const owned: Record<UnitKind, number> = { ...ZERO_KINDS };
    for (const u of v.units) if (plannedHex(v, u) !== null) owned[u.kind]++;
    const cost = (k: UnitKind): number => v.rules.units[k].cost;
    const kinds = (Object.keys(this.s.shares) as UnitKind[]).filter(
      (k) => this.s.shares[k] > 0 && owned[k] < this.s.maximum[k],
    );
    // Fill the minimum first, in order of the target share.
    const short = kinds
      .filter((k) => owned[k] < this.s.minimum[k])
      .sort((a, b) => this.s.shares[b] - this.s.shares[a]);
    const ranked =
      short.length > 0
        ? short
        : [...kinds].sort(
            (a, b) =>
              (owned[a] + 1) / this.s.shares[a] - (owned[b] + 1) / this.s.shares[b] ||
              this.s.shares[b] - this.s.shares[a],
          );
    const pick = ranked[0];
    if (!pick) return null;
    // Save up for the best kind rather than skipping to cheaper ones, except
    // that the minimum set is always bought with whatever is left.
    return v.supply - cost(pick) >= (short.length > 0 ? 0 : this.s.reserve) ? pick : null;
  }

  private bestPlacement(
    v: PlayerView,
    legal: readonly Action[],
    info: MapInfo,
    kind: UnitKind,
  ): PlaceAction | undefined {
    const heat = approachHeat(info, v);
    const outposts = plannedHexes(v, (u) => u.kind === 'outpost');
    const spots = plannedHexes(v, (u) => u.kind === 'fpv');
    const support = plannedHexes(v, (u) => u.kind !== 'outpost');
    let best: PlaceAction | undefined;
    let bestScore = -Infinity;
    for (const a of legal) {
      if (a.type !== 'place' || a.unit !== kind) continue;
      const score =
        this.placementScore(kind, a.hex, v, info, heat, { outposts, spots, support }) +
        this.jitter();
      if (score > bestScore) {
        best = a;
        bestScore = score;
      }
    }
    return bestScore > -1e8 ? best : undefined;
  }

  private placementScore(
    kind: UnitKind,
    hex: HexIndex,
    v: PlayerView,
    info: MapInfo,
    heat: readonly number[],
    planned: {
      readonly outposts: readonly HexIndex[];
      readonly spots: readonly HexIndex[];
      readonly support: readonly HexIndex[];
    },
  ): number {
    const { outposts, spots, support } = planned;
    const dw = at(info.dw, hex, 99);
    const truck = at(info.truckCost, hex, Infinity);
    const within = (r: number): readonly HexIndex[] => info.within(hex, r);
    const sum = (r: number): number => within(r).reduce((acc, n) => acc + at(heat, n, 0), 0);
    switch (kind) {
      case 'outpost': {
        // A sensor and a blocker on the approach: sure spot at 1 hex, 60% at 2.
        const near = info.within(hex, 1).reduce((acc, n) => acc + at(heat, n, 0), 0);
        const mid = sum(2) - near;
        const crowd = outposts.filter((o) => hexDistance(info.grid, o, hex) <= 2).length;
        const forest = v.terrain[hex] === 'forest' ? 0.3 : 0;
        // Raiders hunt FPV spots and recon wings: shield them with outposts
        // that pin the raider next to them (and make it visible and shootable).
        const shield = support.filter((h) => hexDistance(info.grid, h, hex) <= 2).length;
        return (
          near +
          0.4 * mid -
          1.0 * crowd +
          this.bandScore(kind, dw) +
          forest +
          this.s.shield * Math.min(shield, 2)
        );
      }
      case 'fpv': {
        if (truck === Infinity) return -1e9;
        // Cover as much approach as possible within range 4 that other spots do not.
        let cover = 0;
        for (const n of within(v.rules.units.fpv.range)) {
          const already = spots.filter(
            (o) => hexDistance(info.grid, o, n) <= v.rules.units.fpv.range,
          ).length;
          cover += at(heat, n, 0) / (1 + already);
        }
        const onPath = at(heat, hex, 0);
        const guarded = outposts.filter((o) => hexDistance(info.grid, o, hex) <= 2).length;
        return (
          cover -
          0.8 * onPath -
          0.1 * truck +
          this.bandScore(kind, dw) +
          this.s.shield * Math.min(guarded, 2)
        );
      }
      case 'recon': {
        if (truck === Infinity) return -1e9;
        // Tucked in behind the line, not on the approach, a short drive away.
        return -0.8 * sum(1) - 0.05 * truck + this.bandScore(kind, dw);
      }
    }
  }

  /** Penalty for standing outside the preferred distance band. */
  private bandScore(kind: UnitKind, dw: number): number {
    const [lo, hi] = this.s.band[kind];
    return -(kind === 'outpost' ? 1.5 : 4) * (dw < lo ? lo - dw : dw > hi ? dw - hi : 0);
  }

  // -------------------------------------------------------------------- wave

  private wave(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    return (
      this.strike(v, legal, info) ??
      this.search(v, legal) ??
      this.uav(v, legal, info) ??
      this.trucks(v, legal) ??
      this.priority(v, legal, info) ??
      this.holdFire(v, legal, info) ??
      find(legal, 'endTurn')
    );
  }

  /** Strike value of an enemy: how badly the player wants it dead. */
  private threat(e: EnemyView, v: PlayerView, info: MapInfo): number {
    let value = BASE_THREAT[e.kind];
    const dw = at(info.dw, e.hex, 99);
    const hitsLeft = Math.max(1, v.warehouseHits);
    const urgency = 3 / hitsLeft;
    if (dw <= 3) value += 5 * urgency;
    else if (dw <= 5) value += 2.5 * urgency;
    if (e.kind === 'aa') {
      for (const u of v.units) {
        const c = plannedCenter(u);
        if (c !== null && hexDistance(info.grid, c, e.hex) <= 4) value += 4;
      }
    }
    if (e.kind === 'raider') {
      const prey: HexIndex[] = [
        ...v.units.filter((u) => u.kind !== 'outpost').map((u) => u.hex),
        ...v.trucks.filter((t) => t.status !== 'idle').map((t) => t.hex),
      ];
      if (prey.some((p) => hexDistance(info.grid, p, e.hex) <= 4)) value += 3.5;
    }
    return value;
  }

  private strike(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    const stock = v.units.reduce((acc, u) => acc + (u.kind === 'fpv' ? u.stock : 0), 0);
    const threshold = this.s.strikeThreshold * (stock >= 5 ? 0.5 : 1);
    let best: Action | undefined;
    let bestValue = -Infinity;
    for (const e of v.enemies) {
      if (e.strikers.length === 0) continue;
      const value = (e.strikeChance * this.threat(e, v, info)) / e.hp;
      const close = at(info.dw, e.hex, 99) <= 4;
      if (value < threshold && !close) continue;
      const striker = this.pickStriker(e, v);
      const act = find(legal, 'strike', (a) => a.enemyId === e.id && a.unitId === striker);
      if (act && value + this.jitter() > bestValue) {
        best = act;
        bestValue = value;
      }
    }
    return best;
  }

  /**
   * FPV scouting (DESIGN.md 6.24): with nothing left to strike, a spot with
   * drones to spare searches the freshest last-seen marker in its range.
   */
  private search(v: PlayerView, legal: readonly Action[]): Action | undefined {
    const spare = new Set(
      v.units.filter((u) => u.kind === 'fpv' && u.stock >= SEARCH_STOCK).map((u) => u.id),
    );
    if (spare.size === 0) return undefined;
    for (const m of [...v.lastSeen].sort((a, b) => a.age - b.age)) {
      const act = find(legal, 'scout', (a) => a.hex === m.hex && spare.has(a.unitId));
      if (act) return act;
    }
    return undefined;
  }

  /** The spot with the most drones among those in range (spreads the use of stock). */
  private pickStriker(e: EnemyView, v: PlayerView): number | undefined {
    let pick: number | undefined;
    let pickStock = -1;
    for (const id of e.strikers) {
      const u = v.units.find((x) => x.id === id);
      const stock = u?.kind === 'fpv' ? u.stock : 0;
      if (stock > pickStock) {
        pick = id;
        pickStock = stock;
      }
    }
    return pick;
  }

  // ---- UAVs

  /** Hexes of detected or recently seen AA teams. */
  private aaHexes(v: PlayerView): HexIndex[] {
    return [
      ...v.enemies.filter((e) => e.kind === 'aa').map((e) => e.hex),
      ...v.lastSeen.filter((m) => m.enemyKind === 'aa').map((m) => m.hex),
    ];
  }

  private centerScore(
    c: HexIndex,
    selfId: number,
    v: PlayerView,
    info: MapInfo,
    heat: readonly number[],
  ): number {
    const loiter = v.rules.units.recon.loiterRadius;
    const fpvRange = v.rules.units.fpv.range;
    const spots = v.units.filter((u) => u.kind === 'fpv' && u.stock > 0);
    const others = v.units
      .filter((u) => u.kind === 'recon' && u.id !== selfId)
      .map(plannedCenter)
      .filter((c): c is HexIndex => c !== null);
    const ground = v.units.filter((u) => u.kind === 'outpost').map((u) => u.hex);
    ground.push(v.warehouse);
    let score = 0;
    for (const n of info.within(c, loiter)) {
      const terrain = v.rules.terrain[v.terrain[n] ?? 'field'];
      let value = at(heat, n, 0);
      for (const m of v.lastSeen) {
        if (hexDistance(info.grid, m.hex, n) <= 1) value += 1.5;
      }
      for (const e of v.enemies) {
        if (e.hex === n) value += 0.4;
      }
      // Already covered by a sure ground sensor: less to gain from the UAV.
      if (ground.some((g) => hexDistance(info.grid, g, n) <= 1)) value *= 0.35;
      // Detection is worth most where a drone can then reach.
      if (!spots.some((o) => hexDistance(info.grid, o.hex, n) <= fpvRange)) value *= 0.3;
      // Do not double up with another UAV (where it will be next turn).
      if (others.some((o) => hexDistance(info.grid, o, n) <= loiter)) {
        value *= 0.4;
      }
      score += value * terrain.spot.quiet.uav;
    }
    for (const aa of this.aaHexes(v)) {
      const d = hexDistance(info.grid, aa, c);
      if (d <= 3) score -= 50;
      else if (d === 4) score -= 3;
    }
    return score;
  }

  /**
   * UAV orders for the next turn (DESIGN.md 6.3). Each wing has one standing
   * order: a launch or re-task is placed (or replaced) only when its target
   * beats the currently planned centre by `retaskGain`, so repeated calls in
   * one turn settle instead of cycling through targets. A planned move that
   * became worse than staying put is cancelled.
   */
  private uavOrders(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    const heat = frontHeat(info, v, v.turn + 1);
    const score = (c: HexIndex, id: number): number => this.centerScore(c, id, v, info, heat);
    for (const u of v.units) {
      if (u.kind !== 'recon') continue;
      const order = u.order;
      if (u.uav.status === 'ready') {
        const best = this.bestTarget(legal, 'launchUav', u.id, (h) => score(h, u.id));
        const planned = order?.kind === 'launch' ? score(order.hex, u.id) : null;
        if (planned === null) {
          if (best && best.score >= this.s.minLaunchScore) return best.action;
        } else if (best && best.score - planned >= this.s.retaskGain) {
          return best.action;
        } else if (planned < this.s.minLaunchScore) {
          const cancel = find(legal, 'cancelUavOrder', (a) => a.unitId === u.id);
          if (cancel) return cancel;
        }
      } else if (u.uav.status === 'flying') {
        const stay = score(u.uav.center, u.id);
        const planned = order?.kind === 'retask' ? score(order.hex, u.id) : stay;
        const best = this.bestTarget(legal, 'retaskUav', u.id, (h) => score(h, u.id));
        if (best && best.score - planned >= this.s.retaskGain) return best.action;
        if (order?.kind === 'retask' && stay - planned >= this.s.retaskGain) {
          const cancel = find(legal, 'cancelUavOrder', (a) => a.unitId === u.id);
          if (cancel) return cancel;
        }
      }
    }
    return undefined;
  }

  /** The best-scoring legal launch or re-task target of one wing. */
  private bestTarget(
    legal: readonly Action[],
    type: 'launchUav' | 'retaskUav',
    unitId: number,
    score: (hex: HexIndex) => number,
  ): { action: Action; score: number } | undefined {
    let best: { action: Action; score: number } | undefined;
    for (const a of legal) {
      if (a.type !== type || a.unitId !== unitId) continue;
      const sc = score(a.hex) + this.jitter();
      if (!best || sc > best.score) best = { action: a, score: sc };
    }
    return best;
  }

  private uav(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    const planned = this.uavOrders(v, legal, info);
    if (planned) return planned;
    // A lost UAV: order a replacement when the supply allows.
    if (v.supply >= 2 * v.rules.logistics.crateCost + 2) {
      const order = find(legal, 'orderUav');
      if (order) return order;
    }
    return undefined;
  }

  // ---- logistics

  private trucks(v: PlayerView, legal: readonly Action[]): Action | undefined {
    const buy = find(legal, 'buyTruck');
    if (!buy) return undefined;
    const fpvCount = v.units.filter((u) => u.kind === 'fpv').length;
    const waiting = v.requests.filter((r) => r.reachable).length;
    const idle = v.fleet.idle + v.fleet.onOrder;
    const target = Math.min(
      v.fleet.max,
      this.s.fleetBase + Math.floor(fpvCount / this.s.fpvPerExtraTruck),
    );
    const fleet = v.fleet.trucks + v.fleet.onOrder;
    // Replace losses at once; add a truck when requests queue up behind busy ones.
    const lagging = waiting > idle && fleet < Math.min(v.fleet.max, target + 1);
    if ((fleet < target || lagging) && v.supply >= v.fleet.truckCost + 2) return buy;
    return undefined;
  }

  /** Priority on the spot or wing that is emptiest and nearest to the action. */
  private priority(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    const hot = [...v.enemies.map((e) => e.hex), ...v.lastSeen.map((m) => m.hex)];
    for (const u of v.units) {
      if (u.kind === 'outpost') continue;
      const need =
        u.kind === 'fpv'
          ? u.stock <= 1 && hot.some((h) => hexDistance(info.grid, h, u.hex) <= 7)
          : u.uav.status === 'lost' && u.uav.ordered;
      if (need !== u.priority) {
        const toggle = find(legal, 'togglePriority', (a) => a.unitId === u.id);
        if (toggle) return toggle;
      }
    }
    return undefined;
  }

  private holdFire(v: PlayerView, legal: readonly Action[], info: MapInfo): Action | undefined {
    // New outposts hold fire (DESIGN.md 6.10): the strategies that do not use
    // Hold fire only switch it off.
    const armor = this.s.holdFire ? v.enemies.filter((e) => e.kind === 'armor') : [];
    for (const u of v.units) {
      if (u.kind !== 'outpost') continue;
      // Keep an unrevealed outpost quiet while armor is near: firing would
      // reveal it and armor hunts revealed outposts.
      const threatened =
        !u.revealed && armor.some((e) => hexDistance(info.grid, e.hex, u.hex) <= 4);
      if (threatened !== u.holdFire) {
        const toggle = find(legal, 'toggleHold', (a) => a.unitId === u.id);
        if (toggle) return toggle;
      }
    }
    return undefined;
  }
}
