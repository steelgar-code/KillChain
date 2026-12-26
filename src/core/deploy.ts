/**
 * Deployment of game units (DESIGN.md 6.6, turn counting in 5.35).
 *
 * Game units no longer appear or move instantly. Every change is an
 * **order**, given in planning or, except for a return order, during a wave
 * (DESIGN.md 6.31):
 *
 * - **placement order** (`place`): a new unit, paid when ordered, waits in
 *   reserve at the warehouse; until it sets off, cancelling it refunds the
 *   full price, and its hex can be changed for free;
 * - **move order** (`moveUnit`): a deployed unit goes to another hex;
 * - **return order** (`returnUnit`): a deployed unit drives back to the
 *   warehouse and its full price is refunded when it arrives.
 *
 * When the wave starts, new units set off from the warehouse at once; units
 * with a move or return order spend the first turn packing up. Orders given
 * during a wave begin the same way at the next upkeep, as a bought truck
 * joins the fleet: until then the unit still acts. Travelling
 * units move in the logistics step after the trucks (DESIGN.md 2.5 step 10),
 * like trucks: `travelMovePoints` per turn of vehicle terrain cost, routed
 * over what the player knows and re-routed before every step. A unit that
 * reaches its hex spends the rest of that turn digging in and is ready at
 * the next upkeep (step 8). Packing also ends at an upkeep.
 *
 * A travelling unit is exposed like a truck: a hidden mine or an undetected
 * enemy on the hex it enters destroys it (ambush), and enemies that enter
 * its hex overrun it (`ai.ts`). When a wave is cleared, every unit still
 * packing, travelling or digging in finishes at once.
 *
 * @module
 */
import type { Rules, TerrainId, UnitKind } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { markDetected } from './detection.ts';
import { addSupply, spendSupply } from './economy.ts';
import { startXp } from './experience.ts';
import type { Grid, HexIndex } from './hex.ts';
import { truckCostField } from './knowledge.ts';
import { isBuildableHex } from './map-gen.ts';
import { detonateHiddenMine } from './mines.ts';
import { findPath, type CostField } from './pathfinding.ts';
import { groundEnemiesAt, isAirborne, isStanding, unitAt } from './queries.ts';
import { moveCost } from './rules.ts';
import type { Enemy, GameState, PlayerUnit } from './state.ts';
import { cancelUavOrder, recallUav } from './uav.ts';
import { leaveWreck } from './wrecks.ts';

/** Why a hex cannot be the destination of an order now (DESIGN.md 6.6). */
export type DestinationProblem = 'notBuildable' | 'hexOccupied' | 'destinationTaken';

/**
 * True while a unit's order has not begun: it waits for the start of the wave
 * or, during a wave, for the next upkeep. Until then it can be cancelled.
 */
export function orderPending(unit: Pick<PlayerUnit, 'deploy' | 'destination'>): boolean {
  return unit.destination !== null && (unit.deploy === 'reserve' || unit.deploy === 'ready');
}

/** Hexes with a spotted ground enemy unit; hidden ones are not given away. */
function spottedOnGround(state: GameState, rules: Rules): Set<HexIndex> {
  return new Set(
    state.enemies.filter((e) => e.detected && !isAirborne(rules, e.kind)).map((e) => e.hex),
  );
}

/**
 * Checks a hex as the destination of a placement or move order: it must be
 * buildable, no unit and no spotted ground enemy unit may stand on it, and no
 * other order may lead there. The caller checks that the hex is on the map.
 */
export function destinationProblem(
  state: GameState,
  rules: Rules,
  hex: HexIndex,
): DestinationProblem | null {
  if (!isBuildableHex(state.map, rules, hex)) return 'notBuildable';
  if (unitAt(state, hex) || spottedOnGround(state, rules).has(hex)) return 'hexOccupied';
  if (state.units.some((u) => u.destination === hex)) return 'destinationTaken';
  return null;
}

/**
 * Every hex that can be the destination of a new order now, ascending (see
 * {@link destinationProblem}).
 */
export function freeDestinations(state: GameState, rules: Rules, grid: Grid): HexIndex[] {
  const taken = spottedOnGround(state, rules);
  for (const u of state.units) {
    if (isStanding(u)) taken.add(u.hex);
    if (u.destination !== null) taken.add(u.destination);
  }
  const out: HexIndex[] = [];
  for (let h = 0; h < grid.size; h++) {
    if (!taken.has(h) && isBuildableHex(state.map, rules, h)) out.push(h);
  }
  return out;
}

/** True if a unit's order sends it back to the warehouse. */
export function isReturning(state: GameState, unit: PlayerUnit): boolean {
  return unit.destination === state.map.warehouse;
}

/**
 * The route a unit with a destination would travel now (player knowledge,
 * as for trucks), excluding its own hex; `null` without a destination or
 * when no route exists. Pass `cost` to reuse one truck cost field.
 */
export function deployRoute(
  state: GameState,
  rules: Rules,
  grid: Grid,
  unit: PlayerUnit,
  cost?: CostField,
): HexIndex[] | null {
  if (unit.destination === null) return null;
  return findPath(grid, unit.hex, unit.destination, cost ?? truckCostField(state, rules, grid));
}

/**
 * Turns a traveller with `movePoints` per turn needs to drive `route` (the
 * hexes still to enter, as in the view), counted like {@link travel} and the
 * truck move: each turn it enters hexes while their vehicle terrain cost
 * fits in the points left. `Infinity` if a hex can never be entered (no
 * vehicle cost, or a cost above `movePoints`); 0 for an empty route. A read
 * helper for clients (timing tags; DESIGN.md 6.6): re-routing on the way can
 * change the real count.
 */
export function travelTurns(
  rules: Pick<Rules, 'terrain'>,
  terrain: readonly TerrainId[],
  movePoints: number,
  route: readonly HexIndex[],
): number {
  let turns = 0;
  let points = 0;
  for (const hex of route) {
    const cost = rules.terrain[terrain[hex] ?? 'river'].moveCost.vehicle ?? Infinity;
    if (!(cost <= movePoints)) return Infinity;
    if (turns === 0 || cost > points) {
      turns++;
      points = movePoints;
    }
    points -= cost;
  }
  return turns;
}

/** Creates the state of a new unit of a kind, in reserve at the warehouse. */
function newUnit(ctx: Ctx, kind: UnitKind, destination: HexIndex): PlayerUnit {
  const { s, rules } = ctx;
  const base = {
    id: s.nextId++,
    hex: s.map.warehouse,
    deploy: 'reserve',
    destination,
    xp: startXp(rules, s, kind),
  } as const;
  switch (kind) {
    case 'fpv':
      return {
        ...base,
        kind: 'fpv',
        stock: rules.units.fpv.startStock,
        launches: 0,
        priority: false,
        dudStreak: 0,
        searched: null,
      };
    case 'recon':
      return {
        ...base,
        kind: 'recon',
        uav: { status: 'ready' },
        order: null,
        priority: false,
        supplyWait: false,
        mission: [],
        // The player starts every UAV by hand first (DESIGN.md 6.22).
        autoLaunch: false,
        watchContacts: true,
        lastPoint: null,
        paused: false,
        follow: null,
        passed: [],
      };
    case 'outpost':
      return {
        ...base,
        kind: 'outpost',
        hp: rules.units.outpost.maxHp,
        // Quiet until the player lets it fire (DESIGN.md 6.10).
        holdFire: true,
        revealed: false,
        attacked: false,
      };
  }
}

/**
 * Placement order (DESIGN.md 6.6): pays the price now and puts a new unit in
 * reserve at the warehouse, bound for `hex`. The caller has validated it.
 */
export function placeUnit(ctx: Ctx, kind: UnitKind, hex: HexIndex): void {
  const cost = ctx.rules.units[kind].cost;
  spendSupply(ctx, cost);
  const unit = newUnit(ctx, kind, hex);
  ctx.s.units.push(unit);
  emit(ctx, { type: 'unitPlaced', unitId: unit.id, unitKind: kind, hex, cost });
}

/**
 * A move or return order replaces the recon wing's pending UAV order: a wing
 * that packs up cannot launch (DESIGN.md 5.35).
 */
function dropUavOrderOf(ctx: Ctx, unit: PlayerUnit): void {
  if (unit.kind === 'recon') cancelUavOrder(ctx, unit);
}

/**
 * Move order (DESIGN.md 6.6): sends a unit to `hex`. For a unit in reserve
 * this changes its placement hex for free; one that is packing or on the road
 * during a wave goes on to the new hex (6.31). The caller has validated it.
 */
export function orderMove(ctx: Ctx, unit: PlayerUnit, hex: HexIndex): void {
  const replaced = unit.destination;
  const order = unit.deploy === 'reserve' ? 'place' : 'move';
  if (order === 'move') dropUavOrderOf(ctx, unit);
  unit.destination = hex;
  emit(ctx, {
    type: 'unitOrdered',
    unitId: unit.id,
    unitKind: unit.kind,
    order,
    from: unit.hex,
    hex,
    replaced,
  });
}

/**
 * Return order (DESIGN.md 6.6): a deployed unit will drive back to the
 * warehouse when the wave starts; its price is refunded on arrival. The
 * caller has validated it.
 */
export function orderReturn(ctx: Ctx, unit: PlayerUnit): void {
  const replaced = unit.destination;
  dropUavOrderOf(ctx, unit);
  unit.destination = ctx.s.map.warehouse;
  emit(ctx, {
    type: 'unitOrdered',
    unitId: unit.id,
    unitKind: unit.kind,
    order: 'return',
    from: unit.hex,
    hex: unit.destination,
    replaced,
  });
}

/**
 * Cancels a unit's order before it begins (DESIGN.md 6.6): a unit in reserve is
 * dropped and its full price refunded (the supply cap applies); a move or
 * return order is simply removed. The caller has validated it.
 */
export function cancelUnitOrder(ctx: Ctx, unit: PlayerUnit): void {
  const destination = unit.destination;
  if (destination === null) return;
  if (unit.deploy === 'reserve') {
    const refund = ctx.rules.units[unit.kind].cost;
    ctx.s.units = ctx.s.units.filter((u) => u.id !== unit.id);
    addSupply(ctx, refund);
    emit(ctx, {
      type: 'placementCancelled',
      unitId: unit.id,
      unitKind: unit.kind,
      hex: destination,
      refund,
    });
    return;
  }
  unit.destination = null;
  emit(ctx, {
    type: 'unitOrderCancelled',
    unitId: unit.id,
    unitKind: unit.kind,
    hex: unit.hex,
    destination,
  });
}

/**
 * Wave start, and every upkeep for the orders given during the turn (DESIGN.md
 * 5.35, 6.31): units in reserve set off from the warehouse (they travel in
 * this turn's logistics step); units with a move or return order start
 * packing up (they travel from the next turn on). The UAV of a wing that
 * packs up comes back, as after a recall.
 */
export function beginDeployments(ctx: Ctx): void {
  for (const u of ctx.s.units) {
    if (u.destination === null || !orderPending(u)) continue;
    if (u.kind === 'recon') recallUav(ctx, u);
    const packing = u.deploy !== 'reserve';
    u.deploy = packing ? 'packing' : 'travelling';
    emit(ctx, {
      type: 'deploymentBegun',
      unitId: u.id,
      unitKind: u.kind,
      hex: u.hex,
      destination: u.destination,
      packing,
    });
  }
}

/**
 * Upkeep (DESIGN.md 2.5 step 8; 5.35): units that spent the last turn
 * packing up now travel (from this turn's logistics step), and units that
 * dug in are ready (they detect in this turn's detection step).
 */
export function advanceDeployments(ctx: Ctx): void {
  for (const u of ctx.s.units) {
    if (u.deploy === 'packing') {
      u.deploy = 'travelling';
    } else if (u.deploy === 'diggingIn') {
      u.deploy = 'ready';
      emit(ctx, { type: 'unitReady', unitId: u.id, unitKind: u.kind, hex: u.hex });
    }
  }
}

/** Removes a destroyed travelling unit. */
function destroyUnit(ctx: Ctx, unit: PlayerUnit): void {
  ctx.s.units = ctx.s.units.filter((u) => u.id !== unit.id);
  ctx.s.stats.unitsLost++;
  leaveWreck(ctx, unit.kind, unit.hex);
}

/** A unit back at the warehouse: removed, its full price refunded (cap applies). */
function returnHome(ctx: Ctx, unit: PlayerUnit): void {
  const refund = ctx.rules.units[unit.kind].cost;
  ctx.s.units = ctx.s.units.filter((u) => u.id !== unit.id);
  addSupply(ctx, refund);
  emit(ctx, { type: 'unitReturned', unitId: unit.id, unitKind: unit.kind, refund });
}

/**
 * The enemy loses track of an outpost that moved to a new hex, and it holds
 * fire there like a new one (DESIGN.md 6.10).
 */
function hideAgain(unit: PlayerUnit): void {
  if (unit.kind !== 'outpost') return;
  unit.revealed = false;
  unit.holdFire = true;
}

/** A unit reaching its destination: home for a refund, or digging in on its hex. */
function arrive(ctx: Ctx, unit: PlayerUnit): void {
  if (unit.destination === ctx.s.map.warehouse) {
    returnHome(ctx, unit);
    return;
  }
  unit.deploy = 'diggingIn';
  unit.destination = null;
  hideAgain(unit);
  emit(ctx, { type: 'unitArrived', unitId: unit.id, unitKind: unit.kind, hex: unit.hex });
}

/**
 * A travelling unit stepped into a hex holding undetected ground enemies: it
 * is destroyed and every ground enemy there is detected (as a truck ambush,
 * DESIGN.md 2.5 step 10 and 5.12).
 */
function ambush(ctx: Ctx, unit: PlayerUnit, enemies: readonly Enemy[]): void {
  const first = enemies[0];
  if (!first) return;
  destroyUnit(ctx, unit);
  emit(ctx, {
    type: 'unitAmbushed',
    unitId: unit.id,
    unitKind: unit.kind,
    hex: unit.hex,
    enemyId: first.id,
    enemyKind: first.kind,
  });
  for (const e of enemies) markDetected(ctx, e, 'ambush');
}

/**
 * One travelling unit's move for this turn: up to its `travelMovePoints` of
 * vehicle terrain cost, re-routing before every step over what the player
 * knows (DESIGN.md 2.4). Arriving ends its move. A hidden mine on the hex it
 * enters destroys it before any ambush (as for trucks, DESIGN.md 5.28).
 */
function travel(ctx: Ctx, unit: PlayerUnit): void {
  const { s, rules, grid } = ctx;
  const destination = unit.destination;
  if (destination === null) {
    // Not reachable in play: a travelling unit always has a destination.
    arrive(ctx, unit);
    return;
  }
  let points = rules.units[unit.kind].travelMovePoints;
  // Each iteration moves one hex or returns; the cap is a safety net.
  for (let guard = 0; guard < 4 * grid.size; guard++) {
    if (unit.hex === destination) {
      arrive(ctx, unit);
      return;
    }
    const next = deployRoute(s, rules, grid, unit)?.[0];
    if (next === undefined) {
      emit(ctx, { type: 'unitBlocked', unitId: unit.id, unitKind: unit.kind, hex: unit.hex });
      return;
    }
    const cost = moveCost(rules, 'vehicle', s.map.terrain[next] ?? 'river');
    if (cost > points) return;
    points -= cost;
    const from = unit.hex;
    unit.hex = next;
    emit(ctx, { type: 'unitMoved', unitId: unit.id, unitKind: unit.kind, from, to: next });
    if (detonateHiddenMine(ctx, next)) {
      destroyUnit(ctx, unit);
      emit(ctx, { type: 'unitMined', unitId: unit.id, unitKind: unit.kind, hex: next });
      return;
    }
    const hidden = groundEnemiesAt(s, rules, next);
    if (hidden.length > 0) {
      ambush(ctx, unit, hidden);
      return;
    }
  }
}

/**
 * Logistics step, after the trucks (DESIGN.md 2.5 step 10, 6.6): every
 * travelling unit moves, in id order.
 */
export function moveTravellers(ctx: Ctx): void {
  for (const u of [...ctx.s.units].sort((a, b) => a.id - b.id)) {
    if (u.deploy === 'travelling' && ctx.s.units.includes(u)) travel(ctx, u);
  }
}

/**
 * Wave cleared (DESIGN.md 6.6, 5.35): every unit still packing, travelling
 * or digging in finishes at once. Returning units arrive and are refunded;
 * the others stand ready on their destination.
 */
export function completeDeployments(ctx: Ctx): void {
  for (const u of [...ctx.s.units]) {
    if (u.deploy === 'ready' || u.deploy === 'reserve') continue;
    if (u.destination === ctx.s.map.warehouse) {
      returnHome(ctx, u);
      continue;
    }
    if (u.destination !== null) {
      u.hex = u.destination;
      hideAgain(u);
    }
    u.deploy = 'ready';
    u.destination = null;
    emit(ctx, { type: 'unitReady', unitId: u.id, unitKind: u.kind, hex: u.hex });
  }
}
