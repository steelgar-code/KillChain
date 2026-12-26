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
import { resolveStrike, surpriseAttack } from './combat.ts';
import { createCtx, emit, type Ctx } from './context.ts';
import {
  cancelUnitOrder,
  destinationProblem,
  isReturning,
  orderPending,
  orderMove,
  orderReturn,
  placeUnit,
} from './deploy.ts';
import type { GameEvent } from './events.ts';
import { followCenter } from './follow.ts';
import { getGrid, hexDistance, isHexIndex, type HexIndex } from './hex.ts';
import { buyTruck, fleetSize, recallTruck } from './logistics.ts';
import { resolveMineStrike, revealedMineAt } from './mines.ts';
import {
  addMissionPoint,
  canToggleHold,
  clearMission,
  missionBase,
  missionPlanOf,
  missionRoute,
  removeMissionPoint,
  setAutoLaunch,
  toggleMissionHold,
} from './mission.ts';
import { canFly, findEnemy, findUnit, isAirborne, isReady } from './queries.ts';
import type { RandomFn } from './rng.ts';
import { canContinue, rulesFor } from './rules.ts';
import { scoutWithDrone } from './scouting.ts';
import type { GameState, PlayerUnit, ReconWing } from './state.ts';
import { continueSurvival, endCheck, endTurn, startWave } from './turn.ts';
import {
  cancelUavOrder,
  isLastFlightTurn,
  orderRecall,
  orderFollow,
  orderReplacementUav,
  placeUavOrder,
} from './uav.ts';

/** Every player action (JSON-serializable; a replay is a list of these). */
export type Action =
  /**
   * Placement order for a new unit on a hex, paid now; the unit sets off from
   * the warehouse when the wave starts (DESIGN.md 6.6), or, ordered during a
   * wave, on the next turn (6.31).
   */
  | { readonly type: 'place'; readonly unit: UnitKind; readonly hex: HexIndex }
  /**
   * Move order to a hex, free to change or cancel until it begins (DESIGN.md
   * 6.6, 6.31). For a unit still in reserve it changes its placement hex; one
   * already on its way goes on to the new hex.
   */
  | { readonly type: 'moveUnit'; readonly unitId: number; readonly hex: HexIndex }
  /**
   * Planning: order a deployed unit back to base; its full price is refunded
   * when it reaches the warehouse (DESIGN.md 6.6).
   */
  | { readonly type: 'returnUnit'; readonly unitId: number }
  /**
   * Cancel a unit's order before it begins. A unit in reserve is dropped with a full
   * refund; a move or return order is removed (DESIGN.md 6.6).
   */
  | { readonly type: 'cancelUnitOrder'; readonly unitId: number }
  /** Planning: start the next wave. */
  | { readonly type: 'startWave' }
  /** Wave: strike a detected enemy from an FPV spot. */
  | { readonly type: 'strike'; readonly unitId: number; readonly enemyId: number }
  /** Wave: strike a revealed mine from an FPV spot to clear it (DESIGN.md 5.28). */
  | { readonly type: 'strikeMine'; readonly unitId: number; readonly hex: HexIndex }
  /** Wave: an FPV drone searches a hex and those next to it, and strikes (DESIGN.md 6.24). */
  | { readonly type: 'scout'; readonly unitId: number; readonly hex: HexIndex }
  /** Wave: surprise attack of a hidden outpost on a spotted enemy next to it (DESIGN.md 6.10). */
  | { readonly type: 'attack'; readonly unitId: number; readonly enemyId: number }
  /**
   * Order a ready UAV to launch and loiter over a hex. Like every UAV order
   * it is carried out at the start of the enemy turn (or at wave start) and
   * replaces the wing's pending order (DESIGN.md 6.3).
   */
  | { readonly type: 'launchUav'; readonly unitId: number; readonly hex: HexIndex }
  /** Order a flying UAV to move its loiter centre (DESIGN.md 6.3). */
  | { readonly type: 'retaskUav'; readonly unitId: number; readonly hex: HexIndex }
  /** Wave: order a UAV, ready or flying, to follow a spotted enemy unit (DESIGN.md 6.27). */
  | { readonly type: 'followEnemy'; readonly unitId: number; readonly enemyId: number }
  /** Order a flying UAV to land early (DESIGN.md 6.3). */
  | { readonly type: 'recallUav'; readonly unitId: number }
  /** Cancel a recon wing's pending UAV order (DESIGN.md 6.3). */
  | { readonly type: 'cancelUavOrder'; readonly unitId: number }
  /** Add a point at the end of a wing's UAV mission (DESIGN.md 6.15). */
  | { readonly type: 'addMissionPoint'; readonly unitId: number; readonly hex: HexIndex }
  /** Remove a point from the mission. */
  | { readonly type: 'removeMissionPoint'; readonly unitId: number; readonly hex: HexIndex }
  /** Remove the whole mission. */
  | { readonly type: 'clearMission'; readonly unitId: number }
  /** Launch by hand: order the ready UAV to launch on its mission. */
  | { readonly type: 'launchMission'; readonly unitId: number }
  /** Put the mission on hold where the UAV is, or continue the route (also: stop following). */
  | { readonly type: 'toggleMissionHold'; readonly unitId: number }
  /** Toggle a recon wing's Launch between Auto and By hand. */
  | { readonly type: 'toggleAutoLaunch'; readonly unitId: number }
  /** Toggle what the UAV does on contact: follow the enemy unit, or fly through. */
  | { readonly type: 'toggleWatchContacts'; readonly unitId: number }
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
  | { readonly type: 'endTurn' }
  /** After a victory on Hard: go on with survival waves (DESIGN.md 6.29). */
  | { readonly type: 'continueSurvival' };

/** The `type` tag of {@link Action}. */
export type ActionType = Action['type'];

/** Why an action was rejected. */
export type RejectReason =
  /** Unknown type or missing / non-integer fields. */
  | 'malformedAction'
  | 'gameOver'
  /** Only a game won on Hard can go on in survival. */
  | 'cannotContinue'
  /** Only allowed during planning. */
  | 'notPlanning'
  /** Only allowed during a wave. */
  | 'notInWave'
  | 'unknownUnit'
  /** The unit exists but this action does not apply to its kind. */
  | 'wrongUnitKind'
  /**
   * The unit is not ready (in reserve, packing, travelling or digging in), or
   * it has a move or return order (DESIGN.md 6.6).
   */
  | 'unitNotReady'
  /** Another unit's order already leads to that hex (DESIGN.md 6.6). */
  | 'destinationTaken'
  /** The unit is still in reserve: cancel its placement instead (DESIGN.md 6.6). */
  | 'notDeployed'
  /** The unit has no move, return or placement order to cancel. */
  | 'noUnitOrder'
  /** The unit already packs up or travels: its order can only be changed (DESIGN.md 6.31). */
  | 'orderBegun'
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
  /** An outpost attacks only enemies on the hexes next to it. */
  | 'notAdjacent'
  /** Outposts do not engage flying enemies. */
  | 'targetFlies'
  /** Only a hidden outpost can make a surprise attack. */
  | 'outpostNotHidden'
  | 'noDrones'
  | 'alreadyLaunched'
  | 'uavNotReady'
  | 'uavNotFlying'
  /** The UAV's last turn of flight: it returns to recharge anyway (DESIGN.md 6.11). */
  | 'uavReturning'
  /** The pending order (UAV or deployment) is already exactly this one. */
  | 'orderUnchanged'
  /** The wing has no pending UAV order to cancel. */
  | 'noUavOrder'
  | 'sameLoiterCenter'
  /** The mission has all the points it can have (DESIGN.md 6.15). */
  | 'missionFull'
  | 'missionPointTaken'
  /** That hex is not a point of the mission. */
  | 'noMissionPoint'
  /** The wing has no mission, or none of its points is in range. */
  | 'noMission'
  /** The UAV is not flying its route, so there is nothing to hold or continue. */
  | 'missionNotFlying'
  | 'uavNotLost'
  | 'uavAlreadyOrdered'
  /** A revealed outpost cannot hold fire (DESIGN.md 6.11). */
  | 'outpostRevealed'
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
  moveUnit: ['unitId', 'hex'],
  returnUnit: ['unitId'],
  cancelUnitOrder: ['unitId'],
  startWave: [],
  strike: ['unitId', 'enemyId'],
  strikeMine: ['unitId', 'hex'],
  scout: ['unitId', 'hex'],
  attack: ['unitId', 'enemyId'],
  launchUav: ['unitId', 'hex'],
  retaskUav: ['unitId', 'hex'],
  followEnemy: ['unitId', 'enemyId'],
  recallUav: ['unitId'],
  cancelUavOrder: ['unitId'],
  addMissionPoint: ['unitId', 'hex'],
  removeMissionPoint: ['unitId', 'hex'],
  clearMission: ['unitId'],
  launchMission: ['unitId'],
  toggleMissionHold: ['unitId'],
  toggleAutoLaunch: ['unitId'],
  toggleWatchContacts: ['unitId'],
  orderUav: ['unitId'],
  toggleHold: ['unitId'],
  togglePriority: ['unitId'],
  buyTruck: [],
  recallTruck: ['truckId'],
  toggleHoldConvoy: [],
  endTurn: [],
  continueSurvival: [],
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
  if (action.type === 'continueSurvival') {
    return canContinue(state) ? null : 'cannotContinue';
  }
  if (state.phase === 'over') {
    return 'gameOver';
  }
  const rules = rulesFor(state);
  const grid = getGrid(state.map.width, state.map.height);
  const planning = state.phase === 'planning';
  switch (action.type) {
    case 'place': {
      if (!isHexIndex(grid, action.hex)) return 'invalidHex';
      const problem = destinationProblem(state, rules, action.hex);
      if (problem !== null) return problem;
      if (state.supply < rules.units[action.unit].cost) return 'notEnoughSupply';
      return null;
    }
    case 'moveUnit': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.deploy === 'diggingIn') return 'unitNotReady';
      if (!isHexIndex(grid, action.hex)) return 'invalidHex';
      if (u.destination === action.hex) return 'orderUnchanged';
      return destinationProblem(state, rules, action.hex);
    }
    case 'returnUnit': {
      if (!planning) return 'notPlanning';
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.deploy === 'reserve') return 'notDeployed';
      return isReturning(state, u) ? 'orderUnchanged' : null;
    }
    case 'cancelUnitOrder': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.destination === null) return 'noUnitOrder';
      return orderPending(u) ? null : 'orderBegun';
    }
    case 'startWave':
      return planning ? null : 'notPlanning';
    case 'attack': {
      if (planning) return 'notInWave';
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'outpost') return 'wrongUnitKind';
      if (!isReady(u)) return 'unitNotReady';
      if (u.revealed) return 'outpostNotHidden';
      const e = findEnemy(state, action.enemyId);
      if (!e?.detected) return 'enemyNotVisible';
      if (isAirborne(rules, e.kind)) return 'targetFlies';
      return hexDistance(grid, u.hex, e.hex) === 1 ? null : 'notAdjacent';
    }
    case 'strike':
    case 'strikeMine':
    case 'scout': {
      if (planning) return 'notInWave';
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'fpv') return 'wrongUnitKind';
      // Not ready means idle (DESIGN.md 6.6).
      if (!isReady(u)) return 'unitNotReady';
      let target: HexIndex;
      if (action.type === 'strike') {
        const e = findEnemy(state, action.enemyId);
        // Hidden and missing enemies look the same (DESIGN.md 5.20).
        if (!e?.detected) return 'enemyNotVisible';
        target = e.hex;
      } else if (action.type === 'scout') {
        if (!isHexIndex(grid, action.hex)) return 'invalidHex';
        target = action.hex;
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
      if (!canFly(u)) return 'unitNotReady';
      if (!isHexIndex(grid, action.hex)) return 'invalidHex';
      // One standing order per wing; a new one replaces it (DESIGN.md 6.3, 5.33).
      const kind = action.type === 'launchUav' ? 'launch' : 'retask';
      if (kind === 'launch') {
        if (u.uav.status !== 'ready') return 'uavNotReady';
      } else {
        if (u.uav.status !== 'flying') return 'uavNotFlying';
        if (isLastFlightTurn(u.uav)) return 'uavReturning';
        if (u.uav.center === action.hex) return 'sameLoiterCenter';
      }
      if (hexDistance(grid, u.hex, action.hex) > rules.units.recon.uavRange) return 'outOfRange';
      if (u.order?.kind === kind && u.order.hex === action.hex) return 'orderUnchanged';
      return null;
    }
    case 'followEnemy': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (planning) return 'notInWave';
      if (!canFly(u)) return 'unitNotReady';
      if (u.uav.status === 'flying' && isLastFlightTurn(u.uav)) return 'uavReturning';
      if (u.uav.status !== 'flying' && u.uav.status !== 'ready') return 'uavNotReady';
      const e = findEnemy(state, action.enemyId);
      if (!e?.detected) return 'enemyNotVisible';
      if (followCenter(rules, grid, u, e.hex) === null) return 'outOfRange';
      if (u.order?.kind === 'follow' && u.order.enemyId === e.id) return 'orderUnchanged';
      const plan = missionPlanOf(state, rules, grid, u);
      return plan.kind === 'follow' && plan.enemyId === e.id ? 'orderUnchanged' : null;
    }
    case 'recallUav': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (!canFly(u)) return 'unitNotReady';
      if (u.uav.status !== 'flying') return 'uavNotFlying';
      if (isLastFlightTurn(u.uav)) return 'uavReturning';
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
    case 'addMissionPoint': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (!isHexIndex(grid, action.hex)) return 'invalidHex';
      const base = missionBase(state, u);
      if (base === null) return 'unitNotReady';
      if (u.mission.includes(action.hex)) return 'missionPointTaken';
      if (u.mission.length >= rules.units.recon.missionPoints) return 'missionFull';
      return hexDistance(grid, base, action.hex) > rules.units.recon.uavRange ? 'outOfRange' : null;
    }
    case 'removeMissionPoint': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      return u.mission.includes(action.hex) ? null : 'noMissionPoint';
    }
    case 'clearMission': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      return u.mission.length === 0 ? 'noMission' : null;
    }
    case 'launchMission': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      if (!canFly(u)) return 'unitNotReady';
      if (u.uav.status !== 'ready') return 'uavNotReady';
      if (missionRoute(rules, grid, u).length === 0) return 'noMission';
      // With Launch on Auto it is launched anyway.
      return u.autoLaunch || u.order?.kind === 'mission' ? 'orderUnchanged' : null;
    }
    case 'toggleMissionHold': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'recon') return 'wrongUnitKind';
      return canToggleHold(missionPlanOf(state, rules, grid, u)) ? null : 'missionNotFlying';
    }
    case 'toggleAutoLaunch':
    case 'toggleWatchContacts': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      return u.kind === 'recon' ? null : 'wrongUnitKind';
    }
    case 'toggleHold': {
      const u = needUnit(state, action.unitId);
      if (typeof u === 'string') return u;
      if (u.kind !== 'outpost') return 'wrongUnitKind';
      return u.revealed ? 'outpostRevealed' : null;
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

/** Actions on a recon wing's UAV mission (DESIGN.md 6.15). */
type MissionAction = Extract<
  Action,
  {
    readonly type:
      | 'addMissionPoint'
      | 'removeMissionPoint'
      | 'clearMission'
      | 'launchMission'
      | 'toggleMissionHold'
      | 'toggleAutoLaunch'
      | 'toggleWatchContacts';
  }
>;

/** Applies a legal mission action. */
function performMission(ctx: Ctx, action: MissionAction, u: ReconWing): void {
  switch (action.type) {
    case 'addMissionPoint':
      addMissionPoint(ctx, u, action.hex);
      return;
    case 'removeMissionPoint':
      removeMissionPoint(ctx, u, action.hex);
      return;
    case 'clearMission':
      clearMission(ctx, u);
      return;
    case 'launchMission': {
      const hex = missionRoute(ctx.rules, ctx.grid, u)[0];
      if (hex !== undefined) placeUavOrder(ctx, u, { kind: 'mission', hex });
      return;
    }
    case 'toggleMissionHold':
      toggleMissionHold(ctx, u);
      return;
    case 'toggleAutoLaunch':
      // The player has chosen: dropping a recall brings nothing back.
      if (u.order?.kind === 'recall') u.order = { kind: 'recall', hex: null };
      setAutoLaunch(ctx, u, !u.autoLaunch, 'player');
      return;
    case 'toggleWatchContacts':
      u.watchContacts = !u.watchContacts;
      if (!u.watchContacts) u.follow = null;
      emit(ctx, {
        type: 'watchContactsToggled',
        unitId: u.id,
        watchContacts: u.watchContacts,
      });
      return;
  }
}

/** Applies a legal action to the working context. */
function perform(ctx: Ctx, action: Action): void {
  const { s } = ctx;
  switch (action.type) {
    case 'place':
      placeUnit(ctx, action.unit, action.hex);
      return;
    case 'moveUnit': {
      const u = findUnit(s, action.unitId);
      if (u) orderMove(ctx, u, action.hex);
      return;
    }
    case 'returnUnit': {
      const u = findUnit(s, action.unitId);
      if (u) orderReturn(ctx, u);
      return;
    }
    case 'cancelUnitOrder': {
      const u = findUnit(s, action.unitId);
      if (u) cancelUnitOrder(ctx, u);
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
    case 'scout': {
      const u = findUnit(s, action.unitId);
      if (u?.kind === 'fpv') {
        scoutWithDrone(ctx, u, action.hex);
        endCheck(ctx);
      }
      return;
    }
    case 'attack': {
      const u = findUnit(s, action.unitId);
      const e = findEnemy(s, action.enemyId);
      if (u?.kind === 'outpost' && e) {
        surpriseAttack(ctx, u, e);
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
    case 'followEnemy': {
      const u = findUnit(s, action.unitId);
      const e = findEnemy(s, action.enemyId);
      if (u?.kind === 'recon' && e) orderFollow(ctx, u, e);
      return;
    }
    case 'recallUav': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      orderRecall(ctx, u);
      return;
    }
    case 'cancelUavOrder': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      cancelUavOrder(ctx, u);
      return;
    }
    case 'addMissionPoint':
    case 'removeMissionPoint':
    case 'clearMission':
    case 'launchMission':
    case 'toggleMissionHold':
    case 'toggleAutoLaunch':
    case 'toggleWatchContacts': {
      const u = findUnit(s, action.unitId);
      if (u?.kind === 'recon') performMission(ctx, action, u);
      return;
    }
    case 'orderUav': {
      const u = findUnit(s, action.unitId);
      if (u?.kind !== 'recon') return;
      orderReplacementUav(ctx, u, false);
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
    case 'continueSurvival':
      continueSurvival(ctx);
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
