/**
 * Shapes of the tunable game data.
 *
 * Every number the rules use lives in a typed data module under `src/data/`
 * and is reached through a {@link Rules} object. The engine never reads the
 * data modules directly during play: it asks `rulesFor(state)`
 * (`src/core/rules.ts`), which is the single place where v1 upgrades and
 * difficulty settings will derive *effective* values from these base values.
 *
 * @module
 */

/** Terrain types of a map hex (original spec, "Map and terrain"). */
export type TerrainId = 'field' | 'forest' | 'ruins' | 'river' | 'ford' | 'village';

/**
 * How a unit moves: foot units and vehicles pay different terrain costs.
 * `air` (scout drones) flies: cost 1 everywhere, and the ground rules do not
 * apply to it (stacking, cover, pinning, bumps, overruns, ambushes;
 * DESIGN.md 5.27).
 */
export type MovementClass = 'foot' | 'vehicle' | 'air';

/**
 * How easily an enemy unit gives itself away (DESIGN.md 6.23): raiders and
 * armor are `loud` (and fast), all others `quiet`.
 */
export type Signature = 'quiet' | 'loud';

/** Chances to find one enemy unit, side by side (DESIGN.md 6.23). */
export interface SpotChances {
  /** A flying UAV over it, every turn. */
  readonly uav: number;
  /** An outpost next to it. */
  readonly near: number;
  /** An outpost or the warehouse 2 hexes away. */
  readonly far: number;
  /** An FPV scouting drone, with a last-seen marker of the unit in its area. */
  readonly scoutMarked: number;
  /** An FPV scouting drone without a marker. */
  readonly scout: number;
}

/** One row of the terrain table (original spec, "Map and terrain"). */
export interface TerrainDef {
  readonly id: TerrainId;
  /** Display name, e.g. "Open field". */
  readonly name: string;
  /** False for the river: nothing walks or drives through it. */
  readonly passable: boolean;
  /** Move cost per movement class; `null` when impassable. */
  readonly moveCost: Readonly<Record<MovementClass, number | null>>;
  /** Chances to find an enemy unit standing here, by how it gives itself away. */
  readonly spot: Readonly<Record<Signature, SpotChances>>;
  /** Points this terrain takes from every hit roll against a unit on it (DESIGN.md 6.23). */
  readonly cover: number;
  /** An outpost does not see past it to the second hex (forest; DESIGN.md 6.23). */
  readonly blocksSight: boolean;
  /** Whether the player may build here (rows and zones are checked separately). */
  readonly buildable: boolean;
}

/** Kinds of buildable player units. v1 adds `decoy`. */
export type UnitKind = 'fpv' | 'recon' | 'outpost';

/** Fields shared by every player unit definition. */
export interface UnitDefBase {
  readonly kind: UnitKind;
  /** Display name, e.g. "FPV spot". */
  readonly name: string;
  /** Supply cost to place the unit. */
  readonly cost: number;
  /**
   * True for support units that die to the first enemy entering their hex
   * (the enemy keeps moving). False for units that block the hex (outposts).
   * Every unit is overrunnable while it travels (DESIGN.md 6.6).
   */
  readonly overrunnable: boolean;
  /**
   * Move points per turn while the unit travels to its destination (no
   * bank; vehicle terrain costs and truck routing; DESIGN.md 6.6).
   */
  readonly travelMovePoints: number;
}

/** FPV drone launch spot (original spec, "FPV spot"). */
export interface FpvDef extends UnitDefBase {
  readonly kind: 'fpv';
  /** Drones in stock when placed. */
  readonly startStock: number;
  /** Maximum drones in stock. */
  readonly maxStock: number;
  /** Strike range in hexes. */
  readonly range: number;
  /** Launches allowed per turn. */
  readonly launchesPerTurn: number;
  /** Hit chance without jamming. */
  readonly hitChance: number;
  /** Hit chance when an EW truck jams the target. */
  readonly jammedHitChance: number;
  /** Damage of one hit. */
  readonly damage: number;
  /** A scouting drone searches its hex and those within this range (DESIGN.md 6.24). */
  readonly scoutRadius: number;
  /** Streak protection for strikes from this spot (DESIGN.md 5.23). */
  readonly streakProtection: StreakProtection;
}

/**
 * FPV streak protection (original spec, "Turn resolution order", (v1)): after
 * `duds` duds in a row from the same spot, its strikes get `bonus` extra hit
 * chance, never above `maxChance`, until one of them hits (DESIGN.md 5.23).
 */
export interface StreakProtection {
  /** Duds in a row that trigger the bonus. */
  readonly duds: number;
  /** Added to the hit chance while the streak lasts. */
  readonly bonus: number;
  /** The bonus never lifts a chance above this. */
  readonly maxChance: number;
}

/** Recon wing operating one UAV (original spec, "Recon wing"). */
export interface ReconDef extends UnitDefBase {
  readonly kind: 'recon';
  /** Maximum distance from the wing to the loiter centre. */
  readonly uavRange: number;
  /** Hexes around the loiter centre the UAV observes. */
  readonly loiterRadius: number;
  /** Most points a mission can have (DESIGN.md 6.15). */
  readonly missionPoints: number;
  /** Turns of flight per launch. */
  readonly flightTurns: number;
  /** Recharge turns after the battery runs out. */
  readonly rechargeTurns: number;
  /** Early recall: recharge = max(min, base - floor(turnsLeft / divisor)). */
  readonly recallRecharge: {
    readonly base: number;
    readonly divisor: number;
    readonly min: number;
  };
  /** Crates a truck must deliver to replace a lost UAV (DESIGN.md 2.2). */
  readonly replacementCrates: number;
}

/** Hidden outpost: the only unit that can stop an enemy (original spec). */
export interface OutpostDef extends UnitDefBase {
  readonly kind: 'outpost';
  readonly maxHp: number;
  /** Chance to deal 1 damage to a non-armored enemy. */
  readonly hitChance: number;
  /** Chance to deal 1 damage to an armored enemy. */
  readonly armoredHitChance: number;
  /** Added to the hit chance of a hidden outpost's surprise attack (DESIGN.md 6.10). */
  readonly surpriseBonus: number;
  readonly damage: number;
}

/** All player unit definitions, keyed by kind. */
export interface UnitDefs {
  readonly fpv: FpvDef;
  readonly recon: ReconDef;
  readonly outpost: OutpostDef;
}

/** Any player unit definition. */
export type UnitDef = UnitDefs[UnitKind];

/** Kinds of enemy units. v1 adds `scout` (M3a) and `sapper`. */
export type EnemyKind = 'infantry' | 'raider' | 'armor' | 'aa' | 'ew' | 'scout' | 'sapper';

/** Things an enemy can hunt instead of heading for the warehouse. */
export type HuntTarget = 'fpv' | 'recon' | 'truck' | 'revealedOutpost';

/** Player units a scout flies over (static ones only; DESIGN.md 5.27). */
export type SweepTarget = 'fpv' | 'recon';

/**
 * Where an enemy wants to go (original spec, "Enemy units", Goal column, and
 * "(v1) improvements"; DESIGN.md 2.7 and 3). Every goal falls back to the
 * warehouse when it has nothing to go for.
 *
 * - `warehouse`: for the warehouse; with `lockOn`, it goes for a player unit
 *   of the `targets` kinds that is within `range` steps and costs at most
 *   `maxDetour` extra steps, and keeps to it until the unit is gone, more
 *   than `letGo` hexes away or out of reach (infantry; DESIGN.md 6.10).
 * - `hunt`: the nearest target of the listed kinds within `range` hexes.
 * - `escort`: the nearest enemy of a `leaders` kind within `range` steps that
 *   has no escort of the same kind yet, keeping within `followDistance` hexes
 *   of it until it is destroyed (DESIGN.md 5.24, 6.10).
 * - `sweep` (scout): fly over every player unit of the `targets` kinds,
 *   nearest first, then over the warehouse, then leave the map through the
 *   nearest spawn hex (DESIGN.md 5.27). It never ends at the warehouse.
 */
export type EnemyGoal =
  | {
      readonly kind: 'warehouse';
      readonly lockOn?: {
        readonly targets: readonly ('fpv' | 'recon')[];
        readonly range: number;
        readonly maxDetour: number;
        readonly letGo: number;
      };
    }
  | { readonly kind: 'hunt'; readonly targets: readonly HuntTarget[]; readonly range: number }
  | {
      readonly kind: 'escort';
      readonly leaders: readonly EnemyKind[];
      readonly range: number;
      readonly followDistance: number;
      /** Of several leaders in range it chooses one of this kind (DESIGN.md 6.29). */
      readonly prefers?: EnemyKind;
    }
  | { readonly kind: 'sweep'; readonly targets: readonly SweepTarget[] }
  | {
      /**
       * Sapper (DESIGN.md section 3, 5.28): while carrying mines, the nearest
       * hex within `range` that a truck entered in the last `recentTurns`
       * turns; else the warehouse.
       */
      readonly kind: 'truckRoutes';
      readonly range: number;
      readonly recentTurns: number;
    };

/** Anti-air ability (AA team). */
export interface AntiAirSpec {
  /** Range from the AA team to a UAV's loiter centre. */
  readonly range: number;
  /** Chance per AA team per turn to down a UAV. */
  readonly chance: number;
}

/** Jamming ability (EW truck). Effects are in FPV and sensor rules. */
export interface JammerSpec {
  /** Hexes from the jammer within which targets count as jammed. */
  readonly range: number;
}

/**
 * Revealing ability (scout drone; spec, "Detection and fog of war", (v1)):
 * every outpost within `radius` of a hex the enemy enters (or spawns on) is
 * revealed to the enemy, as if it had fired.
 */
export interface RevealerSpec {
  readonly radius: number;
}

/**
 * Mine-laying ability (sapper; DESIGN.md section 3, 5.28): the enemy spawns
 * carrying `mines` mines and plants at most one per turn on a recent truck
 * route.
 */
export interface MinelayerSpec {
  readonly mines: number;
}

/** Path preference: hexes of other terrain cost extra (infantry). */
export interface TerrainPreference {
  readonly preferred: readonly TerrainId[];
  readonly penalty: number;
}

/** One row of the enemy table (original spec, "Enemy units"). */
export interface EnemyDef {
  readonly kind: EnemyKind;
  readonly name: string;
  /** Map letter. */
  readonly letter: string;
  readonly maxHp: number;
  /** Move points gained per turn. */
  readonly movePoints: number;
  /** Damage of a hit on an adjacent firing outpost (0: it does not attack). */
  readonly damage: number;
  /** Chance that its attack on an outpost hits, once per turn (DESIGN.md 6.12). */
  readonly hitChance: number;
  /**
   * Support only (AA team, EW truck, scout drone): it does not keep a wave
   * going on its own (DESIGN.md 6.14).
   */
  readonly support: boolean;
  readonly movement: MovementClass;
  /** How easily it is found (DESIGN.md 6.23). */
  readonly signature: Signature;
  /** Weight of danger memory in the path cost. */
  readonly dangerWeight: number;
  readonly goal: EnemyGoal;
  /** Armored enemies are hit by outposts at the armored chance. */
  readonly armored: boolean;
  /** Whether revealed outposts add the avoid cost to this enemy's paths. */
  readonly avoidsRevealedOutposts: boolean;
  readonly terrainPreference: TerrainPreference | null;
  readonly antiAir: AntiAirSpec | null;
  readonly jammer: JammerSpec | null;
  readonly revealer: RevealerSpec | null;
  /** Mine-laying ability, or `null`. */
  readonly minelayer: MinelayerSpec | null;
  /** Player-facing one-line description. */
  readonly description: string;
}

/** Supply pool and economy (original spec, "Supply and economy"). */
export interface EconomyRules {
  readonly startSupply: number;
  readonly supplyCap: number;
  /**
   * Supply added at the upkeep of every wave turn (DESIGN.md 6.1: no village
   * income any more; turn 1 has no upkeep, DESIGN.md 5.1).
   */
  readonly incomePerTurn: number;
  /** Supply added when a wave is cleared. */
  readonly waveBonus: number;
  /** Hits the warehouse can take. */
  readonly warehouseHits: number;
  /**
   * A cleared wave restocks everything instead of paying the bonus: supply,
   * drones and lost UAVs (survival; DESIGN.md 6.29).
   */
  readonly restock: boolean;
}

/** Truck fleet (DESIGN.md section 2). */
export interface LogisticsRules {
  readonly startTrucks: number;
  readonly truckCost: number;
  readonly maxFleet: number;
  /** Crates one truck carries. */
  readonly truckCapacity: number;
  /** Supply paid per crate when a truck loads. */
  readonly crateCost: number;
  /** Drones one crate holds. */
  readonly dronesPerCrate: number;
  /** Move points per turn (no bank). */
  readonly truckMovePoints: number;
  /** Extra route cost of a hex adjacent to a detected enemy. */
  readonly enemyAdjacentPenalty: number;
  /** Extra route cost of a hex holding a last-seen marker. */
  readonly lastSeenPenalty: number;
}

/** Ground sensors (outposts and warehouse) and jamming (original spec, "Detection"). */
export interface SensorRules {
  /**
   * The warehouse always spots enemy units within this range, and a firing
   * outpost the ground units it fights there. A quiet outpost rolls the
   * terrain's `near` chance (DESIGN.md 6.23).
   */
  readonly groundSureRange: number;
  /** Ground sensors roll (terrain `far` chance) up to this range. */
  readonly groundRange: number;
  /** Multiplier on every rolled detection chance when the enemy is jammed. */
  readonly jammedDetectionMultiplier: number;
  /**
   * An enemy unit in sight since the last turn is watched: every chance that a
   * sensor misses it is multiplied by this (DESIGN.md 6.21).
   */
  readonly watchedLossMultiplier: number;
  /** Turns a last-seen marker stays after an enemy drops out of view. */
  readonly lastSeenTurns: number;
}

/** How cover works (DESIGN.md 6.23); the points per terrain are in the terrain table. */
export interface CoverRules {
  /** A hit chance of this or less loses only a part of the terrain's points. */
  readonly lowChance: number;
  /** That part. */
  readonly lowFactor: number;
}

/** How experienced a game unit is (DESIGN.md 6.32). */
export type UnitRank = 'newbie' | 'trained' | 'veteran' | 'elite';

/** What a rank changes against a Veteran, whose chances the other tables hold. */
export interface RankDef {
  /** Multiplies the chances of the rolls the unit makes itself. */
  readonly own: number;
  /** Multiplies the chances of the rolls against the unit. */
  readonly against: number;
  /** Chance that a UAV is lost when it lands or is recalled. */
  readonly accident: number;
}

/** Unit experience (DESIGN.md 6.32). */
export interface ExperienceRules {
  readonly ranks: Readonly<Record<UnitRank, RankDef>>;
  /** A rank never raises a chance above this. */
  readonly maxChance: number;
  /** Experience each rank takes, per kind of unit. */
  readonly thresholds: Readonly<Record<UnitKind, Readonly<Record<UnitRank, number>>>>;
  /** Rank of a new unit: placed before wave 1 begins, or bought later. */
  readonly startRank: { readonly beforeWave1: UnitRank; readonly later: UnitRank };
  /** Experience gained by one turn of each kind. */
  readonly gain: {
    /** FPV: a turn with a launch, at a target or to search. */
    readonly launchTurn: number;
    /** FPV: a turn in position without a launch (never on top of `launchTurn`). */
    readonly quietTurn: number;
    /** Recon wing: a turn with the UAV in the air. */
    readonly airTurn: number;
    /** Outpost: a turn in position. */
    readonly watchTurn: number;
    /** Outpost: a turn it fires or is fired at (on top of `watchTurn`). */
    readonly fight: number;
  };
}

/** Enemy movement and memory (original spec, "Enemy AI and pathfinding"). */
export interface AiRules {
  /** Danger added at distance 0, 1, 2, ... from a killed enemy. */
  readonly dangerOnKill: readonly number[];
  /** Danger is multiplied by this when a wave is cleared. */
  readonly dangerDecay: number;
  /** Path cost added per revealed outpost within `revealedOutpostAvoidRange`. */
  readonly revealedOutpostAvoid: number;
  readonly revealedOutpostAvoidRange: number;
  /** Move-point bank cap = move points + this. */
  readonly bankExtra: number;
  readonly maxStepsPerTurn: number;
  /** Ground enemies per hex, and how many of them may be armor (DESIGN.md 6.26). */
  readonly maxEnemiesPerHex: number;
  readonly maxArmorPerHex: number;
  /**
   * Lane spread (original spec, "(v1) improvements"; DESIGN.md 5.25): path
   * cost added to a hex per enemy that already planned its route through it
   * this turn, so a wave splits across lanes.
   */
  readonly laneSpreadCost: number;
  /** The march far from the player (DESIGN.md 6.30). */
  readonly march: MarchRules;
}

/**
 * The march (DESIGN.md 6.30), only on maps deeper than the standard one: a
 * ground enemy the player has not spotted yet, farther away than both
 * distances and outside every UAV's area, moves faster than usual.
 */
export interface MarchRules {
  /** Nobody marches on a map with no spawn hex farther than this from the warehouse. */
  readonly mapDepth: number;
  /** Move points per turn on the march; flying units do not march. */
  readonly movePoints: number;
  /** It ends within this many hexes of the warehouse, */
  readonly fromWarehouse: number;
  /** and within this many of a game unit or a truck on the road. */
  readonly fromUnits: number;
}

/** How a wave's raiders are timed against the rest (DESIGN.md 6.30). */
export type AttackPlan = 'raid' | 'assault' | 'breakthrough';

/** A difficulty level of the campaign, or survival (DESIGN.md 6.29). */
export type GameMode = 'easy' | 'normal' | 'hard' | 'survival';

/** One wave's composition. */
export interface WaveDef {
  readonly composition: Readonly<Partial<Record<EnemyKind, number>>>;
  /** Short designer note ("New threat" column). */
  readonly note: string;
  /**
   * Fixed number of attack sectors (original spec "(v1) Campaign": wave 10
   * attacks from 3). Omitted: 1 or 2 sectors, per
   * {@link SpawnRules.twoSectorChance}.
   */
  readonly sectors?: number;
  /**
   * Most enemies that appear in the wave's first turn (DESIGN.md 6.11).
   * Omitted: as in every later turn.
   */
  readonly firstTurnSpawns?: number;
  /** Most enemies that appear in a turn. Omitted: {@link SpawnRules.maxSpawnsPerTurn}. */
  readonly spawnsPerTurn?: number;
}

/**
 * How waves grow after the planned ones, without end (survival; DESIGN.md
 * 6.29): every wave is the one before plus the next step, from the first step
 * again after the last.
 */
export interface WaveGrowth {
  readonly steps: readonly WaveDef['composition'][];
  /** One more enemy unit may appear per turn after this many waves ... */
  readonly fasterEvery: number;
  /** ... up to this many. */
  readonly maxSpawnsPerTurn: number;
  /** Waves of at least this many enemy units attack from three sectors. */
  readonly threeSectorsFrom: number;
}

/** Spawning rules (original spec, "Waves, intel and progression"). */
export interface SpawnRules {
  readonly maxSpawnsPerTurn: number;
  /** Chance that a wave uses 2 sectors instead of 1. */
  readonly twoSectorChance: number;
  /**
   * From this wave on every armor unit appears together with an AA team or an
   * EW truck that follows it (DESIGN.md 6.29); `null`: never.
   */
  readonly escortsFromWave: number | null;
  /** Timing of the attack plans (DESIGN.md 6.30). */
  readonly plans: {
    /** Hexes from the warehouse where the player's front is assumed. */
    readonly front: number;
    /** Extra turns raiders stay behind in a breakthrough. */
    readonly trail: number;
  };
}

/** Intel rules (original spec, "Intel"). */
export interface IntelRules {
  /** Estimated count = real count + uniform integer in [-countError, +countError]. */
  readonly countError: number;
  readonly minEstimate: number;
  /** Chance of a false second sector when the wave uses one sector. */
  readonly falseSectorChance: number;
  /** Chance that intel names a wrong attack plan (DESIGN.md 6.30). */
  readonly falsePlanChance: number;
}

/**
 * The complete, effective rule set of a game. Obtain it with
 * `rulesFor(state)`; never mutate it.
 */
export interface Rules {
  readonly terrain: Readonly<Record<TerrainId, TerrainDef>>;
  readonly units: UnitDefs;
  readonly enemies: Readonly<Record<EnemyKind, EnemyDef>>;
  readonly economy: EconomyRules;
  readonly logistics: LogisticsRules;
  readonly sensors: SensorRules;
  readonly cover: CoverRules;
  readonly experience: ExperienceRules;
  readonly ai: AiRules;
  readonly waves: readonly WaveDef[];
  /** How the waves go on after the planned ones; `null`: the last one wins the game. */
  readonly growth: WaveGrowth | null;
  readonly spawning: SpawnRules;
  readonly intel: IntelRules;
}
