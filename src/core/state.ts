/**
 * The game state model.
 *
 * A {@link GameState} is a plain JSON-serializable object holding *everything*
 * about a game, including hidden information (undetected enemies, the spawn
 * queue) and the random generator state. The engine treats it as immutable:
 * `apply` returns a new state. Clients must not read it directly; they use
 * `view(state)`, which exposes only what the player may know.
 *
 * Conventions:
 * - Positions are {@link HexIndex} values (`row * width + col`).
 * - Ids of units, trucks and enemies come from one counter (`nextId`), so they
 *   are unique within a game and increase in creation order. Enemy list order
 *   is spawn order.
 * - `wave` is 1-based: during planning it is the upcoming wave.
 *
 * @module
 */
import type { EnemyKind, MapSizeId, SectorId, TerrainId, UnitKind } from '../data/index.ts';
import type { HexIndex } from './hex.ts';
import type { Seed } from './rng.ts';

/**
 * Version of the state shape; bump it and add a migration in `save.ts` on
 * change. Version 2 (M3a) added FPV dud streaks, mines, truck traffic and
 * per-enemy sapper / scout state. Version 3 (Slice 2) removed village raids
 * and added standing UAV orders on recon wings.
 */
export const STATE_VERSION = 3;

/** Options a game is created with. */
export interface GameOptions {
  /** Map size preset. */
  readonly mapSize: MapSizeId;
}

/** Game phases (original spec, "Core loop and turn structure"). */
export type Phase = 'planning' | 'wave' | 'over';

/** How a finished game ended. */
export type Outcome = 'victory' | 'defeat';

/**
 * The generated map. It never changes during a game, so states share one
 * frozen instance.
 */
export interface GameMap {
  readonly width: number;
  readonly height: number;
  /** Terrain per hex. */
  readonly terrain: readonly TerrainId[];
  readonly warehouse: HexIndex;
  /** Spawn hexes per sector (river hexes excluded). */
  readonly sectors: Readonly<Record<SectorId, readonly HexIndex[]>>;
  /** The player builds only on rows >= this. */
  readonly buildMinRow: number;
}

/** UAV of a recon wing (original spec, "Recon wing" states). */
export type UavState =
  | { readonly status: 'ready' }
  | {
      readonly status: 'flying';
      /** Loiter centre. */
      readonly center: HexIndex;
      /** Turns of battery left. */
      readonly turnsLeft: number;
    }
  | { readonly status: 'recharging'; readonly turnsLeft: number }
  | {
      readonly status: 'lost';
      /** The player ordered a replacement (DESIGN.md 2.3): a truck request exists. */
      readonly ordered: boolean;
    };

/** FPV drone launch spot. */
export interface FpvSpot {
  readonly id: number;
  readonly kind: 'fpv';
  readonly hex: HexIndex;
  /** Drones in stock. */
  stock: number;
  /** Launches made this turn. */
  launches: number;
  /** Served first by trucks (DESIGN.md 2.3). */
  priority: boolean;
  /**
   * Duds in a row since this spot's last hit; streak protection applies from
   * `streakProtection.duds` on (DESIGN.md 5.23).
   */
  dudStreak: number;
}

/** Kinds of standing UAV orders (DESIGN.md 6.3). */
export type UavOrderKind = 'launch' | 'retask' | 'recall';

/**
 * A standing UAV order of a recon wing (DESIGN.md 6.3): carried out at the
 * start of the next enemy turn (or when the wave starts, for an order given
 * in planning). `hex` is the new loiter centre; `null` for a recall.
 */
export type UavOrder =
  | { readonly kind: 'launch' | 'retask'; readonly hex: HexIndex }
  | { readonly kind: 'recall'; readonly hex: null };

/** Recon wing with its UAV. */
export interface ReconWing {
  readonly id: number;
  readonly kind: 'recon';
  readonly hex: HexIndex;
  uav: UavState;
  /** The standing UAV order, or `null` (one per wing; DESIGN.md 6.3). */
  order: UavOrder | null;
  /** Served first by trucks (DESIGN.md 2.3). */
  priority: boolean;
}

/** Hidden outpost. */
export interface Outpost {
  readonly id: number;
  readonly kind: 'outpost';
  readonly hex: HexIndex;
  hp: number;
  /** Hold fire: does not attack or pin, stays hidden. */
  holdFire: boolean;
  /** Known to the enemy (it fired or was bumped into); permanent. */
  revealed: boolean;
}

/** Any player unit; discriminated by `kind`. */
export type PlayerUnit = FpvSpot | ReconWing | Outpost;

/** Narrows {@link PlayerUnit} by kind. */
export type UnitOfKind<K extends UnitKind> = Extract<PlayerUnit, { kind: K }>;

/**
 * Truck status (DESIGN.md 2.3 and 2.4):
 * - `idle`: at the warehouse, empty, can be dispatched;
 * - `outbound`: carrying crates to `targetUnitId`;
 * - `returning`: driving back to the warehouse, possibly with surplus crates.
 */
export type TruckStatus = 'idle' | 'outbound' | 'returning';

/** One supply truck. */
export interface Truck {
  readonly id: number;
  hex: HexIndex;
  status: TruckStatus;
  /** The unit being served while outbound, else `null`. */
  targetUnitId: number | null;
  /** Crates on board (already paid for). */
  cargo: number;
}

/** An enemy on the map. */
export interface Enemy {
  readonly id: number;
  readonly kind: EnemyKind;
  hex: HexIndex;
  hp: number;
  /** Move-point bank (original spec, "Movement rules"). */
  bank: number;
  /** Visible to the player this turn. */
  detected: boolean;
  /** Where the player last saw it, or `null` if never seen. */
  lastSeenHex: HexIndex | null;
  /** Turn of that sighting, or `null`. */
  lastSeenTurn: number | null;
  /**
   * Scouts: target hexes already flown over this wave (player units and the
   * warehouse; DESIGN.md 5.27). Empty for every other kind.
   */
  swept: HexIndex[];
  /** Sappers: mines still carried (DESIGN.md 5.28). 0 for every other kind. */
  mines: number;
}

/**
 * A mine planted by a sapper (DESIGN.md section 3 and 5.28). At most one per
 * hex. Hidden mines are never shown to the player.
 */
export interface Mine {
  readonly hex: HexIndex;
  /** Detected by a sensor; permanent. Revealed mines block truck routes. */
  revealed: boolean;
}

/** An enemy waiting in the spawn queue. */
export interface QueuedEnemy {
  readonly kind: EnemyKind;
  readonly sector: SectorId;
}

/** Wave intel shown during planning (original spec, "Intel"). */
export interface WaveIntel {
  readonly wave: number;
  /** Real count +-1, at least 2. */
  readonly estimatedCount: number;
  /** Enemy kinds present, in table order. */
  readonly kinds: readonly EnemyKind[];
  /** Likely approach sectors (may include a false one), in table order. */
  readonly sectors: readonly SectorId[];
}

/** Running totals, useful for the end screen and the simulator. */
export interface GameStats {
  kills: number;
  strikes: number;
  duds: number;
  dronesDelivered: number;
  /** Supply that would have exceeded the cap and was lost. */
  supplyWasted: number;
  unitsLost: number;
  trucksLost: number;
  /** Revealed mines cleared by FPV strikes (DESIGN.md 5.28). */
  minesCleared: number;
}

/** The complete state of one game. */
export interface GameState {
  readonly version: number;
  /** The seed as given to `newGame`. */
  readonly seed: Seed;
  readonly options: GameOptions;
  /** Random generator state (mulberry32). */
  rng: number;
  readonly map: GameMap;
  phase: Phase;
  outcome: Outcome | null;
  /** 1-based wave number; the upcoming wave during planning. */
  wave: number;
  /** Turn within the wave; 0 during planning. */
  turn: number;
  supply: number;
  /** Hits the warehouse can still take. */
  warehouseHits: number;
  /** Next id for units, trucks and enemies. */
  nextId: number;
  units: PlayerUnit[];
  trucks: Truck[];
  /** Trucks bought during a wave, joining the fleet at the next upkeep. */
  trucksOnOrder: number;
  /** Hold convoy: no new dispatches (DESIGN.md 2.3). */
  holdConvoy: boolean;
  /** Enemies on the map, in spawn order. */
  enemies: Enemy[];
  /** Enemies still to spawn this wave, in spawn order. */
  queue: QueuedEnemy[];
  intel: WaveIntel;
  /** Enemy danger memory per hex. */
  danger: number[];
  /** Mines on the map, in planting order (DESIGN.md 5.28). */
  mines: Mine[];
  /**
   * Per hex, the wave turn a truck last entered it (0: not this wave; the
   * warehouse is never stamped). Sappers mine recent truck routes
   * (DESIGN.md 5.28). Reset when a wave is cleared.
   */
  truckTraffic: number[];
  stats: GameStats;
}
