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
import type {
  AttackPlan,
  EnemyKind,
  GameMode,
  MapSize,
  SectorId,
  TerrainId,
  UnitKind,
} from '../data/index.ts';
import type { HexIndex } from './hex.ts';
import type { Seed } from './rng.ts';

/**
 * Version of the state shape; bump it and add a migration in `save.ts` on
 * change. Version 2 (M3a) added FPV dud streaks, mines, truck traffic and
 * per-enemy sapper / scout state. Version 3 (Slice 2) removed village raids
 * and added standing UAV orders on recon wings. Version 4 (Slice 2b) added
 * the deployment status and destination of every unit (DESIGN.md 6.6).
 * Version 5 added the auto-order setting and the supply wait flag of recon
 * wings (DESIGN.md 6.9). Version 7 added custom map sizes, enemy targets,
 * wreck marks and the surprise attack flag of outposts (DESIGN.md 6.14).
 * Version 8 added UAV missions (DESIGN.md 6.15). Version 9 dropped the
 * auto-order setting: a lost UAV is always ordered again (DESIGN.md 6.15).
 * Version 12 added the game mode and endless waves (DESIGN.md 6.29).
 * Version 14 added the experience of game units (DESIGN.md 6.32), version 15
 * changed its scale for FPV spots.
 */
export const STATE_VERSION = 15;

/** Options a game is created with. */
export interface GameOptions {
  /** Map size: a preset or a custom size (DESIGN.md 6.14). */
  readonly mapSize: MapSize;
  /** Difficulty level, or survival (DESIGN.md 6.29). */
  readonly mode: GameMode;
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

/**
 * Where a game unit is in its deployment (DESIGN.md 6.6 and 5.35):
 * - `reserve`: a new unit ordered in planning; it waits at the warehouse and
 *   sets off when the wave starts (planning only);
 * - `ready`: on its hex and acting;
 * - `packing`: ordered to move or back to base; idle on its hex for the
 *   first turn of the wave, then it travels;
 * - `travelling`: on the road to its destination, like a truck;
 * - `diggingIn`: arrived; idle on its new hex until the next turn's upkeep.
 *
 * Only a ready unit acts (detection, strikes, UAV launches, outpost combat,
 * supply requests).
 */
export type DeployStatus = 'reserve' | 'ready' | 'packing' | 'travelling' | 'diggingIn';

/** Fields shared by every game unit. */
export interface UnitBase {
  readonly id: number;
  /**
   * Where the unit is: its own hex, the hex it is travelling through, or the
   * warehouse while it waits in reserve.
   */
  hex: HexIndex;
  /** Deployment status (DESIGN.md 6.6). */
  deploy: DeployStatus;
  /**
   * Where the unit's deployment order sends it: a hex, the warehouse for a
   * return to base, or `null` without an order. Always set while in reserve,
   * packing or travelling; `null` while digging in.
   */
  destination: HexIndex | null;
  /** Experience, in halves; it sets the unit's rank (DESIGN.md 6.32). */
  xp: number;
}

/** FPV drone launch spot. */
export interface FpvSpot extends UnitBase {
  readonly kind: 'fpv';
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
  /**
   * The hex around which a drone searched this turn, else `null`. The player
   * sees that area until the turn ends (DESIGN.md 6.24).
   */
  searched: HexIndex | null;
}

/** Kinds of standing UAV orders (DESIGN.md 6.3). */
export type UavOrderKind = 'launch' | 'mission' | 'retask' | 'follow' | 'recall';

/**
 * A standing UAV order of a recon wing (DESIGN.md 6.3): carried out at the
 * start of the next enemy turn (or when the wave starts, for an order given
 * in planning). `hex` is the new loiter centre; `null` for a recall. A
 * `mission` order launches the UAV on the wing's mission (DESIGN.md 6.15), a
 * `follow` order launches or moves it to follow an enemy unit (6.27).
 */
export type UavOrder =
  | { readonly kind: 'launch' | 'mission' | 'retask'; readonly hex: HexIndex }
  | {
      readonly kind: 'follow';
      readonly hex: HexIndex;
      readonly enemyId: number;
      readonly enemyKind: EnemyKind;
    }
  | {
      readonly kind: 'recall';
      readonly hex: null;
      /** Ordering it switched Auto-launch off; dropping the order switches it on again. */
      readonly wasAuto?: true;
    };

/** The enemy unit a UAV follows (DESIGN.md 6.27). */
export interface UavTarget {
  readonly enemyId: number;
  readonly enemyKind: EnemyKind;
  /** Where it was last seen. */
  readonly hex: HexIndex;
  /** It is out of sight: the UAV searches that hex for one more turn. */
  readonly lost: boolean;
}

/** Recon wing with its UAV. */
export interface ReconWing extends UnitBase {
  readonly kind: 'recon';
  uav: UavState;
  /** The standing UAV order, or `null` (one per wing; DESIGN.md 6.3). */
  order: UavOrder | null;
  /** Served first by trucks (DESIGN.md 2.3). */
  priority: boolean;
  /**
   * The wing's replacement request is waiting because the pool could not pay
   * for its crates when a truck would load; cleared when a truck loads for
   * it. The `uavOrderWaiting` event marks each time the wait starts.
   */
  supplyWait: boolean;
  /** The mission: points the UAV rotates between, in order (DESIGN.md 6.15). */
  mission: HexIndex[];
  /**
   * Launch: Auto (`true`: a ready UAV launches on its mission by itself) or
   * By hand. On by default; off once the UAV is shot down (DESIGN.md 6.15).
   */
  autoLaunch: boolean;
  /** On contact: follow the enemy unit (`true`, the default) or fly on (DESIGN.md 6.27). */
  watchContacts: boolean;
  /** This flight: the mission point the UAV went to last, or `null`. */
  lastPoint: HexIndex | null;
  /** This flight: the player put the mission on hold or steered the UAV by hand. */
  paused: boolean;
  /** This flight: the enemy unit the UAV follows (the player was told), or `null`. */
  follow: UavTarget | null;
  /** This flight: enemy units the player told the UAV to fly on from. */
  passed: number[];
}

/** Hidden outpost. */
export interface Outpost extends UnitBase {
  readonly kind: 'outpost';
  hp: number;
  /** Hold fire: does not attack or pin, stays hidden. */
  holdFire: boolean;
  /** Known to the enemy (it fired or was found); until it moves to a new hex. */
  revealed: boolean;
  /**
   * It made its surprise attack this turn, so it does not fire again in this
   * turn's outpost combat (DESIGN.md 6.10).
   */
  attacked: boolean;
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
  /**
   * What it keeps to: an escort's leader (enemy id) or the player unit an
   * infantry unit goes for (unit id); `null` for none (DESIGN.md 6.10).
   */
  targetId: number | null;
}

/**
 * The mark of a player unit or truck destroyed this wave (DESIGN.md 6.9). At
 * most one per hex: the latest.
 */
export interface Wreck {
  readonly hex: HexIndex;
  readonly kind: UnitKind | 'truck';
  /** Destroyed since the player last pressed End turn: drawn burning. */
  fresh: boolean;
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
  /** It appears together with the armor unit before it and follows it (DESIGN.md 6.29). */
  readonly escort?: true;
  /** Held back by the attack plan until this wave turn (DESIGN.md 6.30). */
  readonly turn?: number;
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
  /**
   * The likely attack plan (may be a false one; DESIGN.md 6.30), or `null` if
   * the wave has none.
   */
  readonly plan: AttackPlan | null;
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
  /** The waves never end: survival, or a won Hard game that goes on (DESIGN.md 6.29). */
  endless: boolean;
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
  /** Marks of units and trucks destroyed this wave, oldest first. */
  wrecks: Wreck[];
  stats: GameStats;
}
