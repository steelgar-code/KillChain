/**
 * The player's view of a game: the hidden-information boundary (original
 * spec, "Engine API" and "Detection and fog of war"; DESIGN.md section 4).
 *
 * {@link view} returns only what the player may know: terrain, own units and
 * trucks, *detected* enemies, last-seen markers, intel, supply, danger memory
 * (the "Enemy memory" overlay is player-visible), coverage and logistics
 * status. Strike odds count only detected EW trucks. Undetected enemies,
 * hidden mines, the spawn queue's contents and the random state never
 * appear. The result is a
 * fresh object: mutating it cannot change the game.
 *
 * @module
 */
import type { EnemyKind, GameMode, Rules, SectorId, TerrainId, UnitRank } from '../data/index.ts';
import { fpvHitChance, strikeChance, streakBonus } from './combat.ts';
import { getGrid, hexDistance, type HexIndex } from './hex.ts';
import { deployRoute, freeDestinations } from './deploy.ts';
import { nextRank, rankOf } from './experience.ts';
import {
  coverage,
  lastSeenMarkers,
  truckCostField,
  type Coverage,
  type LastSeenMarker,
} from './knowledge.ts';
import {
  fleetSize,
  plannedRoute,
  rankedRequests,
  servingTruck,
  type RankedRequest,
} from './logistics.ts';
import { recentTruckHexes } from './mines.ts';
import { missionPlans, type MissionPlan } from './mission.ts';
import { cloneJson } from './clone.ts';
import { dijkstra } from './pathfinding.ts';
import { isAirborne, isJammed, isReady } from './queries.ts';
import type { Seed } from './rng.ts';
import { canContinue, rulesFor } from './rules.ts';
import type {
  FpvSpot,
  GameState,
  GameStats,
  Outcome,
  Outpost,
  Phase,
  ReconWing,
  Truck,
  WaveIntel,
  Wreck,
} from './state.ts';

/** Logistics status shared by every unit view (DESIGN.md 2.7). */
export interface UnitLogistics {
  /**
   * A truck can currently reach the unit from the warehouse ("supplied");
   * for a unit in reserve, its planned hex.
   */
  readonly reachable: boolean;
  /** Id of the truck on its way to this unit, or `null`. */
  readonly servedBy: number | null;
}

/** Deployment fields of every unit view (DESIGN.md 6.6). */
export interface UnitDeployment {
  /**
   * Hexes the unit would travel to its `destination` now (player knowledge,
   * as for trucks; excluding its own hex), or `null` without a destination
   * or when no route exists. A unit in reserve starts at the warehouse.
   */
  readonly route: readonly HexIndex[] | null;
}

/** How experienced a unit is (DESIGN.md 6.32); its `xp` is in the state fields. */
export interface UnitExperience {
  readonly rank: UnitRank;
  /** The rank after this one and the experience it takes; `null` at the last one. */
  readonly nextRank: { readonly rank: UnitRank; readonly xp: number } | null;
}

/** Extra view fields of an FPV spot. */
export interface FpvExtras {
  /**
   * Streak protection bonus the spot's next strike gets (0 or +0.15;
   * DESIGN.md 5.23). Already included in the strike odds of the view.
   */
  readonly streakBonus: number;
}

/** What a recon wing shows about its mission (DESIGN.md 6.15). */
export interface ReconExtras {
  /** What the UAV does next by itself, unless the player orders otherwise. */
  readonly plan: MissionPlan;
}

/**
 * A game unit as the player sees it, with its deployment status, destination
 * and route (DESIGN.md 6.6). A recon wing includes its pending UAV `order`
 * (kind and target hex, `null` hex for a recall; DESIGN.md 6.3), so a client
 * can draw the planned area.
 */
export type UnitView =
  | (Readonly<FpvSpot> & UnitLogistics & UnitDeployment & UnitExperience & FpvExtras)
  | (Readonly<ReconWing> & UnitLogistics & UnitDeployment & UnitExperience & ReconExtras)
  | (Readonly<Outpost> & UnitLogistics & UnitDeployment & UnitExperience);

/** A truck with the route it would drive now. */
export interface TruckView extends Readonly<Truck> {
  /** Hexes still to drive (excluding its own), or `null` if idle or blocked. */
  readonly route: readonly HexIndex[] | null;
}

/** Fleet summary for the panel (DESIGN.md 2.8). */
export interface FleetView {
  readonly trucks: number;
  readonly onOrder: number;
  readonly max: number;
  readonly idle: number;
  readonly truckCost: number;
  readonly canBuy: boolean;
}

/** Strike odds on a target hex (enemy or mine), as the player is shown them. */
export type StrikeOdds = Pick<
  EnemyView,
  'strikeChance' | 'jammed' | 'cover' | 'strikers' | 'strikerChances'
>;

/** A detected enemy. */
export interface EnemyView {
  readonly id: number;
  readonly kind: EnemyKind;
  readonly hex: HexIndex;
  readonly hp: number;
  readonly maxHp: number;
  /**
   * Hit chance shown for a strike on it (counts only detected EW trucks): the
   * chance of the first striker, including its streak protection bonus, or
   * the plain chance when no spot can strike it now.
   */
  readonly strikeChance: number;
  /** A detected EW truck jams it. */
  readonly jammed: boolean;
  /** The terrain whose cover lowers the chance (DESIGN.md 6.23), or `null`. */
  readonly cover: TerrainId | null;
  /** FPV spots that can strike it now, nearest first. */
  readonly strikers: readonly number[];
  /** Shown hit chance of each striker (same order as `strikers`; DESIGN.md 5.23). */
  readonly strikerChances: readonly number[];
}

/** A revealed mine (DESIGN.md 5.28); hidden mines are never in the view. */
export interface MineView extends StrikeOdds {
  readonly hex: HexIndex;
}

/** Rules as the player sees them (the exact wave table is not shown). */
export type PlayerRules = Omit<Rules, 'waves' | 'growth' | 'spawning'>;

/** Everything the player may know about a game. */
export interface PlayerView {
  readonly seed: Seed;
  readonly width: number;
  readonly height: number;
  readonly terrain: readonly TerrainId[];
  readonly warehouse: HexIndex;
  readonly sectors: Readonly<Record<SectorId, readonly HexIndex[]>>;
  /**
   * Hexes a placement or move order could target now: buildable terrain and
   * zone, no unit standing there and no order leading there (ignores cost;
   * DESIGN.md 6.6).
   */
  readonly buildable: readonly HexIndex[];
  readonly phase: Phase;
  readonly outcome: Outcome | null;
  /** 1-based wave number (the upcoming one during planning). */
  readonly wave: number;
  /** Waves to win; `null` when they never end. */
  readonly totalWaves: number | null;
  /** Difficulty level, or survival (DESIGN.md 6.29). */
  readonly mode: GameMode;
  /** The game is won and may go on with survival waves. */
  readonly canContinue: boolean;
  readonly turn: number;
  readonly supply: number;
  readonly supplyCap: number;
  /** Supply added at the upkeep of every wave turn (fixed; DESIGN.md 6.1). */
  readonly income: number;
  readonly warehouseHits: number;
  readonly warehouseMaxHits: number;
  readonly units: readonly UnitView[];
  readonly trucks: readonly TruckView[];
  readonly fleet: FleetView;
  readonly holdConvoy: boolean;
  /** Open supply requests in dispatch order (unreachable ones last). */
  readonly requests: readonly RankedRequest[];
  readonly enemies: readonly EnemyView[];
  readonly lastSeen: readonly LastSeenMarker[];
  /** Revealed mines with the odds of clearing them by FPV strike. */
  readonly mines: readonly MineView[];
  /** Marks of your units and trucks destroyed this wave (DESIGN.md 6.9). */
  readonly wrecks: readonly Readonly<Wreck>[];
  /**
   * Hexes your trucks used recently enough for sappers to mine them
   * (ascending; DESIGN.md 5.28).
   */
  readonly recentTruckHexes: readonly HexIndex[];
  /** Number of enemies of this wave that have not appeared yet (DESIGN.md 5.22). */
  readonly enemiesToArrive: number;
  readonly intel: WaveIntel;
  /** Danger memory per hex (the "Enemy memory" overlay). */
  readonly danger: readonly number[];
  /** Sensor coverage per hex: 0 none, 1 ground sensor, 2 UAV, 3 searched this turn. */
  readonly coverage: readonly Coverage[];
  readonly stats: Readonly<GameStats>;
  readonly rules: PlayerRules;
}

/** Builds the player's view of a state. */
export function view(state: GameState): PlayerView {
  const rules = rulesFor(state);
  const grid = getGrid(state.map.width, state.map.height);
  const truckCost = truckCostField(state, rules, grid);
  const routes = dijkstra(grid, state.map.warehouse, truckCost);
  const reachable = (hex: HexIndex): boolean => (routes.dist[hex] ?? Infinity) !== Infinity;

  const plans = missionPlans(state, rules, grid);
  const units: UnitView[] = state.units.map((u): UnitView => {
    const at = u.deploy === 'reserve' && u.destination !== null ? u.destination : u.hex;
    const extra = {
      reachable: reachable(at),
      servedBy: servingTruck(state, u.id),
      route: deployRoute(state, rules, grid, u, truckCost),
      rank: rankOf(rules, u),
      nextRank: nextRank(rules, u),
    };
    switch (u.kind) {
      case 'fpv':
        return { ...cloneJson(u), ...extra, streakBonus: streakBonus(rules, u) };
      case 'recon':
        return { ...cloneJson(u), ...extra, plan: plans.get(u.id) ?? { kind: 'none' } };
      case 'outpost':
        return { ...cloneJson(u), ...extra };
    }
  });

  const trucks: TruckView[] = state.trucks.map((t) => ({
    ...t,
    route: plannedRoute(state, rules, grid, t),
  }));

  const fpv = rules.units.fpv;
  // Only ready spots strike (DESIGN.md 6.6).
  const spots = state.units.filter((u): u is FpvSpot => u.kind === 'fpv' && isReady(u));
  /** FPV spots that can strike `hex` now, nearest first (none during planning). */
  const strikersOf = (hex: HexIndex): FpvSpot[] =>
    state.phase === 'wave'
      ? spots
          .filter(
            (s) =>
              s.stock > 0 &&
              s.launches < fpv.launchesPerTurn &&
              hexDistance(grid, s.hex, hex) <= fpv.range,
          )
          .sort(
            (a, b) => hexDistance(grid, a.hex, hex) - hexDistance(grid, b.hex, hex) || a.id - b.id,
          )
      : [];
  /** Shown strike odds on `hex`: the first striker's chance and every striker's. */
  const oddsOn = (hex: HexIndex, covered: boolean): StrikeOdds => {
    const strikers = strikersOf(hex);
    const strikerChances = strikers.map((s) =>
      fpvHitChance(state, rules, grid, s, hex, covered, true),
    );
    const terrain = state.map.terrain[hex] ?? 'field';
    return {
      strikeChance: strikerChances[0] ?? strikeChance(state, rules, grid, hex, covered, true),
      jammed: isJammed(state, rules, grid, hex, true),
      cover: covered && rules.terrain[terrain].cover > 0 ? terrain : null,
      strikers: strikers.map((s) => s.id),
      strikerChances,
    };
  };
  const enemies: EnemyView[] = state.enemies
    .filter((e) => e.detected)
    .map((e) => ({
      id: e.id,
      kind: e.kind,
      hex: e.hex,
      hp: e.hp,
      maxHp: rules.enemies[e.kind].maxHp,
      ...oddsOn(e.hex, !isAirborne(rules, e.kind)),
    }));

  const buildable = freeDestinations(state, rules, grid);

  const { waves: _waves, growth: _growth, spawning: _spawning, ...playerRules } = rules;
  const idle = state.trucks.filter((t) => t.status === 'idle').length;

  return {
    seed: state.seed,
    width: state.map.width,
    height: state.map.height,
    terrain: state.map.terrain,
    warehouse: state.map.warehouse,
    sectors: state.map.sectors,
    buildable,
    phase: state.phase,
    outcome: state.outcome,
    wave: state.wave,
    totalWaves: rules.growth === null ? rules.waves.length : null,
    mode: state.options.mode,
    canContinue: canContinue(state),
    turn: state.turn,
    supply: state.supply,
    supplyCap: rules.economy.supplyCap,
    income: rules.economy.incomePerTurn,
    warehouseHits: state.warehouseHits,
    warehouseMaxHits: rules.economy.warehouseHits,
    units,
    trucks,
    fleet: {
      trucks: state.trucks.length,
      onOrder: state.trucksOnOrder,
      max: rules.logistics.maxFleet,
      idle,
      truckCost: rules.logistics.truckCost,
      canBuy:
        state.phase !== 'over' &&
        fleetSize(state) < rules.logistics.maxFleet &&
        state.supply >= rules.logistics.truckCost,
    },
    holdConvoy: state.holdConvoy,
    requests: rankedRequests(state, rules, routes),
    enemies,
    lastSeen: lastSeenMarkers(state, rules),
    mines: state.mines
      .filter((m) => m.revealed)
      .map((m) => ({ hex: m.hex, ...oddsOn(m.hex, false) })),
    wrecks: cloneJson(state.wrecks),
    recentTruckHexes: recentTruckHexes(state, rules),
    enemiesToArrive: state.phase === 'wave' ? state.queue.length : 0,
    intel: cloneJson(state.intel),
    danger: [...state.danger],
    coverage: coverage(state, rules, grid),
    stats: { ...state.stats },
    rules: playerRules,
  };
}
