/**
 * Player actions: their types, validation with machine-readable reasons, and
 * {@link apply}.
 *
 * `apply(state, action)` never mutates `state`. A legal action returns a new
 * state and the events it caused; an illegal one returns the *same* state
 * object, no events and a {@link RejectReason} the UI can turn into text
 * ("Not enough supply").
 *
 * @module
 */
import type { UnitKind } from '../data/index.ts';
import { UNIT_KINDS } from '../data/index.ts';
import { resolveStrike } from './combat.ts';
import { createCtx, emit, type Ctx } from './context.ts';
import { addSupply, spendSupply } from './economy.ts';
import type { GameEvent } from './events.ts';
import { getGrid, hexDistance, isHexIndex, type HexIndex } from './hex.ts';
import { buyTruck, fleetSize, recallTruck } from './logistics.ts';
import { resolveMineStrike, revealedMineAt } from './mines.ts';
import { isBuildableHex } from './map-gen.ts';
import { findEnemy, findUnit, unitAt } from './queries.ts';
import type { RandomFn } from './rng.ts';
import { rulesFor } from './rules.ts';
import type { GameState, PlayerUnit } from './state.ts';
import { endCheck, endTurn, startWave } from './turn.ts';
import { cancelUavOrder, placeUavOrder } from './uav.ts';

/** Every player action (JSON-serializable; a replay is a list of these). */
export type Action =
  /** Planning: place a unit on a hex. */
  | { readonly type: 'place'; readonly unit: UnitKind; readonly hex: HexIndex }
  /** Planning: remove a unit for a 50% refund. */
  | { readonly type: 'remove'; readonly unitId: number }
  /** Planning: start the next wave. */
  | { readonly type: 'startWave' }
  /** Wave: strike a detected enemy from an FPV spot. */
  | { readonly type: 'strike'; readonly unitId: number; readonly enemyId: number }
  /** Wave: strike a revealed mine from an FPV spot to clear it (DESIGN.md 5.28). */
  | { readonly type: 'strikeMine'; readonly unitId: number; readonly hex: HexIndex }
  /**
   * Order a ready UAV to launch and loiter over a hex. Like every UAV order
   * it is carried out at the start of the enemy turn (or at wave start) and
   * replaces the wing's pending order (DESIGN.md 6.3).
   */
  | { readonly type: 'launchUav'; readonly unitId: number; readonly hex: HexIndex }
  /** Order a flying UAV to move its loiter centre (DESIGN.md 6.3). */
  | { readonly type: 'retaskUav'; readonly unitId: number; readonly hex: HexIndex }
  /** Order a flying UAV to land early (DESIGN.md 6.3). */
  | { readonly type: 'recallUav'; readonly unitId: number }
  /** Cancel a recon wing's pending UAV order (DESIGN.md 6.3). */
  | { readonly type: 'cancelUavOrder'; readonly unitId: number }
  /** Order a replacement for a lost UAV (creates a truck request). */
  | { readonly type: 'orderUav'; readonly unitId: number }
  /** Toggle an outpost's hold fire. */
  | { readonly type: 'toggleHold'; readonly unitId: number }
  /** Toggle truck priority of an FPV spot or recon wing. */
  | { readonly type: 'togglePriority'; readonly unitId: number }
  /** Buy a truck. */
  | { readonly type: 'buyTruck' }
  /** Turn an outbound truck back. */
  | { readonly type: 'recallTruck'; readonly truckId: number }
  /** Toggle Hold convoy (no new dispatches). */
  | { readonly type: 'toggleHoldConvoy' }
  /** Wave: end the turn and resolve the enemy turn. */
  | { readonly type: 'endTurn' };

/** The `type` tag of {@link Action}. */
export type ActionType = Action['type'];

/** Why an action was rejected. */
export type RejectReason =
  /** Unknown type or missing / non-integer fields. */
  | 'malformedAction'
  | 'gameOver'
  /** Only allowed during planning. */
  | 'notPlanning'
  /** Only allowed during a wave. */
  | 'notInWave'
  | 'unknownUnit'
  /** The unit exists but this action does not apply to its kind. */
  | 'wrongUnitKind'
  /** No detected enemy with that id (hidden and missing enemies look the same). */
  | 'enemyNotVisible'
  /** No revealed mine on that hex (hidden mines and empty hexes look the same). */
  | 'mineNotVisible'
  | 'unknownTruck'
  | 'invalidHex'
  | 'notBuildable'
  | 'hexOccupied'
  | 'notEnoughSupply'
  | 'outOfRange'
  | 'noDrones'
  | 'alreadyLaunched'
  | 'uavNotReady'
  | 'uavNotFlying'
  /** The wing's pending UAV order is already exactly this one. */
  | 'orderUnchanged'
  /** The wing has no pending UAV order to cancel. */
  | 'noUavOrder'
  | 'sameLoiterCenter'
  | 'uavNotLost'
  | 'uavAlreadyOrdered'
  | 'fleetFull'
  | 'truckNotOutbound';

/** Result of {@link apply}. */
export type ApplyResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | {
      readonly ok: false;
      /** The input state, unchanged. */
      readonly state: GameState;
      readonly events: readonly GameEvent[];
      readonly reason: RejectReason;
    };

const ACTION_FIELDS: Readonly<Record<ActionType, readonly string[]>> = {
  place: ['hex'],
  remove: ['unitId'],
  startWave: [],
  strike: ['unitId', 'enemyId'],
  strikeMine: ['unitId', 'hex'],
  launchUav: ['unitId', 'hex'],
  retaskUav: ['unitId', 'hex'],
  recallUav: ['unitId'],
  cancelUavOrder: ['unitId'],
  orderUav: ['unitId'],
  toggleHold: ['unitId'],
  togglePriority: ['unitId'],
  buyTruck: [],
  recallTruck: ['truckId'],
  toggleHoldConvoy: [],
  endTurn: [],
};

/** True if `value` has a known action type and integer fields where required. */
export function isWellFormedAction(value: unknown): value is Action {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  const type = rec['type'];
  if (typeof type !== 'string' || !Object.hasOwn(ACTION_FIELDS, type)) {
    return false;
  }
  const fields = ACTION_FIELDS[type as ActionType];
  if (!fields.every((f) => Number.isInteger(rec[f]))) {
    return false;
  }
  return type !== 'place' || UNIT_KINDS.includes(rec['unit'] as UnitKind);
}

function needUnit(state: GameState, id: number): PlayerUnit | RejectReason {
  return findUnit(state, id) ?? 'unknownUnit';
}

/**
 * Checks an action against the rules without applying it.
 *
 * @returns `null` if legal, else the reason it is not.
 */
export function checkAction(state: GameState, action: Action): RejectReason | null {
  if (!isWellFormedAction(action)) {
    return 'malformedAction';
  }
  if (state.phase === 'over') {
    return 'gameOver';
  }
  const rules = rulesFor(state);
  const grid = getGrid(state.map.width, state.map.height);
  const planning = state.phase === 'planning';
  switch (action.type) {
    case 'place': {
      if (!planning) return 'notPlanning';
      if (!isHexIndex(grid, action.hex)) return 'invalidHex';
      if (!isBuildableHex(state.map, rules, action.hex)) return 'notBuildable';
      if (unitAt(state, action.hex)) return 'hexOccupied';
      if (state.supply < rules.units[action.unit].cost) return 'notEnoughSupply';
      return null;
    }
    case 'remove': {
      if (!planning) return 'notPlanning';
      const u = needUnit(state, action.unitId);
      return typeof u === 'string' ? u : null;
    }
    case 'startWave':
      return planning ? null : 'notPlanning';
    case 'strike':
    case 'strikeMine': {
      if (planning) return 'notInWave';
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'fpv') return 'wrongUnitKind';
      let target: HexIndex;
      if (action.type === 'strike') {
        const e = findEnemy(state, action.enemyId);
        // Hidden and missing enemies look the same (DESIGN.md 5.20).
        if (!e?.detected) return 'enemyNotVisible';
        target = e.hex;
      } else {
        // Hidden mines and empty hexes look the same (DESIGN.md 5.28).
        if (!revealedMineAt(state, action.hex)) return 'mineNotVisible';
        target = action.hex;
      }
      const fpv = rules.units.fpv;
      if (u.stock <= 0) return 'noDrones';
      if (u.launches >= fpv.launchesPerTurn) return 'alreadyLaunched';
      if (hexDistance(grid, u.hex, target) > fpv.range) return 'outOfRange';
      return null;
    }
    case 'launchUav':
    case 'retaskUav': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (!isHexIndex(grid, action.hex)) return 'invalidHex';
      // One standing order per wing; a new one replaces it (DESIGN.md 6.3, 5.33).
      const kind = action.type === 'launchUav' ? 'launch' : 'retask';
      if (kind === 'launch') {
        if (u.uav.status !== 'ready') return 'uavNotReady';
      } else {
        if (u.uav.status !== 'flying') return 'uavNotFlying';
        if (u.uav.center === action.hex) return 'sameLoiterCenter';
      }
      if (hexDistance(grid, u.hex, action.hex) > rules.units.recon.uavRange) return 'outOfRange';
      if (u.order?.kind === kind && u.order.hex === action.hex) return 'orderUnchanged';
      return null;
    }
    case 'recallUav': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (u.uav.status !== 'flying') return 'uavNotFlying';
      return u.order?.kind === 'recall' ? 'orderUnchanged' : null;
    }
    case 'cancelUavOrder': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      return u.order === null ? 'noUavOrder' : null;
    }
    case 'orderUav': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (u.uav.status !== 'lost') return 'uavNotLost';
      return u.uav.ordered ? 'uavAlreadyOrdered' : null;
    }
    case 'toggleHold': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      return u.kind === 'outpost' ? null : 'wrongUnitKind';
    }
    case 'togglePriority': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      return u.kind === 'fpv' || u.kind === 'recon' ? null : 'wrongUnitKind';
    }
    case 'buyTruck': {
      if (fleetSize(state) >= rules.logistics.maxFleet) return 'fleetFull';
      return state.supply < rules.logistics.truckCost ? 'notEnoughSupply' : null;
    }
    case 'recallTruck': {
      const t = state.trucks.find((x) => x.id === action.truckId);
      if (!t) return 'unknownTruck';
      return t.status === 'outbound' ? null : 'truckNotOutbound';
    }
    case 'toggleHoldConvoy':
      return null;
    case 'endTurn':
      return planning ? 'notInWave' : null;
  }
}

/** Applies a legal action to the working context. */
function perform(ctx: Ctx, action: Action): void {
  const { s, rules } = ctx;
  switch (action.type) {
    case 'place': {
      const def = rules.units[action.unit];
      spendSupply(ctx, def.cost);
      const id = s.nextId++;
      const unit: PlayerUnit =
        action.unit === 'fpv'
          ? {
              id,
              kind: 'fpv',
              hex: action.hex,
              stock: rules.units.fpv.startStock,
              launches: 0,
              priority: false,
              dudStreak: 0,
            }
          : action.unit === 'recon'
            ? {
                id,
                kind: 'recon',
                hex: action.hex,
                uav: { status: 'ready' },
                order: null,
                priority: false,
              }
            : {
                id,
                kind: 'outpost',
                hex: action.hex,
                hp: rules.units.outpost.maxHp,
                holdFire: false,
                revealed: false,
              };
      s.units.push(unit);
      emit(ctx, {
        type: 'unitPlaced',
        unitId: id,
        unitKind: unit.kind,
        hex: unit.hex,
        cost: def.cost,
      });
      return;
    }
    case 'remove': {
      const u = findUnit(s, action.unitId);
      if (!u) return;
      const refund = Math.floor(rules.units[u.kind].cost * rules.economy.removeRefundRatio);
      s.units = s.units.filter((x) => x.id !== u.id);
      addSupply(ctx, refund);
      emit(ctx, { type: 'unitRemoved', unitId: u.id, unitKind: u.kind, hex: u.hex, refund });
      return;
    }
    case 'startWave':
      startWave(ctx);
      return;
    case 'strike': {
      const u = findUnit(s, action.unitId);
      const e = findEnemy(s, action.enemyId);
      if (u?.kind === 'fpv' && e) {
        resolveStrike(ctx, u, e);
        endCheck(ctx);
      }
      return;
    }
    case 'strikeMine': {
      const u = findUnit(s, action.unitId);
      const mine = revealedMineAt(s, action.hex);
      if (u?.kind === 'fpv' && mine) {
        resolveMineStrike(ctx, u, mine);
      }
      return;
    }
    case 'launchUav':
    case 'retaskUav': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      const kind = action.type === 'launchUav' ? 'launch' : 'retask';
      placeUavOrder(ctx, u, { kind, hex: action.hex });
      return;
    }
    case 'recallUav': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      placeUavOrder(ctx, u, { kind: 'recall', hex: null });
      return;
    }
    case 'cancelUavOrder': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      cancelUavOrder(ctx, u);
      return;
    }
    case 'orderUav': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      u.uav = { status: 'lost', ordered: true };
      emit(ctx, { type: 'uavOrdered', unitId: u.id });
      return;
    }
    case 'toggleHold': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'outpost') return;
      u.holdFire = !u.holdFire;
      emit(ctx, { type: 'holdFireToggled', unitId: u.id, holdFire: u.holdFire });
      return;
    }
    case 'togglePriority': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'fpv' && u?.kind !== 'recon') return;
      u.priority = !u.priority;
      emit(ctx, { type: 'priorityToggled', unitId: u.id, priority: u.priority });
      return;
    }
    case 'buyTruck':
      buyTruck(ctx);
      return;
    case 'recallTruck': {
      const t = s.trucks.find((x) => x.id === action.truckId);
      if (t) recallTruck(ctx, t);
      return;
    }
    case 'toggleHoldConvoy':
      s.holdConvoy = !s.holdConvoy;
      emit(ctx, { type: 'holdConvoyToggled', holdConvoy: s.holdConvoy });
      return;
    case 'endTurn':
      endTurn(ctx);
      return;
  }
}

/**
 * Applies an action with an explicit random source. For tests that need to
 * force outcomes; games and replays use {@link apply}.
 *
 * @internal
 */
export function applyWithRandom(
  state: GameState,
  action: Action,
  random: RandomFn | undefined,
): ApplyResult {
  const reason = checkAction(state, action);
  if (reason !== null) {
    return { ok: false, state, events: [], reason };
  }
  const ctx = createCtx(state, random);
  perform(ctx, action);
  return { ok: true, state: ctx.s, events: ctx.events };
}

/**
 * Applies a player action. Pure: `state` is never mutated.
 *
 * @example
 * const r = apply(state, { type: 'place', unit: 'outpost', hex: 93 });
 * if (r.ok) state = r.state; else showReason(r.reason);
 */
export function apply(state: GameState, action: Action): ApplyResult {
  return applyWithRandom(state, action, undefined);
}
