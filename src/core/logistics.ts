/**
 * Logistics: the truck fleet (DESIGN.md section 2).
 *
 * Supply sits in one pool at the warehouse. Trucks carry it to the front as
 * crates: 1 crate = 1 FPV drone, a replacement UAV = 2 crates. Every turn's
 * logistics step (DESIGN.md 2.5 step 10) first dispatches idle trucks to open
 * requests in dispatch order, then moves every truck in transit, in truck id
 * order. Routes use only what the player knows (`knowledge.ts`), so a truck
 * can drive into an undetected enemy and be ambushed, or onto a hidden mine
 * (DESIGN.md 5.28). Every hex a truck enters is stamped in the truck traffic
 * that sappers mine (`mines.ts`).
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { markDetected } from './detection.ts';
import { addSupply, spendSupply } from './economy.ts';
import type { Grid, HexIndex } from './hex.ts';
import { truckCostField, truckRoutesFromWarehouse } from './knowledge.ts';
import { stampTruckTraffic, triggerMine } from './mines.ts';
import { findPath, type ShortestPaths } from './pathfinding.ts';
import { findUnit, groundEnemiesAt, isReady } from './queries.ts';
import { moveCost } from './rules.ts';
import type { Enemy, FpvSpot, GameState, PlayerUnit, ReconWing, Truck } from './state.ts';
import { leaveWreck } from './wrecks.ts';

/** What a supply request asks for. */
export type CargoKind = 'drones' | 'uav';

/** An open supply request (DESIGN.md 2.3). */
export interface SupplyRequest {
  readonly unitId: number;
  readonly unitKind: 'fpv' | 'recon';
  readonly hex: HexIndex;
  readonly cargo: CargoKind;
  /** Crates the unit needs in total. */
  readonly crates: number;
  /** Fewest crates worth a trip: 1 for drones, all of them for a UAV. */
  readonly minCrates: number;
  readonly priority: boolean;
  /** FPV stock (sort key), or `null` for a UAV order. */
  readonly stock: number | null;
}

/** A request with its route from the warehouse. */
export interface RankedRequest extends SupplyRequest {
  /** True if a truck can currently reach the unit. */
  readonly reachable: boolean;
  /** Route cost from the warehouse, or `null` if unreachable. */
  readonly routeCost: number | null;
}

/** Trucks owned plus trucks on order (counts against the fleet limit). */
export function fleetSize(state: GameState): number {
  return state.trucks.length + state.trucksOnOrder;
}

/** Crates an FPV spot needs to reach full stock. */
function fpvCratesNeeded(rules: Rules, spot: FpvSpot): number {
  const missing = rules.units.fpv.maxStock - spot.stock;
  return Math.max(0, Math.ceil(missing / rules.logistics.dronesPerCrate));
}

/**
 * The request a unit currently has, ignoring whether a truck serves it. A
 * unit that is not ready makes no request (DESIGN.md 6.6).
 */
export function requestFor(rules: Rules, unit: PlayerUnit): SupplyRequest | null {
  if (!isReady(unit)) {
    return null;
  }
  if (unit.kind === 'fpv') {
    const crates = fpvCratesNeeded(rules, unit);
    return crates > 0
      ? {
          unitId: unit.id,
          unitKind: 'fpv',
          hex: unit.hex,
          cargo: 'drones',
          crates,
          minCrates: 1,
          priority: unit.priority,
          stock: unit.stock,
        }
      : null;
  }
  if (unit.kind === 'recon' && unit.uav.status === 'lost' && unit.uav.ordered) {
    const crates = rules.units.recon.replacementCrates;
    return {
      unitId: unit.id,
      unitKind: 'recon',
      hex: unit.hex,
      cargo: 'uav',
      crates,
      minCrates: crates,
      priority: unit.priority,
      stock: null,
    };
  }
  return null;
}

/** Id of the truck serving a unit, or `null`. */
export function servingTruck(state: GameState, unitId: number): number | null {
  const t = state.trucks.find((x) => x.status === 'outbound' && x.targetUnitId === unitId);
  return t ? t.id : null;
}

/**
 * Open requests (not served by any truck) in dispatch order (DESIGN.md 2.3):
 * Priority units first; then FPV spots by lowest stock, then UAV orders; ties
 * by shortest route, then unit id. Unreachable requests sort last.
 */
export function rankedRequests(
  state: GameState,
  rules: Rules,
  routes: ShortestPaths,
): RankedRequest[] {
  const out: RankedRequest[] = [];
  for (const u of state.units) {
    const req = requestFor(rules, u);
    if (!req || servingTruck(state, u.id) !== null) {
      continue;
    }
    const d = routes.dist[u.hex] ?? Infinity;
    const reachable = d !== Infinity;
    out.push({ ...req, reachable, routeCost: reachable ? d : null });
  }
  return out.sort(
    (a, b) =>
      Number(b.reachable) - Number(a.reachable) ||
      Number(b.priority) - Number(a.priority) ||
      cargoRank(a.cargo) - cargoRank(b.cargo) ||
      (a.stock ?? 0) - (b.stock ?? 0) ||
      (a.routeCost ?? 0) - (b.routeCost ?? 0) ||
      a.unitId - b.unitId,
  );
}

function cargoRank(cargo: CargoKind): number {
  return cargo === 'drones' ? 0 : 1;
}

/**
 * Dispatch (DESIGN.md 2.3): every idle truck, in id order, takes the best open
 * request. It loads `min(capacity, crates needed)` crates, as many as the pool
 * can pay for, and pays at loading. If the best request cannot be paid for
 * (fewer than its minimum crates affordable), dispatch stops for this step so
 * the queue order is kept (DESIGN.md 5.8); a UAV order needs both crates
 * (5.9). Nothing is dispatched under Hold convoy.
 */
export function dispatchTrucks(ctx: Ctx): void {
  const { s, rules } = ctx;
  if (s.holdConvoy) {
    return;
  }
  const idle = s.trucks.filter((t) => t.status === 'idle');
  if (idle.length === 0) {
    return;
  }
  const queue = rankedRequests(s, rules, truckRoutesFromWarehouse(s, rules, ctx.grid)).filter(
    (r) => r.reachable,
  );
  const { truckCapacity, crateCost } = rules.logistics;
  for (const truck of idle) {
    const req = queue[0];
    if (!req) {
      return;
    }
    const affordable = Math.floor(s.supply / crateCost);
    const crates = Math.min(truckCapacity, req.crates, affordable);
    if (crates < req.minCrates || crates <= 0) {
      startSupplyWaits(ctx, queue);
      return;
    }
    queue.shift();
    const target = findUnit(s, req.unitId);
    if (target?.kind === 'recon') target.supplyWait = false;
    const cost = crates * crateCost;
    spendSupply(ctx, cost);
    truck.status = 'outbound';
    truck.targetUnitId = req.unitId;
    truck.cargo = crates;
    emit(ctx, { type: 'truckDispatched', truckId: truck.id, unitId: req.unitId, crates, cost });
  }
}

/**
 * Dispatch stopped because the pool cannot pay for the best request: every
 * UAV request still queued cannot be paid for either (it needs more crates
 * than an unpaid drone request, or as many as an unpaid UAV request). Each
 * wing whose request was not already waiting starts waiting, with an event
 * (DESIGN.md 6.9).
 */
function startSupplyWaits(ctx: Ctx, queue: readonly RankedRequest[]): void {
  for (const req of queue) {
    if (req.cargo !== 'uav') continue;
    const wing = findUnit(ctx.s, req.unitId);
    if (wing?.kind !== 'recon' || wing.supplyWait) continue;
    wing.supplyWait = true;
    emit(ctx, {
      type: 'uavOrderWaiting',
      unitId: wing.id,
      cost: req.crates * ctx.rules.logistics.crateCost,
    });
  }
}

/** True if a unit is still a valid delivery target for a truck (ready, DESIGN.md 6.6). */
function isValidTarget(unit: PlayerUnit | undefined): unit is FpvSpot | ReconWing {
  if (!unit || !isReady(unit)) {
    return false;
  }
  return unit.kind === 'fpv' || (unit.kind === 'recon' && unit.uav.status === 'lost');
}

/** Sends a truck back to the warehouse, keeping its cargo for a refund. */
function turnBack(ctx: Ctx, truck: Truck, reason: 'recalled' | 'targetLost'): void {
  truck.status = 'returning';
  truck.targetUnitId = null;
  emit(ctx, { type: 'truckTurnedBack', truckId: truck.id, hex: truck.hex, reason });
}

/** A truck reaching the warehouse: surplus refunded, truck idle. */
function arriveAtWarehouse(ctx: Ctx, truck: Truck): void {
  const refund = truck.cargo * ctx.rules.logistics.crateCost;
  if (refund > 0) {
    addSupply(ctx, refund);
  }
  truck.cargo = 0;
  truck.status = 'idle';
  truck.targetUnitId = null;
  truck.hex = ctx.s.map.warehouse;
  emit(ctx, { type: 'truckReturned', truckId: truck.id, refund });
}

/**
 * Delivers cargo on entering the target's hex (DESIGN.md 2.4): drones up to
 * the spot's maximum, or a replacement UAV, ready to launch at once (DESIGN.md
 * 6.9). Surplus stays
 * on the truck, which turns for home.
 */
function deliver(ctx: Ctx, truck: Truck, unit: FpvSpot | ReconWing): void {
  const { logistics, units } = ctx.rules;
  let used: number;
  let cargo: 'drones' | 'uav';
  if (unit.kind === 'fpv') {
    const room = units.fpv.maxStock - unit.stock;
    const drones = Math.max(0, Math.min(room, truck.cargo * logistics.dronesPerCrate));
    used = Math.ceil(drones / logistics.dronesPerCrate);
    unit.stock += drones;
    ctx.s.stats.dronesDelivered += drones;
    cargo = 'drones';
  } else {
    used = units.recon.replacementCrates;
    unit.uav = { status: 'ready' };
    cargo = 'uav';
  }
  const surplus = truck.cargo - used;
  truck.cargo = surplus;
  truck.status = 'returning';
  truck.targetUnitId = null;
  emit(ctx, {
    type: 'truckDelivered',
    truckId: truck.id,
    unitId: unit.id,
    hex: unit.hex,
    cargo,
    crates: used,
    surplus,
  });
}

/** Removes a destroyed truck. */
function removeTruck(ctx: Ctx, truck: Truck): void {
  ctx.s.trucks = ctx.s.trucks.filter((t) => t.id !== truck.id);
  ctx.s.stats.trucksLost++;
  leaveWreck(ctx, 'truck', truck.hex);
}

/**
 * An enemy entering (or spawning on) a hex destroys every truck there, except
 * at the warehouse where trucks are safe (DESIGN.md 2.1 and 2.5 step 3).
 */
export function overrunTrucksAt(ctx: Ctx, hex: HexIndex, enemy: Enemy): void {
  if (hex === ctx.s.map.warehouse) {
    return;
  }
  for (const truck of ctx.s.trucks.filter((t) => t.hex === hex)) {
    removeTruck(ctx, truck);
    emit(ctx, {
      type: 'truckOverrun',
      truckId: truck.id,
      hex,
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      cargoLost: truck.cargo,
    });
  }
}

/**
 * A truck that steps into a hex holding undetected ground enemies is
 * ambushed (DESIGN.md 2.5 step 10): destroyed with its cargo, and every
 * ground enemy in that hex becomes detected for this turn (DESIGN.md 5.12).
 * Flying scouts never ambush (DESIGN.md 5.27).
 */
function ambush(ctx: Ctx, truck: Truck, enemies: Enemy[]): void {
  const first = enemies[0];
  if (!first) {
    return;
  }
  removeTruck(ctx, truck);
  emit(ctx, {
    type: 'truckAmbushed',
    truckId: truck.id,
    hex: truck.hex,
    enemyId: first.id,
    enemyKind: first.kind,
    cargoLost: truck.cargo,
  });
  for (const e of enemies) {
    markDetected(ctx, e, 'ambush');
  }
}

/** Where a truck is heading now: the target's hex, the warehouse, or nowhere. */
export function truckDestination(state: GameState, truck: Truck): HexIndex | null {
  if (truck.status === 'returning') {
    return state.map.warehouse;
  }
  if (truck.status === 'outbound' && truck.targetUnitId !== null) {
    return findUnit(state, truck.targetUnitId)?.hex ?? null;
  }
  return null;
}

/** The route a truck would drive now (player knowledge), or `null`. */
export function plannedRoute(
  state: GameState,
  rules: Rules,
  grid: Grid,
  truck: Truck,
): HexIndex[] | null {
  const dest = truckDestination(state, truck);
  if (dest === null) {
    return null;
  }
  return findPath(grid, truck.hex, dest, truckCostField(state, rules, grid));
}

/**
 * Moves one truck for this turn (DESIGN.md 2.4): up to `truckMovePoints` of
 * vehicle terrain cost, re-routing before every step. Delivers on entering the
 * target's hex and keeps driving home with the points left (DESIGN.md 5.13).
 * Each hex entered is stamped as truck traffic; a hidden mine there destroys
 * the truck before any ambush (DESIGN.md 5.28).
 */
function moveTruck(ctx: Ctx, truck: Truck): void {
  const { s, rules, grid } = ctx;
  let points = rules.logistics.truckMovePoints;
  // Each iteration either changes status, moves one hex, or returns; the step
  // cap is a safety net against an unexpected loop.
  for (let guard = 0; guard < 4 * grid.size; guard++) {
    if (truck.status === 'idle') {
      return;
    }
    if (truck.status === 'outbound') {
      const target = truck.targetUnitId === null ? undefined : findUnit(s, truck.targetUnitId);
      if (!isValidTarget(target)) {
        turnBack(ctx, truck, 'targetLost');
        continue;
      }
      if (truck.hex === target.hex) {
        deliver(ctx, truck, target);
        continue;
      }
    } else if (truck.hex === s.map.warehouse) {
      arriveAtWarehouse(ctx, truck);
      return;
    }
    const route = plannedRoute(s, rules, grid, truck);
    const next = route?.[0];
    if (next === undefined) {
      emit(ctx, { type: 'truckBlocked', truckId: truck.id, hex: truck.hex });
      return;
    }
    const cost = moveCost(rules, 'vehicle', s.map.terrain[next] ?? 'river');
    if (cost > points) {
      return;
    }
    points -= cost;
    const from = truck.hex;
    truck.hex = next;
    emit(ctx, { type: 'truckMoved', truckId: truck.id, from, to: next });
    stampTruckTraffic(ctx, next);
    if (triggerMine(ctx, truck)) {
      return;
    }
    const hidden = groundEnemiesAt(s, rules, next);
    if (hidden.length > 0) {
      ambush(ctx, truck, hidden);
      return;
    }
  }
}

/** Moves every truck in transit, in truck id order. */
export function moveTrucks(ctx: Ctx): void {
  for (const truck of [...ctx.s.trucks].sort((a, b) => a.id - b.id)) {
    if (truck.status !== 'idle' && ctx.s.trucks.includes(truck)) {
      moveTruck(ctx, truck);
    }
  }
}

/** Turn step 10 (DESIGN.md 2.5): dispatch, then move. */
export function runLogistics(ctx: Ctx): void {
  dispatchTrucks(ctx);
  moveTrucks(ctx);
}

/** Creates a new idle truck at the warehouse. */
function addTruck(ctx: Ctx): Truck {
  const truck: Truck = {
    id: ctx.s.nextId++,
    hex: ctx.s.map.warehouse,
    status: 'idle',
    targetUnitId: null,
    cargo: 0,
  };
  ctx.s.trucks.push(truck);
  return truck;
}

/** Adds the starting fleet (DESIGN.md 2.1). */
export function addStartingTrucks(ctx: Ctx): void {
  for (let i = 0; i < ctx.rules.logistics.startTrucks; i++) {
    addTruck(ctx);
  }
}

/**
 * Buys a truck (DESIGN.md 2.1): ready at once during planning, at the next
 * upkeep during a wave. Callers check cost and fleet limit.
 */
export function buyTruck(ctx: Ctx): void {
  const cost = ctx.rules.logistics.truckCost;
  spendSupply(ctx, cost);
  if (ctx.s.phase === 'wave') {
    ctx.s.trucksOnOrder++;
    emit(ctx, { type: 'truckBought', truckId: null, cost });
  } else {
    const truck = addTruck(ctx);
    emit(ctx, { type: 'truckBought', truckId: truck.id, cost });
  }
}

/** Upkeep: trucks bought last turn join the fleet (DESIGN.md 2.5 step 8). */
export function joinOrderedTrucks(ctx: Ctx): void {
  for (; ctx.s.trucksOnOrder > 0; ctx.s.trucksOnOrder--) {
    const truck = addTruck(ctx);
    emit(ctx, { type: 'truckJoined', truckId: truck.id });
  }
}

/**
 * Recall (DESIGN.md 2.4): an outbound truck turns back now; its cargo is
 * refunded on arrival (at once if it is still at the warehouse; DESIGN.md
 * 5.15).
 */
export function recallTruck(ctx: Ctx, truck: Truck): void {
  emit(ctx, { type: 'truckRecalled', truckId: truck.id, hex: truck.hex });
  turnBack(ctx, truck, 'recalled');
  if (truck.hex === ctx.s.map.warehouse) {
    arriveAtWarehouse(ctx, truck);
  }
}

/**
 * Wave cleared (DESIGN.md 2.6): every truck in transit is back at the
 * warehouse at once and its cargo is refunded.
 */
export function returnAllTrucks(ctx: Ctx): void {
  for (const truck of ctx.s.trucks) {
    if (truck.status !== 'idle') {
      arriveAtWarehouse(ctx, truck);
    }
  }
}

/**
 * Lull restock (DESIGN.md 2.6): fills every FPV spot to full stock, priority
 * spots first, then unit order, paying `crateCost` per crate as far as the
 * pool allows. FPV spots only, reachable or not (DESIGN.md 5.16).
 */
export function lullRestock(ctx: Ctx): void {
  const { s, rules } = ctx;
  const { crateCost, dronesPerCrate } = rules.logistics;
  const spots = s.units
    .filter((u): u is FpvSpot => u.kind === 'fpv')
    .sort((a, b) => Number(b.priority) - Number(a.priority) || a.id - b.id);
  for (const spot of spots) {
    const need = fpvCratesNeeded(rules, spot);
    const crates = Math.min(need, Math.floor(s.supply / crateCost));
    if (crates <= 0) {
      continue;
    }
    const drones = Math.min(rules.units.fpv.maxStock - spot.stock, crates * dronesPerCrate);
    const cost = crates * crateCost;
    spendSupply(ctx, cost);
    spot.stock += drones;
    s.stats.dronesDelivered += drones;
    emit(ctx, { type: 'lullRestock', unitId: spot.id, drones, cost });
  }
}
