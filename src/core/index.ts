/**
 * Public API of the Kill Chain engine.
 *
 * The engine is pure and deterministic (DESIGN.md section 4). Clients talk to
 * it only through these functions:
 *
 * - {@link newGame}: create a game from a seed;
 * - {@link apply}: apply a player action, returning a new state and events;
 * - {@link legalActions} / {@link checkAction}: what can be done now;
 * - {@link view}: what the player may know (the hidden-information boundary);
 * - {@link visibleEvents}: the player-visible subset of an action's events;
 * - {@link serialize} / {@link deserialize}: saves;
 * - {@link replay} / {@link stateHash}: replays and desync checks.
 *
 * See docs/ARCHITECTURE.md for an overview.
 *
 * @module
 */
export { apply, checkAction, isWellFormedAction } from './actions.ts';
export type { Action, ActionType, ApplyResult, RejectReason } from './actions.ts';
export { visibleEvents } from './events.ts';
export type {
  EventOfType,
  GameEvent,
  GameEventType,
  MineRevealCause,
  RevealCause,
  SpotCause,
  TurnBackReason,
  UnitOrderKind,
} from './events.ts';
export { orderPending, travelTurns } from './deploy.ts';
export { firstMetKinds } from './waves.ts';
export { DEFAULT_OPTIONS, newGame } from './game.ts';
export {
  cubeToOffset,
  getGrid,
  hexCol,
  hexDistance,
  hexesWithin,
  hexIndex,
  hexRow,
  hexToOffset,
  inBounds,
  isHexIndex,
  neighbours,
  offsetDistance,
  offsetToCube,
} from './hex.ts';
export type { CubeCoord, Grid, HexIndex, OffsetCoord } from './hex.ts';
export type { Coverage, LastSeenMarker } from './knowledge.ts';
export { legalActions } from './legal.ts';
export type { MissionPlan } from './mission.ts';
export type { CargoKind, RankedRequest, SupplyRequest } from './logistics.ts';
export { ReplayError, canonicalJson, replay, stateHash } from './replay.ts';
export type { Seed } from './rng.ts';
export { isStanding } from './queries.ts';
export { chanceAgainst, ownChance, rankOf } from './experience.ts';
export type { Experienced } from './experience.ts';
export { findChance } from './scouting.ts';
export { groundSight } from './sight.ts';
export { canContinue, firstWaves, kindsInPlay, moveCost, rulesFor, waveDef } from './rules.ts';
export {
  MIGRATIONS,
  SaveError,
  deserialize,
  migrate,
  migrateV1ToV2,
  migrateV2ToV3,
  migrateV3ToV4,
  serialize,
} from './save.ts';
export type { Migration } from './save.ts';
export { STATE_VERSION } from './state.ts';
export { recallRechargeTurns } from './uav.ts';
export type {
  DeployStatus,
  Enemy,
  FpvSpot,
  GameMap,
  GameOptions,
  GameState,
  GameStats,
  Mine,
  Outcome,
  Outpost,
  Phase,
  PlayerUnit,
  QueuedEnemy,
  ReconWing,
  Truck,
  TruckStatus,
  UavOrder,
  UavOrderKind,
  UavState,
  UnitBase,
  WaveIntel,
  Wreck,
} from './state.ts';
export { hitChanceOn, isFiring, outpostHitChance, outpostRisk } from './combat.ts';
export { withCover } from './cover.ts';
export { view } from './view.ts';
export type {
  EnemyView,
  FleetView,
  FpvExtras,
  MineView,
  PlayerRules,
  PlayerView,
  StrikeOdds,
  TruckView,
  UnitDeployment,
  UnitExperience,
  UnitLogistics,
  UnitView,
} from './view.ts';
export {
  ATTACK_PLANS,
  BASE_RULES,
  GAME_MODES,
  modeRules,
  ENEMY_KINDS,
  SECTOR_IDS,
  SECTOR_NAMES,
  TERRAIN_IDS,
  MAP_LIMITS,
  MAP_SIZES,
  UNIT_KINDS,
  UNIT_RANKS,
  kindsIn,
} from '../data/index.ts';
export type {
  AttackPlan,
  EnemyDef,
  EnemyKind,
  CustomMapSize,
  GameMode,
  MapSize,
  MapSizeId,
  Rules,
  SectorId,
  TerrainDef,
  TerrainId,
  UnitDef,
  UnitKind,
  UnitRank,
} from '../data/index.ts';
