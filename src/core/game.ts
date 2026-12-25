/**
 * Creating games.
 *
 * @module
 */
import { GAME_MODES, isMapSize, mapConfig, MODES } from '../data/index.ts';
import type { GameMode, MapSize } from '../data/index.ts';
import { cloneState } from './clone.ts';
import { getGrid } from './hex.ts';
import { addStartingTrucks } from './logistics.ts';
import { generateMap } from './map-gen.ts';
import { rngFrom, seedToState, stateRandom, type Seed } from './rng.ts';
import { rulesFor } from './rules.ts';
import { STATE_VERSION, type GameMap, type GameOptions, type GameState } from './state.ts';
import { prepareWave } from './waves.ts';
import type { Ctx } from './context.ts';

/** Options used when `newGame` is given none. */
export const DEFAULT_OPTIONS: GameOptions = { mapSize: 'standard', mode: 'normal' };

/** Fills in defaults and checks option values. Throws on unknown values. */
export function normalizeOptions(options: Partial<GameOptions> = {}): GameOptions {
  const mapSize: MapSize = options.mapSize ?? DEFAULT_OPTIONS.mapSize;
  if (!isMapSize(mapSize)) {
    throw new Error(`Unknown map size ${JSON.stringify(mapSize)}`);
  }
  const mode: GameMode = options.mode ?? DEFAULT_OPTIONS.mode;
  if (!GAME_MODES.includes(mode)) {
    throw new Error(`Unknown game mode ${JSON.stringify(mode)}`);
  }
  return { mapSize, mode };
}

/**
 * Builds the planning state of wave 1 on a given map: full supply, an intact
 * warehouse, the starting trucks, and wave 1's queue and intel. `rng` is the
 * generator state to continue from. Used by {@link newGame} and by tests that
 * need a hand-made map.
 */
export function createInitialState(
  seed: Seed,
  options: GameOptions,
  map: GameMap,
  rng: number,
): GameState {
  const rules = rulesFor({ options });
  const grid = getGrid(map.width, map.height);
  const base: GameState = {
    version: STATE_VERSION,
    seed,
    options,
    endless: MODES[options.mode].endless,
    rng,
    map,
    phase: 'planning',
    outcome: null,
    wave: 1,
    turn: 0,
    supply: rules.economy.startSupply,
    warehouseHits: rules.economy.warehouseHits,
    nextId: 1,
    units: [],
    trucks: [],
    trucksOnOrder: 0,
    holdConvoy: false,
    enemies: [],
    queue: [],
    intel: { wave: 1, estimatedCount: 0, kinds: [], sectors: [], plan: null },
    danger: new Array<number>(grid.size).fill(0),
    mines: [],
    truckTraffic: new Array<number>(grid.size).fill(0),
    wrecks: [],
    stats: {
      kills: 0,
      strikes: 0,
      duds: 0,
      dronesDelivered: 0,
      supplyWasted: 0,
      unitsLost: 0,
      trucksLost: 0,
      minesCleared: 0,
    },
  };
  const s = cloneState(base);
  const ctx: Ctx = { s, rules, grid, rng: rngFrom(stateRandom(s)), events: [] };
  addStartingTrucks(ctx);
  prepareWave(ctx);
  return s;
}

/**
 * Starts a new game. The seed fully determines the map, the waves and every
 * roll; the same seed, options and actions always give the same game.
 *
 * @example
 * const state = newGame('lake-7');
 * const state2 = newGame(12345, { mapSize: 'large' });
 * const state3 = newGame(12345, { mapSize: { width: 13, height: 17 }, mode: 'hard' });
 */
export function newGame(seed: Seed, options: Partial<GameOptions> = {}): GameState {
  const opts = normalizeOptions(options);
  const holder = { rng: seedToState(seed) };
  const map = generateMap(
    rngFrom(stateRandom(holder)),
    mapConfig(opts.mapSize),
    rulesFor({ options: opts }),
  );
  return createInitialState(seed, opts, map, holder.rng);
}
