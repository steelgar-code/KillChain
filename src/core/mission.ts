/**
 * UAV missions (DESIGN.md 6.15): a recon wing keeps a route of points and its
 * UAV rotates between them, one turn per point, without orders.
 *
 * What a UAV does next by itself is never stored. {@link missionPlans} works
 * it out from the state, the enemy turn carries exactly that out
 * (`executeUavOrders`), and the player view shows it. A pending order of the
 * player always goes first.
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import { canFly } from './queries.ts';
import type { GameState, ReconWing } from './state.ts';

/** What a wing's UAV does at the next End turn (or Start wave) by itself. */
export type MissionPlan =
  /** Nothing: no mission, no UAV to fly it, or an order of the player goes first. */
  | { readonly kind: 'none' }
  /** Launch by hand: the UAV is ready and waits for the player. */
  | { readonly kind: 'await'; readonly hex: HexIndex }
  /** Auto: the UAV launches to the first point. */
  | { readonly kind: 'launch'; readonly hex: HexIndex }
  /** The UAV flies on to the next point. */
  | { readonly kind: 'move'; readonly hex: HexIndex }
  /** The UAV is at the only point it can go to and stays there. */
  | { readonly kind: 'stay' }
  /** The mission is on hold: the UAV watches these enemy units. */
  | { readonly kind: 'watch'; readonly enemyIds: readonly number[] }
  /** The mission is on hold because the player steered the UAV or told it to stay. */
  | { readonly kind: 'paused' };

const NONE: MissionPlan = { kind: 'none' };

/**
 * The hex a wing's range is measured from when points are chosen: where its
 * order sends it, or its own hex. `null` for a wing on its way back to base.
 */
export function missionBase(state: GameState, wing: ReconWing): HexIndex | null {
  const base = wing.destination ?? wing.hex;
  return base === state.map.warehouse ? null : base;
}

/**
 * The mission points the UAV can fly to from where the wing stands, in order.
 * Points left out of range by a move are skipped, not lost.
 */
export function missionRoute(rules: Rules, grid: Grid, wing: ReconWing): HexIndex[] {
  const range = rules.units.recon.uavRange;
  return wing.mission.filter((hex) => hexDistance(grid, wing.hex, hex) <= range);
}

/** The point a UAV over `center` flies to next: the one after it on the route. */
function nextPoint(route: readonly HexIndex[], last: HexIndex | null): HexIndex | undefined {
  const at = last === null ? -1 : route.indexOf(last);
  return route[(at + 1) % route.length];
}

/** Ids of the detected enemy units in the loiter area around `center`, in spawn order. */
function contactsAt(state: GameState, rules: Rules, grid: Grid, center: HexIndex): number[] {
  const radius = rules.units.recon.loiterRadius;
  return state.enemies
    .filter((e) => e.detected && hexDistance(grid, center, e.hex) <= radius)
    .map((e) => e.id);
}

/**
 * What every recon wing's UAV does next by itself, by wing id.
 *
 * Two UAVs never hold their missions for the same enemy unit. UAVs that stay
 * where they are anyway come first, then the ones already watching, then the
 * others in unit order; each takes the enemy units it sees.
 */
export function missionPlans(state: GameState, rules: Rules, grid: Grid): Map<number, MissionPlan> {
  const plans = new Map<number, MissionPlan>();
  const taken = new Set<number>();
  const movers: { wing: ReconWing; center: HexIndex; hex: HexIndex }[] = [];
  for (const wing of state.units) {
    if (wing.kind !== 'recon') continue;
    plans.set(wing.id, NONE);
    if (wing.order !== null || !canFly(wing)) continue;
    const route = missionRoute(rules, grid, wing);
    const { uav } = wing;
    if (uav.status === 'ready') {
      const hex = route[0];
      if (hex !== undefined) {
        plans.set(wing.id, { kind: wing.autoLaunch ? 'launch' : 'await', hex });
      }
      continue;
    }
    // On its last turn of flight the UAV only returns to recharge.
    if (uav.status !== 'flying' || uav.turnsLeft <= 1) continue;
    const hex = wing.paused ? undefined : nextPoint(route, wing.lastPoint);
    if (hex !== undefined && hex !== uav.center) {
      movers.push({ wing, center: uav.center, hex });
      continue;
    }
    if (route.length > 0) plans.set(wing.id, { kind: wing.paused ? 'paused' : 'stay' });
    for (const id of contactsAt(state, rules, grid, uav.center)) taken.add(id);
  }
  movers.sort((a, b) => Number(b.wing.watching) - Number(a.wing.watching));
  for (const { wing, center, hex } of movers) {
    const enemyIds = wing.watchContacts
      ? contactsAt(state, rules, grid, center).filter(
          (id) => !taken.has(id) && !wing.passed.includes(id),
        )
      : [];
    for (const id of enemyIds) taken.add(id);
    plans.set(wing.id, enemyIds.length > 0 ? { kind: 'watch', enemyIds } : { kind: 'move', hex });
  }
  return plans;
}

/** The plan of one wing (see {@link missionPlans}). */
export function missionPlanOf(
  state: GameState,
  rules: Rules,
  grid: Grid,
  wing: ReconWing,
): MissionPlan {
  return missionPlans(state, rules, grid).get(wing.id) ?? NONE;
}

/**
 * Can the mission be put on hold or continued by the player? It can while the
 * UAV flies on by itself, watches, or was steered by hand.
 */
export function canToggleHold(plan: MissionPlan): boolean {
  return plan.kind === 'move' || plan.kind === 'watch' || plan.kind === 'paused';
}

/** Adds a point to the end of a wing's mission. The caller has validated it. */
export function addMissionPoint(ctx: Ctx, wing: ReconWing, hex: HexIndex): void {
  setMission(ctx, wing, [...wing.mission, hex]);
}

/** Removes a point from a wing's mission. The caller has validated it. */
export function removeMissionPoint(ctx: Ctx, wing: ReconWing, hex: HexIndex): void {
  setMission(
    ctx,
    wing,
    wing.mission.filter((h) => h !== hex),
  );
}

/** Removes the whole mission. */
export function clearMission(ctx: Ctx, wing: ReconWing): void {
  setMission(ctx, wing, []);
}

/**
 * Changes the route. A pending mission launch follows the new first point,
 * or is dropped when no point is left to fly to.
 */
function setMission(ctx: Ctx, wing: ReconWing, mission: HexIndex[]): void {
  wing.mission = mission;
  if (mission.length === 0) endFlight(wing);
  emit(ctx, { type: 'missionChanged', unitId: wing.id, points: mission.length });
  if (wing.order?.kind === 'mission') {
    const first = missionRoute(ctx.rules, ctx.grid, wing)[0];
    wing.order = first === undefined ? null : { kind: 'mission', hex: first };
  }
}

/**
 * Puts the mission on hold where the UAV is, or continues it. Continuing past
 * watched enemy units: the UAV does not stop for them again on this flight.
 */
export function toggleMissionHold(ctx: Ctx, wing: ReconWing): void {
  const plan = missionPlanOf(ctx.s, ctx.rules, ctx.grid, wing);
  const hold = plan.kind === 'move';
  wing.paused = hold;
  if (plan.kind === 'watch') wing.passed.push(...plan.enemyIds);
  // Told to go on after a hold in the middle of a crowd: what it sees now is passed too.
  if (plan.kind === 'paused' && wing.uav.status === 'flying') {
    for (const id of contactsAt(ctx.s, ctx.rules, ctx.grid, wing.uav.center)) {
      if (!wing.passed.includes(id)) wing.passed.push(id);
    }
  }
  wing.watching = false;
  emit(ctx, { type: 'missionHoldToggled', unitId: wing.id, hold });
}

/** Switches Auto-launch on or off (Wait for order) and tells the player. */
export function setAutoLaunch(
  ctx: Ctx,
  wing: ReconWing,
  autoLaunch: boolean,
  cause: 'player' | 'uavDown' | 'recall',
): void {
  if (wing.autoLaunch === autoLaunch) return;
  wing.autoLaunch = autoLaunch;
  emit(ctx, { type: 'autoLaunchSet', unitId: wing.id, autoLaunch, cause });
}

/** Forgets what belongs to one flight: holds, watched enemy units and the last point. */
export function endFlight(wing: ReconWing): void {
  wing.lastPoint = null;
  wing.paused = false;
  wing.watching = false;
  wing.passed = [];
}

/**
 * After detection: marks which UAVs hold their mission to watch enemy units
 * and tells the player when one starts to.
 */
export function noteWatching(ctx: Ctx): void {
  const plans = missionPlans(ctx.s, ctx.rules, ctx.grid);
  for (const wing of ctx.s.units) {
    if (wing.kind !== 'recon') continue;
    const plan = plans.get(wing.id);
    const watching = plan?.kind === 'watch';
    if (watching && !wing.watching) {
      emit(ctx, { type: 'uavWatching', unitId: wing.id, enemies: plan.enemyIds.length });
    }
    wing.watching = watching;
  }
}
