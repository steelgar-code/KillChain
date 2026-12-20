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
import type { EnemyKind, Rules, SectorId, TerrainId } from '../data/index.ts';
import { fpvHitChance, strikeChance, streakBonus } from './combat.ts';
import { getGrid, hexDistance, type HexIndex } from './hex.ts';
import {
  coverage,
  lastSeenMarkers,
  truckRoutesFromWarehouse,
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
import { isBuildableHex } from './map-gen.ts';
import { recentTruckHexes } from './mines.ts';
import { cloneJson } from './clone.ts';
import { incomePerTurn, isJammed } from './queries.ts';
import type { Seed } from './rng.ts';
import { rulesFor } from './rules.ts';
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
} from './state.ts';

/** Logistics status shared by every unit view (DESIGN.md 2.7). */
export interface UnitLogistics {
  /** A truck can currently reach the unit from the warehouse ("supplied"). */
  readonly reachable: boolean;
  /** Id of the truck on its way to this unit, or `null`. */
  readonly servedBy: number | null;
}

/** Extra view fields of an FPV spot. */
export interface FpvExtras {
  /**
   * Streak protection bonus the spot's next strike gets (0 or +0.15;
   * DESIGN.md 5.23). Already included in the strike odds of the view.
   */
  readonly streakBonus: number;
}

/** A player unit as the player sees it. */
export type UnitView =
  | (Readonly<FpvSpot> & UnitLogistics & FpvExtras)
  | (Readonly<ReconWing> & UnitLogistics)
  | (Readonly<Outpost> & UnitLogistics);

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
export type StrikeOdds = Pick<EnemyView, 'strikeChance' | 'jammed' | 'strikers' | 'strikerChances'>;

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
  /** FPV spots that can strike it now, nearest first. */
  readonly strikers: readonly number[];
  /** Shown hit chance of each striker (same order as `strikers`; DESIGN.md 5.23). */
  readonly strikerChances: readonly number[];
}

/** A revealed mine (DESIGN.md 5.28); hidden mines are never in the view. */
export interface MineView extends StrikeOdds {
  readonly hex: HexIndex;
}

/** A village and its raid status. */
export interface VillageView {
  readonly hex: HexIndex;
  /** Turns without income left; 0 = producing. */
  readonly raidedTurns: number;
}

/** Rules as the player sees them (the exact wave table is not shown). */
export type PlayerRules = Omit<Rules, 'waves' | 'spawning'>;

/** Everything the player may know about a game. */
export interface PlayerView {
  readonly seed: Seed;
  readonly width: number;
  readonly height: number;
  readonly terrain: readonly TerrainId[];
  readonly warehouse: HexIndex;
  readonly sectors: Readonly<Record<SectorId, readonly HexIndex[]>>;
  /** Hexes where a unit could be placed now (terrain, zone and occupancy; ignores cost). */
  readonly buildable: readonly HexIndex[];
  readonly phase: Phase;
  readonly outcome: Outcome | null;
  /** 1-based wave number (the upcoming one during planning). */
  readonly wave: number;
  readonly totalWaves: number;
  readonly turn: number;
  readonly supply: number;
  readonly supplyCap: number;
  /** Income per turn at the current raid status. */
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
  readonly villages: readonly VillageView[];
  /** Sensor coverage per hex: 0 none, 1 ground sensor, 2 UAV. */
  readonly coverage: readonly Coverage[];
  readonly stats: Readonly<GameStats>;
  readonly rules: PlayerRules;
}

/** Builds the player's view of a state. */
export function view(state: GameState): PlayerView {
  const rules = rulesFor(state);
  const grid = getGrid(state.map.width, state.map.height);
  const routes = truckRoutesFromWarehouse(state, rules, grid);
  const reachable = (hex: HexIndex): boolean => (routes.dist[hex] ?? Infinity) !== Infinity;

  const units: UnitView[] = state.units.map((u): UnitView => {
    const logistics = { reachable: reachable(u.hex), servedBy: servingTruck(state, u.id) };
    return u.kind === 'fpv'
      ? { ...cloneJson(u), ...logistics, streakBonus: streakBonus(rules, u) }
      : { ...cloneJson(u), ...logistics };
  });

  const trucks: TruckView[] = state.trucks.map((t) => ({
    ...t,
    route: plannedRoute(state, rules, grid, t),
  }));

  const fpv = rules.units.fpv;
  const spots = state.units.filter((u): u is FpvSpot => u.kind === 'fpv');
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
  const oddsOn = (hex: HexIndex): StrikeOdds => {
    const strikers = strikersOf(hex);
    const strikerChances = strikers.map((s) => fpvHitChance(state, rules, grid, s, hex, true));
    return {
      strikeChance: strikerChances[0] ?? strikeChance(state, rules, grid, hex, true),
      jammed: isJammed(state, rules, grid, hex, true),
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
      ...oddsOn(e.hex),
    }));

  const occupied = new Set(state.units.map((u) => u.hex));
  const buildable: HexIndex[] = [];
  const villages: VillageView[] = [];
  for (let h = 0; h < grid.size; h++) {
    if (!occupied.has(h) && isBuildableHex(state.map, rules, h)) {
      buildable.push(h);
    }
    const t = state.map.terrain[h];
    if (t !== undefined && rules.terrain[t].income > 0) {
      villages.push({ hex: h, raidedTurns: state.raided[h] ?? 0 });
    }
  }

  const { waves: _waves, spawning: _spawning, ...playerRules } = rules;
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
    totalWaves: rules.waves.length,
    turn: state.turn,
    supply: state.supply,
    supplyCap: rules.economy.supplyCap,
    income: incomePerTurn(state, rules),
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
    mines: state.mines.filter((m) => m.revealed).map((m) => ({ hex: m.hex, ...oddsOn(m.hex) })),
    recentTruckHexes: recentTruckHexes(state, rules),
    enemiesToArrive: state.phase === 'wave' ? state.queue.length : 0,
    intel: cloneJson(state.intel),
    danger: [...state.danger],
    villages,
    coverage: coverage(state, rules, grid),
    stats: { ...state.stats },
    rules: playerRules,
  };
}
