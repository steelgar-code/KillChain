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
import type { EnemyKind, Rules } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import { contactsAt, endFollow, followCenter, pickTarget } from './follow.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import { canFly, findEnemy } from './queries.ts';
import type { GameState, ReconWing, UavTarget } from './state.ts';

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
  /**
   * The UAV follows an enemy unit seen `at` that hex: it flies to `hex`. If the
   * unit is `lost`, it searches there for one more turn (DESIGN.md 6.27).
   */
  | {
      readonly kind: 'follow';
      readonly hex: HexIndex;
      readonly at: HexIndex;
      readonly enemyId: number;
      readonly enemyKind: EnemyKind;
      readonly lost: boolean;
    }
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

/** The plan of a UAV that already follows an enemy unit, or `null` if it is out of reach. */
function followPlan(
  state: GameState,
  rules: Rules,
  grid: Grid,
  wing: ReconWing,
  target: UavTarget,
): MissionPlan | null {
  const { enemyId, enemyKind } = target;
  const enemy = findEnemy(state, enemyId);
  // Spotted again by anyone in the meantime: it is not lost any more.
  const seen = enemy?.detected === true;
  const at = seen ? enemy.hex : target.hex;
  const hex = followCenter(rules, grid, wing, at);
  return hex === null ? null : { kind: 'follow', hex, at, enemyId, enemyKind, lost: !seen };
}

/**
 * What every recon wing's UAV does next by itself, by wing id.
 *
 * No two UAVs follow the same enemy unit. An order to follow comes first (it
 * takes the unit over from another wing), then the UAVs that already follow
 * one, then those the player holds in place. The others go on with their
 * missions in unit order, unless one sees an enemy unit that no UAV before it
 * has in its area: with Follow on, it follows one of them
 * ({@link pickTarget}).
 */
export function missionPlans(state: GameState, rules: Rules, grid: Grid): Map<number, MissionPlan> {
  const plans = new Map<number, MissionPlan>();
  const taken = new Set<number>();
  const take = (center: HexIndex): void => {
    for (const e of contactsAt(state, rules, grid, center)) taken.add(e.id);
  };
  const wings = state.units.filter((u) => u.kind === 'recon');
  const free: { wing: ReconWing; center: HexIndex }[] = [];
  const ordered = new Set<number>();
  for (const { order } of wings) {
    if (order?.kind !== 'follow') continue;
    ordered.add(order.enemyId);
    take(order.hex);
  }
  for (const wing of wings) {
    plans.set(wing.id, NONE);
    if (wing.order !== null || !canFly(wing)) continue;
    const { uav, follow } = wing;
    if (uav.status === 'ready') {
      const hex = missionRoute(rules, grid, wing)[0];
      if (hex !== undefined) {
        plans.set(wing.id, { kind: wing.autoLaunch ? 'launch' : 'await', hex });
      }
      continue;
    }
    // On its last turn of flight the UAV only returns to recharge.
    if (uav.status !== 'flying' || uav.turnsLeft <= 1) continue;
    const plan =
      follow === null || ordered.has(follow.enemyId)
        ? null
        : followPlan(state, rules, grid, wing, follow);
    if (plan?.kind !== 'follow') {
      free.push({ wing, center: uav.center });
      continue;
    }
    plans.set(wing.id, plan);
    taken.add(plan.enemyId);
    take(plan.hex);
  }
  const onRoute: { wing: ReconWing; center: HexIndex; next: HexIndex }[] = [];
  for (const { wing, center } of free) {
    const next = nextPoint(missionRoute(rules, grid, wing), wing.lastPoint);
    if (next !== undefined && !wing.paused) {
      onRoute.push({ wing, center, next });
      continue;
    }
    if (next !== undefined) plans.set(wing.id, { kind: 'paused' });
    take(center);
  }
  for (const { wing, center, next } of onRoute) {
    const seen = wing.watchContacts
      ? contactsAt(state, rules, grid, center).filter(
          (e) => !taken.has(e.id) && !wing.passed.includes(e.id),
        )
      : [];
    const target = pickTarget(state, rules, grid, wing, seen);
    if (target === null) {
      plans.set(wing.id, next === center ? { kind: 'stay' } : { kind: 'move', hex: next });
      if (next === center) take(center);
      continue;
    }
    const { id: enemyId, kind: enemyKind, hex: at } = target.enemy;
    plans.set(wing.id, { kind: 'follow', hex: target.center, at, enemyId, enemyKind, lost: false });
    taken.add(enemyId);
    take(target.center);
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
 * UAV flies on by itself, follows an enemy unit, or was steered by hand.
 */
export function canToggleHold(plan: MissionPlan): boolean {
  return plan.kind === 'move' || plan.kind === 'follow' || plan.kind === 'paused';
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
 * Puts the mission on hold where the UAV is, or continues it. Continuing also
 * stops following: the UAV does not follow the enemy units it sees now again
 * on this flight. Without a mission it then stays where it is.
 */
export function toggleMissionHold(ctx: Ctx, wing: ReconWing): void {
  const plan = missionPlanOf(ctx.s, ctx.rules, ctx.grid, wing);
  const hold = plan.kind === 'move';
  wing.paused = hold;
  // Told to go on in the middle of a crowd: everything it sees now is passed.
  if (!hold && wing.uav.status === 'flying') {
    const seen = contactsAt(ctx.s, ctx.rules, ctx.grid, wing.uav.center).map((e) => e.id);
    if (plan.kind === 'follow') seen.push(plan.enemyId);
    for (const id of seen) if (!wing.passed.includes(id)) wing.passed.push(id);
  }
  wing.follow = null;
  emit(ctx, { type: 'missionHoldToggled', unitId: wing.id, hold });
}

/** Switches Auto-launch on or off (Wait for order) and tells the player. */
export function setAutoLaunch(
  ctx: Ctx,
  wing: ReconWing,
  autoLaunch: boolean,
  cause: 'player' | 'recall',
): void {
  if (wing.autoLaunch === autoLaunch) return;
  wing.autoLaunch = autoLaunch;
  emit(ctx, { type: 'autoLaunchSet', unitId: wing.id, autoLaunch, cause });
}

/** Forgets what belongs to one flight: holds, the enemy unit it follows and the last point. */
export function endFlight(wing: ReconWing): void {
  wing.lastPoint = null;
  wing.paused = false;
  wing.follow = null;
  wing.passed = [];
}

/**
 * After detection: UAVs that follow an enemy unit take note of where it is
 * now, or that they lost it, and the player is told. Then the UAVs on their
 * missions pick the units they follow from now on (DESIGN.md 6.27).
 */
export function noteFollowing(ctx: Ctx): void {
  const { s, rules, grid } = ctx;
  const wings = s.units.filter((u) => u.kind === 'recon');
  for (const wing of wings) {
    const target = wing.follow;
    if (target === null) continue;
    const { enemyId, enemyKind } = target;
    const enemy = findEnemy(s, enemyId);
    if (enemy?.detected === true) {
      if (followCenter(rules, grid, wing, enemy.hex) === null) {
        endFollow(ctx, wing, 'outOfReach');
        continue;
      }
      setTarget(ctx, wing, { enemyId, enemyKind, hex: enemy.hex, lost: false });
    } else if (target.lost || (wing.uav.status === 'flying' && wing.uav.turnsLeft <= 1)) {
      // Not found again, or no battery left to search.
      endFollow(ctx, wing, 'lost');
    } else {
      wing.follow = { ...target, lost: true };
      emit(ctx, { type: 'uavTargetLost', unitId: wing.id, enemyKind, hex: target.hex });
    }
  }
  const plans = missionPlans(s, rules, grid);
  for (const wing of wings) {
    const plan = plans.get(wing.id);
    if (plan?.kind === 'follow') setTarget(ctx, wing, followOf(plan));
  }
}

/** What a wing keeps of its plan to follow an enemy unit. */
export function followOf(plan: Extract<MissionPlan, { kind: 'follow' }>): UavTarget {
  return { enemyId: plan.enemyId, enemyKind: plan.enemyKind, hex: plan.at, lost: plan.lost };
}

/** Sets the enemy unit a UAV follows; a new one, or one found again, is told to the player. */
export function setTarget(ctx: Ctx, wing: ReconWing, target: UavTarget): void {
  const before = wing.follow;
  wing.follow = target;
  const again = before?.enemyId === target.enemyId;
  if (target.lost || (again && !before.lost)) return;
  const { enemyId, enemyKind, hex } = target;
  emit(ctx, { type: 'uavFollowing', unitId: wing.id, enemyId, enemyKind, hex, again });
}
