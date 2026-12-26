/**
 * Test helpers: build precise game states on hand-made maps and apply actions
 * with forced random outcomes, so rule tests never depend on random maps.
 */
import { applyWithRandom, type Action, type ApplyResult } from '../../src/core/actions.ts';
import type { GameEvent, EventOfType, GameEventType } from '../../src/core/events.ts';
import { createInitialState, DEFAULT_OPTIONS } from '../../src/core/game.ts';
import { getGrid, hexIndex, type HexIndex } from '../../src/core/hex.ts';
import { buildMap } from '../../src/core/map-gen.ts';
import type { RandomFn } from '../../src/core/rng.ts';
import type {
  DeployStatus,
  Enemy,
  GameState,
  PlayerUnit,
  QueuedEnemy,
  Truck,
  TruckStatus,
  UavOrder,
  UavTarget,
  UavState,
  WaveIntel,
} from '../../src/core/state.ts';
import {
  ENEMIES,
  EXPERIENCE,
  MAP_SIZES,
  type EnemyKind,
  type GameMode,
  type TerrainId,
  type UnitRank,
} from '../../src/data/index.ts';

/** (col, row) offset coordinates. */
export type At = readonly [number, number];

const TERRAIN_CHARS: Readonly<Record<string, TerrainId>> = {
  '.': 'field',
  F: 'forest',
  R: 'ruins',
  '~': 'river',
  '=': 'ford',
  V: 'village',
};

/**
 * Deployment of a scenario unit (DESIGN.md 6.6); default ready, no order.
 * `to` is the destination (`'base'` for the warehouse). A unit in reserve
 * stands at the warehouse, whatever its `at`.
 */
export interface DeploySpec {
  deploy?: DeployStatus;
  to?: At | 'base' | null;
  /** Rank (default Veteran, whose chances are those of the data tables; DESIGN.md 6.32). */
  rank?: UnitRank;
}

/** A unit to place in a scenario. */
export type UnitSpec = DeploySpec &
  (
    | {
        kind: 'fpv';
        at: At;
        stock?: number;
        launches?: number;
        priority?: boolean;
        dudStreak?: number;
        /** Where it searched this turn (DESIGN.md 6.24). */
        searched?: At | null;
      }
    | {
        kind: 'recon';
        at: At;
        uav?: UavState;
        order?: UavOrder | null;
        priority?: boolean;
        supplyWait?: boolean;
        /** The UAV mission (DESIGN.md 6.15); empty by default. */
        mission?: readonly At[];
        autoLaunch?: boolean;
        watchContacts?: boolean;
        lastPoint?: At;
        paused?: boolean;
        /** The enemy unit its UAV follows (DESIGN.md 6.27); none by default. */
        follow?: UavTarget | null;
      }
    | { kind: 'outpost'; at: At; hp?: number; holdFire?: boolean; revealed?: boolean }
  );

/** An enemy to place in a scenario. */
export interface EnemySpec {
  kind: EnemyKind;
  at: At;
  hp?: number;
  bank?: number;
  detected?: boolean;
  lastSeen?: { at: At; turn: number };
  /** Scouts: target hexes already swept. */
  swept?: readonly At[];
  /** Mines carried (default: the kind's full load, 0 for non-sappers). */
  mines?: number;
}

/** A mine to place in a scenario (default: hidden). */
export interface MineSpec {
  at: At;
  revealed?: boolean;
}

/** A truck to place in a scenario (default: idle at the warehouse). */
export interface TruckSpec {
  at?: At;
  status?: TruckStatus;
  /** Position of the unit the truck serves (outbound trucks). */
  target?: At;
  cargo?: number;
}

/** Everything a scenario can set; unspecified fields get quiet defaults. */
export interface ScenarioSpec {
  /** Map rows, one string per row; spaces are ignored. Default: 11 x 15 open field. */
  map?: readonly string[];
  /** Difficulty level (default normal). */
  mode?: GameMode;
  phase?: 'planning' | 'wave';
  wave?: number;
  turn?: number;
  supply?: number;
  warehouseHits?: number;
  units?: readonly UnitSpec[];
  /** Trucks; a number means that many idle trucks. Default: 1 idle truck. */
  trucks?: number | readonly TruckSpec[];
  trucksOnOrder?: number;
  enemies?: readonly EnemySpec[];
  queue?: readonly QueuedEnemy[];
  danger?: readonly (readonly [number, number, number])[];
  mines?: readonly MineSpec[];
  /** (col, row, turn): a truck entered (col, row) on that wave turn. */
  truckTraffic?: readonly (readonly [number, number, number])[];
  holdConvoy?: boolean;
  intel?: WaveIntel;
}

/** An open-field map of the given size, as rows for {@link ScenarioSpec.map}. */
export function openMap(width = 11, height = 15): string[] {
  return Array.from({ length: height }, () => '.'.repeat(width));
}

/**
 * Builds a game state from a spec. Ids are assigned in order: units, then
 * trucks, then enemies.
 */
export function scenario(spec: ScenarioSpec = {}): GameState {
  const rows = (spec.map ?? openMap()).map((r) => r.replace(/\s+/g, ''));
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const terrain: TerrainId[] = [];
  for (const row of rows) {
    if (row.length !== width) {
      throw new Error('scenario: map rows must have equal length');
    }
    for (const ch of row) {
      const t = TERRAIN_CHARS[ch];
      if (!t) {
        throw new Error(`scenario: unknown terrain char "${ch}"`);
      }
      terrain.push(t);
    }
  }
  const map = buildMap(width, height, terrain, MAP_SIZES.standard.zones);
  const grid = getGrid(width, height);
  const s = createInitialState('test', { ...DEFAULT_OPTIONS, mode: spec.mode ?? 'normal' }, map, 1);
  const at = (p: At): HexIndex => hexIndex(grid, p[0], p[1]);

  s.phase = spec.phase ?? 'wave';
  s.wave = spec.wave ?? 1;
  s.turn = spec.turn ?? (s.phase === 'wave' ? 1 : 0);
  s.supply = spec.supply ?? 30;
  s.warehouseHits = spec.warehouseHits ?? 3;
  s.queue = [...(spec.queue ?? [])];
  s.holdConvoy = spec.holdConvoy ?? false;
  s.trucksOnOrder = spec.trucksOnOrder ?? 0;
  if (spec.intel) {
    s.intel = spec.intel;
  }
  s.nextId = 1;

  s.units = (spec.units ?? []).map((u): PlayerUnit => {
    const deploy = u.deploy ?? 'ready';
    const base = {
      id: s.nextId++,
      xp: EXPERIENCE.thresholds[u.kind][u.rank ?? 'veteran'],
      hex: deploy === 'reserve' ? map.warehouse : at(u.at),
      deploy,
      destination:
        u.to === undefined || u.to === null ? null : u.to === 'base' ? map.warehouse : at(u.to),
    };
    switch (u.kind) {
      case 'fpv':
        return {
          ...base,
          kind: 'fpv',
          stock: u.stock ?? 2,
          launches: u.launches ?? 0,
          priority: u.priority ?? false,
          dudStreak: u.dudStreak ?? 0,
          searched: u.searched ? at(u.searched) : null,
        };
      case 'recon':
        return {
          ...base,
          kind: 'recon',
          uav: u.uav ?? { status: 'ready' },
          order: u.order ?? null,
          priority: u.priority ?? false,
          supplyWait: u.supplyWait ?? false,
          mission: (u.mission ?? []).map(at),
          autoLaunch: u.autoLaunch ?? true,
          watchContacts: u.watchContacts ?? true,
          lastPoint: u.lastPoint === undefined ? null : at(u.lastPoint),
          paused: u.paused ?? false,
          follow: u.follow ?? null,
          passed: [],
        };
      case 'outpost':
        return {
          ...base,
          kind: 'outpost',
          hp: u.hp ?? 2,
          holdFire: u.holdFire ?? false,
          revealed: u.revealed ?? false,
          attacked: false,
        };
    }
  });

  const truckSpecs: readonly TruckSpec[] =
    typeof spec.trucks === 'number'
      ? Array.from({ length: spec.trucks }, () => ({}))
      : (spec.trucks ?? [{}]);
  s.trucks = truckSpecs.map((t): Truck => {
    const targetHex = t.target ? at(t.target) : undefined;
    const target = s.units.find((u) => u.hex === targetHex);
    if (targetHex !== undefined && !target) {
      throw new Error('scenario: truck target has no unit');
    }
    return {
      id: s.nextId++,
      hex: t.at ? at(t.at) : map.warehouse,
      status: t.status ?? (target ? 'outbound' : 'idle'),
      targetUnitId: target?.id ?? null,
      cargo: t.cargo ?? 0,
    };
  });

  s.enemies = (spec.enemies ?? []).map((e): Enemy => ({
    id: s.nextId++,
    kind: e.kind,
    hex: at(e.at),
    hp: e.hp ?? ENEMIES[e.kind].maxHp,
    bank: e.bank ?? 0,
    detected: e.detected ?? false,
    lastSeenHex: e.lastSeen ? at(e.lastSeen.at) : e.detected ? at(e.at) : null,
    lastSeenTurn: e.lastSeen ? e.lastSeen.turn : e.detected ? s.turn : null,
    swept: (e.swept ?? []).map(at),
    mines: e.mines ?? ENEMIES[e.kind].minelayer?.mines ?? 0,
    targetId: null,
  }));
  s.mines = (spec.mines ?? []).map((m) => ({ hex: at(m.at), revealed: m.revealed ?? false }));
  for (const [c, r, t] of spec.truckTraffic ?? []) {
    s.truckTraffic[at([c, r])] = t;
  }

  for (const [c, r, v] of spec.danger ?? []) {
    s.danger[at([c, r])] = v;
  }
  return s;
}

/** Hex index of (col, row) in a state's map. */
export function hexOf(state: GameState, col: number, row: number): HexIndex {
  return hexIndex(getGrid(state.map.width, state.map.height), col, row);
}

/** The unit at (col, row) (standing units first); throws if none. */
export function unitAt(state: GameState, col: number, row: number): PlayerUnit {
  const h = hexOf(state, col, row);
  const here = state.units.filter((x) => x.hex === h);
  const u = here.find((x) => x.deploy !== 'travelling' && x.deploy !== 'reserve') ?? here[0];
  if (!u) {
    throw new Error(`no unit at (${col}, ${row})`);
  }
  return u;
}

/** The first enemy at (col, row); throws if none. */
export function enemyAt(state: GameState, col: number, row: number): Enemy {
  const h = hexOf(state, col, row);
  const e = state.enemies.find((x) => x.hex === h);
  if (!e) {
    throw new Error(`no enemy at (${col}, ${row})`);
  }
  return e;
}

/**
 * A random source returning `values` in order. When they run out it returns
 * `fallback`, or throws if no fallback is given (to catch unexpected rolls).
 */
export function scripted(
  values: readonly number[],
  fallback?: number,
): RandomFn & {
  used: () => number;
} {
  let i = 0;
  const fn = (): number => {
    const value = values[i++];
    if (value !== undefined) {
      return value;
    }
    if (fallback === undefined) {
      throw new Error(`scripted random exhausted after ${values.length} values`);
    }
    return fallback;
  };
  return Object.assign(fn, { used: () => i });
}

/** Every roll succeeds (returns 0). */
export const ALWAYS = (): number => 0;
/** Every roll fails (returns just under 1). */
export const NEVER = (): number => 0.999999;

/** A value just below `p` (a roll that succeeds at chance `p`). */
export const justUnder = (p: number): number => p - 1e-9;
/** A value just above `p` (a roll that fails at chance `p`). */
export const justOver = (p: number): number => p + 1e-9;

/** Applies an action with a forced random source; throws if it is rejected. */
export function act(
  state: GameState,
  action: Action,
  random: RandomFn = NEVER,
): Extract<ApplyResult, { ok: true }> {
  const r = applyWithRandom(state, action, random);
  if (!r.ok) {
    throw new Error(`action ${JSON.stringify(action)} rejected: ${r.reason}`);
  }
  return r;
}

/** Applies an action with a forced random source (may be rejected). */
export function tryAct(state: GameState, action: Action, random: RandomFn = NEVER): ApplyResult {
  return applyWithRandom(state, action, random);
}

/** Events of one type from a list. */
export function eventsOf<T extends GameEventType>(
  events: readonly GameEvent[],
  type: T,
): EventOfType<T>[] {
  return events.filter((e): e is EventOfType<T> => e.type === type);
}
