/**
 * Saves (original spec, "Saves"): the whole state as JSON with a `version`
 * field, and one migration per version bump.
 *
 * @module
 */
import { GAME_MODES, SECTOR_IDS, type GameMode } from '../data/index.ts';
import { getGrid } from './hex.ts';
import { STATE_VERSION, type GameMap, type GameState } from './state.ts';

/** Thrown when a save cannot be read. */
export class SaveError extends Error {
  override readonly name = 'SaveError';
}

/** A migration turns a raw state of version `n` into version `n + 1`. */
export type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

/** Serializes a state to a JSON string. */
export function serialize(state: GameState): string {
  return JSON.stringify(state);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Maps the records of an array field; anything malformed is left for the shape check. */
function mapRecords(
  value: unknown,
  fn: (rec: Record<string, unknown>) => Record<string, unknown>,
): unknown {
  return Array.isArray(value) ? value.map((v: unknown) => (isRecord(v) ? fn(v) : v)) : value;
}

/**
 * Version 1 (M1/M2) to version 2 (M3a). Adds, with neutral values:
 * - `dudStreak: 0` on every FPV spot (streak protection, DESIGN.md 5.23);
 * - `swept: []` and `mines: 0` on every enemy (scouts 5.27, sappers 5.28);
 * - `mines: []`, `truckTraffic` (0 per hex) and `stats.minesCleared: 0`
 *   (DESIGN.md 5.28).
 */
export function migrateV1ToV2(raw: Record<string, unknown>): Record<string, unknown> {
  const map = raw['map'];
  const terrain = isRecord(map) ? map['terrain'] : undefined;
  const stats = raw['stats'];
  return {
    ...raw,
    version: 2,
    units: mapRecords(raw['units'], (u) => (u['kind'] === 'fpv' ? { dudStreak: 0, ...u } : u)),
    enemies: mapRecords(raw['enemies'], (e) => ({ swept: [], mines: 0, ...e })),
    mines: [],
    truckTraffic: new Array<number>(Array.isArray(terrain) ? terrain.length : 0).fill(0),
    stats: isRecord(stats) ? { minesCleared: 0, ...stats } : stats,
  };
}

/**
 * Version 2 (M3a) to version 3 (Slice 2):
 * - drops the village raid counters (`raided`; DESIGN.md 6.1);
 * - every recon wing gets `order: null` (no pending UAV order; DESIGN.md 6.3);
 * - flying UAVs lose `taskedTurn` (the once-per-turn limit is gone). A UAV
 *   flying during planning (launched there under the old rules) becomes
 *   ready with a launch order to the same centre, since UAVs no longer fly
 *   in planning: it takes off there when the wave starts, as the player
 *   planned (DESIGN.md 5.33).
 */
export function migrateV2ToV3(raw: Record<string, unknown>): Record<string, unknown> {
  const { raided: _raided, ...rest } = raw;
  const planning = raw['phase'] === 'planning';
  return {
    ...rest,
    version: 3,
    units: mapRecords(raw['units'], (u) => {
      if (u['kind'] !== 'recon') return u;
      const uav = u['uav'];
      if (isRecord(uav) && uav['status'] === 'flying') {
        const { taskedTurn: _tasked, ...flying } = uav;
        if (planning) {
          return { ...u, uav: { status: 'ready' }, order: { kind: 'launch', hex: uav['center'] } };
        }
        return { ...u, uav: flying, order: null };
      }
      return { ...u, order: null };
    }),
  };
}

/**
 * Version 3 (Slice 2) to version 4 (Slice 2b, timed deployment; DESIGN.md
 * 6.6): every unit is ready on its hex with no deployment order
 * (`deploy: 'ready'`, `destination: null`). Older games had no deployment
 * orders, and units placed in an old planning save stay where they are.
 */
export function migrateV3ToV4(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 4,
    units: mapRecords(raw['units'], (u) => ({ ...u, deploy: 'ready', destination: null })),
  };
}

/**
 * Version 4 (Slice 2b) to version 5 (DESIGN.md 6.9): every recon wing gets
 * Auto-order UAV on (the new default) and no supply wait.
 */
export function migrateV4ToV5(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 5,
    units: mapRecords(raw['units'], (u) =>
      u['kind'] === 'recon' ? { ...u, autoOrder: true, supplyWait: false } : u,
    ),
  };
}

/**
 * Version 5 to version 6 (DESIGN.md 6.11): outposts have at most 2 HP, and a
 * revealed outpost cannot hold fire.
 */
export function migrateV5ToV6(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 6,
    units: mapRecords(raw['units'], (u) => {
      if (u['kind'] !== 'outpost') return u;
      const hp = u['hp'];
      return {
        ...u,
        hp: typeof hp === 'number' ? Math.min(hp, 2) : hp,
        holdFire: u['revealed'] === true ? false : u['holdFire'],
      };
    }),
  };
}

/**
 * Version 6 to version 7 (DESIGN.md 6.14): enemies start without a kept
 * target, outposts have made no surprise attack, and there are no wreck marks.
 */
export function migrateV6ToV7(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 7,
    units: mapRecords(raw['units'], (u) =>
      u['kind'] === 'outpost' ? { ...u, attacked: false } : u,
    ),
    enemies: mapRecords(raw['enemies'], (e) => ({ ...e, targetId: null })),
    wrecks: [],
  };
}

/**
 * Version 7 to version 8 (DESIGN.md 6.15): recon wings get an empty UAV
 * mission with Auto launch and Watch on contact.
 */
export function migrateV7ToV8(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 8,
    units: mapRecords(raw['units'], (u) =>
      u['kind'] === 'recon'
        ? {
            ...u,
            mission: [],
            autoLaunch: true,
            watchContacts: true,
            lastPoint: null,
            paused: false,
            watching: false,
            passed: [],
          }
        : u,
    ),
  };
}

/**
 * Version 8 to version 9 (DESIGN.md 6.15): a lost UAV is always ordered
 * again, so recon wings lose their auto-order setting.
 */
export function migrateV8ToV9(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 9,
    units: mapRecords(raw['units'], (u) => {
      const { autoOrder: _autoOrder, ...rest } = u;
      return rest;
    }),
  };
}

/**
 * Version 9 to version 10 (DESIGN.md 6.24): FPV spots remember the hex they
 * searched this turn.
 */
export function migrateV9ToV10(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 10,
    units: mapRecords(raw['units'], (u) => (u['kind'] === 'fpv' ? { ...u, searched: null } : u)),
  };
}

/**
 * Version 10 to version 11 (DESIGN.md 6.27): a UAV on a mission follows an
 * enemy unit instead of watching the units in its area. UAVs that watched
 * pick a unit to follow when the game goes on.
 */
export function migrateV10ToV11(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 11,
    units: mapRecords(raw['units'], (u) => {
      if (u['kind'] !== 'recon') return u;
      const { watching: _watching, ...rest } = u;
      return { ...rest, follow: null };
    }),
  };
}

/**
 * Version 11 to version 12 (DESIGN.md 6.29): older games are Normal ones and
 * end with their last wave.
 */
export function migrateV11ToV12(raw: Record<string, unknown>): Record<string, unknown> {
  const options = raw['options'];
  return {
    ...raw,
    version: 12,
    options: isRecord(options) ? { ...options, mode: 'normal' } : options,
    endless: false,
  };
}

/**
 * Version 12 to version 13 (DESIGN.md 6.30): the wave being planned or played
 * has no attack plan; the next ones do.
 */
export function migrateV12ToV13(raw: Record<string, unknown>): Record<string, unknown> {
  const intel = raw['intel'];
  return { ...raw, version: 13, intel: isRecord(intel) ? { ...intel, plan: null } : intel };
}

/** Experience of a Veteran at version 14, per kind of unit. */
const VETERAN_XP: Readonly<Record<string, number>> = { fpv: 10, recon: 30, outpost: 70 };

/**
 * Version 13 to version 14 (DESIGN.md 6.32): units get experience. Those of a
 * running game become Veterans, so their chances stay as they were.
 */
export function migrateV13ToV14(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 14,
    units: mapRecords(raw['units'], (u) => ({ ...u, xp: VETERAN_XP[String(u['kind'])] ?? 0 })),
  };
}

/** Experience of an FPV spot's ranks at versions 14 and 15, Newbie to Elite. */
const FPV_RANKS_V14 = [0, 3, 10, 25] as const;
const FPV_RANKS_V15 = [0, 8, 30, 75] as const;

/** The experience at version 15 that is as far within its rank as `xp` was at version 14. */
function rescaleFpvXp(xp: number): number {
  const i = FPV_RANKS_V14.findLastIndex((from) => xp >= from);
  const [from, next] = [FPV_RANKS_V14[i] ?? 0, FPV_RANKS_V14[i + 1]];
  const [to, toNext] = [FPV_RANKS_V15[i] ?? 0, FPV_RANKS_V15[i + 1]];
  if (next === undefined || toNext === undefined) return to + (xp - from);
  return to + Math.floor(((xp - from) / (next - from)) * (toNext - to));
}

/**
 * Version 14 to version 15 (DESIGN.md 6.32): FPV spots also learn on quiet
 * turns and their ranks take more experience. Every spot keeps its rank.
 */
export function migrateV14ToV15(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    ...raw,
    version: 15,
    units: mapRecords(raw['units'], (u) =>
      u['kind'] === 'fpv' && typeof u['xp'] === 'number' ? { ...u, xp: rescaleFpvXp(u['xp']) } : u,
    ),
  };
}

/**
 * Migrations by the version they upgrade *from*. When the state shape
 * changes: bump `STATE_VERSION` and add `MIGRATIONS[oldVersion]`.
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: migrateV1ToV2,
  2: migrateV2ToV3,
  3: migrateV3ToV4,
  4: migrateV4ToV5,
  5: migrateV5ToV6,
  6: migrateV6ToV7,
  7: migrateV7ToV8,
  8: migrateV8ToV9,
  9: migrateV9ToV10,
  10: migrateV10ToV11,
  11: migrateV11ToV12,
  12: migrateV12ToV13,
  13: migrateV13ToV14,
  14: migrateV14ToV15,
};

/**
 * Brings a raw saved state up to `target` (default {@link STATE_VERSION}) by
 * running one migration per version step.
 *
 * @throws {SaveError} on a missing or newer version, or a missing migration.
 */
export function migrate(
  raw: Record<string, unknown>,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  target: number = STATE_VERSION,
): Record<string, unknown> {
  let current = raw;
  for (;;) {
    const version = current['version'];
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      throw new SaveError('Save has no valid version');
    }
    if (version === target) {
      return current;
    }
    if (version > target) {
      throw new SaveError(`Save version ${version} is newer than this game (${target})`);
    }
    const step = migrations[version];
    if (!step) {
      throw new SaveError(`No migration from save version ${version}`);
    }
    current = step(current);
  }
}

const NUMBER_FIELDS = [
  'rng',
  'wave',
  'turn',
  'supply',
  'warehouseHits',
  'nextId',
  'trucksOnOrder',
] as const;
const ARRAY_FIELDS = [
  'units',
  'trucks',
  'enemies',
  'queue',
  'danger',
  'mines',
  'truckTraffic',
  'wrecks',
] as const;

/** Checks the overall shape of a migrated state; throws {@link SaveError}. */
function assertStateShape(raw: Record<string, unknown>): void {
  for (const f of NUMBER_FIELDS) {
    if (typeof raw[f] !== 'number') {
      throw new SaveError(`Save field "${f}" is missing or not a number`);
    }
  }
  for (const f of ARRAY_FIELDS) {
    if (!Array.isArray(raw[f])) {
      throw new SaveError(`Save field "${f}" is missing or not an array`);
    }
  }
  if (!['planning', 'wave', 'over'].includes(raw['phase'] as string)) {
    throw new SaveError('Save has an invalid phase');
  }
  for (const f of ['options', 'intel', 'stats', 'map'] as const) {
    if (!isRecord(raw[f])) {
      throw new SaveError(`Save field "${f}" is missing`);
    }
  }
  const mode = (raw['options'] as Record<string, unknown>)['mode'] as GameMode;
  if (!GAME_MODES.includes(mode) || typeof raw['endless'] !== 'boolean') {
    throw new SaveError('Save has no valid game mode');
  }
  const map = raw['map'] as Record<string, unknown>;
  const { width, height, terrain, sectors, warehouse } = map;
  const positiveInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
  if (!positiveInt(width) || !positiveInt(height)) {
    throw new SaveError('Save map has no valid size');
  }
  const size = getGrid(width, height).size;
  if (!Number.isInteger(warehouse) || (warehouse as number) < 0 || (warehouse as number) >= size) {
    throw new SaveError('Save map has no valid warehouse');
  }
  if (!Array.isArray(terrain) || terrain.length !== size) {
    throw new SaveError('Save map terrain does not match its size');
  }
  if (!isRecord(sectors) || !SECTOR_IDS.every((id) => Array.isArray(sectors[id]))) {
    throw new SaveError('Save map has no sectors');
  }
  for (const f of ['danger', 'truckTraffic'] as const) {
    if ((raw[f] as unknown[]).length !== size) {
      throw new SaveError(`Save field "${f}" does not match the map size`);
    }
  }
}

/** Freezes a deserialized map like a freshly generated one. */
function freezeMap(map: GameMap): GameMap {
  Object.freeze(map.terrain);
  for (const id of SECTOR_IDS) {
    Object.freeze(map.sectors[id]);
  }
  Object.freeze(map.sectors);
  return Object.freeze(map);
}

/**
 * Reads a state saved by {@link serialize}, migrating older versions.
 *
 * @throws {SaveError} if the text is not a valid save.
 */
export function deserialize(json: string): GameState {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SaveError('Save is not valid JSON');
  }
  if (!isRecord(raw)) {
    throw new SaveError('Save is not an object');
  }
  const migrated = migrate(raw);
  assertStateShape(migrated);
  const state = migrated as unknown as GameState;
  return { ...state, map: freezeMap(state.map) };
}
