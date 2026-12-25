/**
 * Enemy goals and movement (original spec, "Enemy units", "Movement rules",
 * "Enemy AI and pathfinding" incl. "(v1) improvements", and "Turn resolution
 * order" step 3; DESIGN.md 2.5 step 3, 2.7 for trucks, 5.24 to 5.28).
 *
 * Routes come from a turn-scoped {@link MovePlanner}: distance fields per
 * goal, shared by enemies and steps, plus lane spread. Flying enemies (scout
 * drones, `scout.ts`) skip every ground rule: they are never pinned, never
 * blocked by or counted for stacking, never bump outposts, and entering a
 * hex only reveals outposts around it. Sappers plant mines on recent truck
 * routes as part of their move (`mines.ts`).
 *
 * @module
 */
import type { EnemyGoal, HuntTarget, Rules } from '../data/index.ts';
import { firingOutpostNear } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import { releaseFollowers } from './follow.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import { dijkstra, pathSteps, withinWalk, type CostField } from './pathfinding.ts';
import { overrunTrucksAt } from './logistics.ts';
import { mineTargetHex, tryPlantMine } from './mines.ts';
import { MovePlanner, type RouteTarget } from './planner.ts';
import { marchEnd } from './plans.ts';
import {
  groundEnemiesAt,
  hasRoomFor,
  isAirborne,
  isExposedTraveller,
  isInTransit,
  isStanding,
  nearest,
} from './queries.ts';
import { moveCost } from './rules.ts';
import { exitHex, markSwept, revealAround, sweepTargetHex, tryLeaveMap } from './scout.ts';
import type { Enemy, GameState, PlayerUnit } from './state.ts';
import { leaveWreck } from './wrecks.ts';

/**
 * True if an enemy is pinned: a ground enemy next to a firing (not holding)
 * outpost (original spec, "Pinning"). Flying enemies are never pinned
 * (DESIGN.md 5.27).
 */
export function isPinned(state: GameState, rules: Rules, grid: Grid, enemy: Enemy): boolean {
  return !isAirborne(rules, enemy.kind) && firingOutpostNear(state, grid, enemy.hex) !== undefined;
}

/**
 * Positions (with ids for tie-breaks) of everything of one hunt-target type.
 * Units count where they stand (ready, packing or digging in); a travelling
 * unit is hunted like a truck in transit (DESIGN.md 6.6).
 */
function huntCandidates(state: GameState, target: HuntTarget): { id: number; hex: HexIndex }[] {
  switch (target) {
    case 'fpv':
    case 'recon':
      return state.units.filter((u) => u.kind === target && isStanding(u));
    case 'revealedOutpost':
      return state.units.filter((u) => u.kind === 'outpost' && u.revealed && isStanding(u));
    case 'truck':
      // DESIGN.md 2.7: trucks in transit; idle trucks at the warehouse are safe.
      return [
        ...state.trucks.filter((t) => isInTransit(state, t)),
        ...state.units.filter((u) => isExposedTraveller(state, u)),
      ];
  }
}

type EscortGoal = Extract<EnemyGoal, { kind: 'escort' }>;
type HuntGoal = Extract<EnemyGoal, { kind: 'hunt' }>;
type LockOn = NonNullable<Extract<EnemyGoal, { kind: 'warehouse' }>['lockOn']>;

/**
 * An escort's leader (DESIGN.md 6.10): the one it follows already, until that
 * one is destroyed; else the nearest enemy of its leader kinds it can walk to
 * within range (DESIGN.md 5.29) that no other escort of its kind follows, so
 * a leader has at most one AA team and one EW truck. With `prefers`, one of
 * that kind comes before all others (DESIGN.md 6.29).
 */
function leaderOf(
  state: GameState,
  grid: Grid,
  enemy: Enemy,
  goal: EscortGoal,
  cost?: CostField,
): Enemy | undefined {
  const leaders = state.enemies.filter((e) => e.id !== enemy.id && goal.leaders.includes(e.kind));
  const kept = leaders.find((e) => e.id === enemy.targetId);
  if (kept) return kept;
  const taken = new Set(
    state.enemies.filter((e) => e.id !== enemy.id && e.kind === enemy.kind).map((e) => e.targetId),
  );
  const free = leaders.filter((e) => !taken.has(e.id));
  const near = cost ? withinWalk(grid, enemy.hex, free, goal.range, cost) : free;
  const preferred = near.filter((e) => e.kind === goal.prefers);
  return (
    nearest(grid, enemy.hex, preferred, goal.range) ??
    nearest(grid, enemy.hex, near, goal.range) ??
    undefined
  );
}

/**
 * The player unit an infantry unit goes for on its way to the warehouse
 * (DESIGN.md 6.10): the one it locked on to already, while that one stands
 * within `letGo` hexes and can be reached; else the nearest one within
 * `range` steps that makes the walk at most `maxDetour` steps longer. The gap
 * between the two distances stops it switching back and forth.
 */
function lockOf(
  state: GameState,
  grid: Grid,
  enemy: Enemy,
  lock: LockOn,
  cost?: CostField,
): PlayerUnit | undefined {
  const near = state.units.filter(
    (u) =>
      isStanding(u) &&
      lock.targets.some((t) => t === u.kind) &&
      hexDistance(grid, enemy.hex, u.hex) <= lock.letGo,
  );
  if (near.length === 0) return undefined;
  const stepsFrom = (from: HexIndex): ((to: HexIndex) => number) => {
    if (!cost) return (to) => hexDistance(grid, from, to);
    const paths = dijkstra(grid, from, cost);
    return (to) => pathSteps(paths, to);
  };
  const walk = stepsFrom(enemy.hex);
  const kept = near.find((u) => u.id === enemy.targetId);
  if (kept && Number.isFinite(walk(kept.hex))) return kept;
  const direct = walk(state.map.warehouse);
  const candidates = near.filter(
    (u) =>
      walk(u.hex) <= lock.range &&
      walk(u.hex) + stepsFrom(u.hex)(state.map.warehouse) - direct <= lock.maxDetour,
  );
  return nearest(grid, enemy.hex, candidates, lock.range) ?? undefined;
}

/**
 * What a hunter goes for: the target it chose already, while that one exists
 * and can be reached; else the nearest one within range, in a straight line
 * and on foot (DESIGN.md 5.29).
 *
 * It must not choose again at every step: the cheapest way to a target may
 * lead away from it at first, to a hex where another choice looks better, and
 * back (DESIGN.md 6.30). Every step on the way to one target makes the rest
 * of the way cheaper, so a hunter that keeps it arrives.
 */
function preyOf(
  state: GameState,
  grid: Grid,
  enemy: Enemy,
  goal: HuntGoal,
  cost?: CostField,
): { id: number; hex: HexIndex } | null {
  const all = goal.targets.flatMap((t) => huntCandidates(state, t));
  const kept = all.find((t) => t.id === enemy.targetId);
  if (kept && (!cost || Number.isFinite(pathSteps(dijkstra(grid, enemy.hex, cost), kept.hex)))) {
    return kept;
  }
  // Simulator finding (DESIGN.md 5.29): a target across a river is "within
  // range" in a straight line but far by road, so with a cost field the walk
  // must also fit the range.
  const candidates = cost ? withinWalk(grid, enemy.hex, all, goal.range, cost) : all;
  return nearest(grid, enemy.hex, candidates, goal.range);
}

/**
 * Stores what an escort, an infantry unit or a hunter keeps to from now on
 * (DESIGN.md 6.10, 6.30).
 */
function keepTarget(ctx: Ctx, enemy: Enemy, cost: CostField): void {
  const { s, rules, grid } = ctx;
  const goal = rules.enemies[enemy.kind].goal;
  if (goal.kind === 'escort') {
    enemy.targetId = leaderOf(s, grid, enemy, goal, cost)?.id ?? null;
  } else if (goal.kind === 'warehouse' && goal.lockOn) {
    enemy.targetId = lockOf(s, grid, enemy, goal.lockOn, cost)?.id ?? null;
  } else if (goal.kind === 'hunt') {
    enemy.targetId = preyOf(s, grid, enemy, goal, cost)?.id ?? null;
  }
}

/**
 * Where an enemy is heading and how close it wants to get (original spec,
 * "Goal selection" and "(v1) improvements"; DESIGN.md 2.7 and 5.24):
 *
 * - a hunter goes for the nearest target of its kinds within range and
 *   keeps to it (see {@link preyOf});
 * - an escort (AA team, EW truck) keeps within `followDistance` (1) of its
 *   leader, so it trails the group instead of running ahead to the warehouse
 *   (see {@link leaderOf});
 * - infantry goes for a support unit close to its way (see {@link lockOf});
 * - a scout flies over its next sweep target and, once its sweep is done,
 *   heads for the nearest spawn hex to leave (DESIGN.md 5.27);
 * - a sapper carrying mines goes for the nearest hex within range that a
 *   truck used recently (DESIGN.md 5.28);
 * - everything else, and anyone with nothing to go for, heads for the
 *   warehouse.
 *
 * Ties go to the lowest id (DESIGN.md 5.19). Re-evaluated before every step.
 */
export function goalTargetFor(
  state: GameState,
  rules: Rules,
  grid: Grid,
  enemy: Enemy,
  cost?: CostField,
): RouteTarget {
  const goal = rules.enemies[enemy.kind].goal;
  switch (goal.kind) {
    case 'warehouse': {
      const unit = goal.lockOn && lockOf(state, grid, enemy, goal.lockOn, cost);
      if (unit) {
        return { hex: unit.hex, stopWithin: 0 };
      }
      break;
    }
    case 'hunt': {
      const target = preyOf(state, grid, enemy, goal, cost);
      if (target) {
        return { hex: target.hex, stopWithin: 0 };
      }
      break;
    }
    case 'escort': {
      const leader = leaderOf(state, grid, enemy, goal, cost);
      if (leader) {
        return { hex: leader.hex, stopWithin: goal.followDistance };
      }
      break;
    }
    case 'sweep':
      return {
        hex: sweepTargetHex(state, rules, grid, enemy) ?? exitHex(state, grid, enemy.hex),
        stopWithin: 0,
      };
    case 'truckRoutes': {
      const hex = mineTargetHex(state, rules, grid, enemy, cost);
      if (hex !== null) {
        return { hex, stopWithin: 0 };
      }
      break;
    }
  }
  return { hex: state.map.warehouse, stopWithin: 0 };
}

/** Goal hex of an enemy: the hex of {@link goalTargetFor}. */
export function goalFor(
  state: GameState,
  rules: Rules,
  grid: Grid,
  enemy: Enemy,
  cost?: CostField,
): HexIndex {
  return goalTargetFor(state, rules, grid, enemy, cost).hex;
}

/**
 * Result of an enemy entering a hex: it stays, it was removed (warehouse hit
 * or left the map), or it stays and revealed an outpost (path costs change).
 */
type EnterResult = 'stay' | 'removed' | 'revealed';

/**
 * Applies the hex an enemy just entered (original spec, step 3: "warehouse
 * hit, unit overrun"; DESIGN.md 2.5 step 3 for trucks; villages are no longer
 * raided, DESIGN.md 6.1). A
 * flying enemy only reveals outposts around it, marks its sweep and may
 * leave the map (DESIGN.md 5.27).
 */
function enterHex(ctx: Ctx, enemy: Enemy): EnterResult {
  const { s } = ctx;
  const hex = enemy.hex;
  if (isAirborne(ctx.rules, enemy.kind)) {
    const revealed = revealAround(ctx, enemy);
    markSwept(s, ctx.rules, enemy);
    if (tryLeaveMap(ctx, enemy)) {
      return 'removed';
    }
    return revealed ? 'revealed' : 'stay';
  }
  if (hex === s.map.warehouse) {
    s.warehouseHits = Math.max(0, s.warehouseHits - 1);
    s.enemies = s.enemies.filter((e) => e.id !== enemy.id);
    emit(ctx, {
      type: 'warehouseHit',
      hex,
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      hitsLeft: s.warehouseHits,
    });
    releaseFollowers(ctx, enemy.id);
    return 'removed';
  }
  overrunSupportAt(ctx, hex, enemy);
  return 'stay';
}

/**
 * Destroys every overrunnable game unit (FPV spot, recon wing), every
 * travelling unit of any kind (DESIGN.md 6.6) and every truck on a hex an
 * enemy entered or spawned on; the enemy keeps moving. Nothing is destroyed
 * on the warehouse hex.
 */
export function overrunSupportAt(ctx: Ctx, hex: HexIndex, enemy: Enemy): void {
  if (hex === ctx.s.map.warehouse) {
    return;
  }
  for (const u of ctx.s.units.filter((x) => x.hex === hex)) {
    const exposed =
      u.deploy === 'travelling' || (isStanding(u) && ctx.rules.units[u.kind].overrunnable);
    if (!exposed) {
      continue;
    }
    ctx.s.units = ctx.s.units.filter((x) => x.id !== u.id);
    ctx.s.stats.unitsLost++;
    leaveWreck(ctx, u.kind, hex);
    emit(ctx, {
      type: 'unitOverrun',
      unitId: u.id,
      unitKind: u.kind,
      hex,
      enemyId: enemy.id,
      enemyKind: enemy.kind,
    });
  }
  overrunTrucksAt(ctx, hex, enemy);
}

/**
 * An enemy steps into an outpost's hex (original spec, "Hold fire"): the
 * outpost is revealed and switches to firing; the enemy stops with an empty
 * bank.
 */
function bump(ctx: Ctx, enemy: Enemy, outpostId: number): void {
  const o = ctx.s.units.find((u) => u.id === outpostId);
  if (o?.kind !== 'outpost') {
    return;
  }
  emit(ctx, {
    type: 'outpostBumped',
    unitId: o.id,
    hex: o.hex,
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    enemyHex: enemy.hex,
  });
  if (!o.revealed) {
    o.revealed = true;
    emit(ctx, {
      type: 'outpostRevealed',
      unitId: o.id,
      hex: o.hex,
      cause: 'bumped',
      enemyId: enemy.id,
    });
  }
  if (o.holdFire) {
    o.holdFire = false;
    emit(ctx, { type: 'holdFireToggled', unitId: o.id, holdFire: false });
  }
  enemy.bank = 0;
}

/**
 * An enemy on `hex`, which has no room for `mover`, that makes way for `mover` by swapping
 * places with it (DESIGN.md 5.30), or `undefined`. It must not be pinned and
 * must be able to enter the mover's hex, and either
 * - be an escort waiting for its leader (it would not move on its own), or
 * - want to step into the mover's hex itself (head-on: they pass).
 *
 * The swap must leave both hexes within the limits (DESIGN.md 6.26). The
 * first such enemy in spawn order.
 */
function yielderAt(ctx: Ctx, planner: MovePlanner, hex: HexIndex, mover: Enemy): Enemy | undefined {
  const { s, rules, grid } = ctx;
  const terrain = s.map.terrain[mover.hex] ?? 'river';
  return groundEnemiesAt(s, rules, hex).find((e) => {
    if (
      isPinned(s, rules, grid, e) ||
      !Number.isFinite(moveCost(rules, rules.enemies[e.kind].movement, terrain)) ||
      !hasRoomFor(s, rules, hex, mover.kind, e) ||
      !hasRoomFor(s, rules, mover.hex, e.kind, mover)
    ) {
      return false;
    }
    const target = goalTargetFor(s, rules, grid, e, planner.costField(e.kind));
    if (hexDistance(grid, e.hex, target.hex) <= target.stopWithin) {
      // Only an escort near its leader stops short of its goal: it is waiting.
      return target.stopWithin > 0;
    }
    return planner.nextStep(e.kind, e.hex, target.hex) === mover.hex;
  });
}

/**
 * An enemy making way steps into the hex the mover just left (a swap, so no
 * hex ever holds more enemies than before). It spends no move points; the
 * hex it enters applies as usual (DESIGN.md 5.30).
 */
function makeWay(ctx: Ctx, yielder: Enemy, to: HexIndex): void {
  const from = yielder.hex;
  yielder.hex = to;
  emit(ctx, {
    type: 'enemyMoved',
    enemyId: yielder.id,
    enemyKind: yielder.kind,
    from,
    to,
    tracked: yielder.detected,
  });
  enterHex(ctx, yielder);
}

/**
 * True while a ground enemy is on the march (DESIGN.md 6.30): on a deep map,
 * far from the warehouse, from every game unit and from every truck on the
 * road, outside the area of every UAV, and never spotted by the player. All
 * march at the same pace.
 */
export function isMarching(s: GameState, rules: Rules, grid: Grid, enemy: Enemy): boolean {
  if (isAirborne(rules, enemy.kind) || enemy.detected || enemy.lastSeenHex !== null) return false;
  const { fromUnits } = rules.ai.march;
  const within = (hex: HexIndex, range: number): boolean =>
    hexDistance(grid, enemy.hex, hex) <= range;
  return (
    !within(s.map.warehouse, marchEnd(rules, s.map)) &&
    !s.units.some(
      (u) =>
        (u.deploy !== 'reserve' && within(u.hex, fromUnits)) ||
        (u.kind === 'recon' &&
          u.uav.status === 'flying' &&
          within(u.uav.center, rules.units.recon.loiterRadius)),
    ) &&
    !s.trucks.some((t) => isInTransit(s, t) && within(t.hex, fromUnits))
  );
}

/**
 * One enemy's steps for this turn: step while the bank covers the next
 * hex's move cost (max 4 steps), re-evaluating the goal and route before
 * every step:
 * - a scout done with its sweep on an exit hex leaves the map;
 * - a sapper on a minable hex plants a mine and stops (DESIGN.md 5.28);
 * - within `stopWithin` of the goal (escorts): stop;
 * - next hex holds an outpost: bump, stop (ground enemies only);
 * - next hex holds 2 ground enemies, or another armor for armor: stop, unless
 *   one of them makes way by swapping places (a waiting escort, or head-on;
 *   DESIGN.md 5.30, 6.26) (ground enemies only);
 * - move, then apply the hex (warehouse hit, overrun; for a
 *   scout: reveal outposts, sweep, leave);
 * - a sapper now on a minable hex plants a mine and stops;
 * - stop if now next to a firing outpost, or if this step ended its march
 *   (DESIGN.md 6.30).
 */
function stepEnemy(ctx: Ctx, planner: MovePlanner, enemy: Enemy, marching: boolean): void {
  const { s, rules, grid } = ctx;
  const def = rules.enemies[enemy.kind];
  const flies = isAirborne(rules, enemy.kind);
  if ((flies && tryLeaveMap(ctx, enemy)) || tryPlantMine(ctx, enemy)) {
    return;
  }
  const maxSteps = marching ? enemy.bank : rules.ai.maxStepsPerTurn;
  for (let steps = 0; steps < maxSteps;) {
    keepTarget(ctx, enemy, planner.costField(enemy.kind));
    const target = goalTargetFor(s, rules, grid, enemy, planner.costField(enemy.kind));
    if (hexDistance(grid, enemy.hex, target.hex) <= target.stopWithin) {
      return;
    }
    const next = planner.nextStep(enemy.kind, enemy.hex, target.hex);
    if (next === null) {
      return;
    }
    const cost = moveCost(rules, def.movement, s.map.terrain[next] ?? 'river');
    if (enemy.bank < cost) {
      return;
    }
    // A standing outpost blocks its hex (also while packing or digging in);
    // a travelling one is overrun instead (DESIGN.md 6.6).
    const outpost = flies
      ? undefined
      : s.units.find((u) => u.kind === 'outpost' && u.hex === next && isStanding(u));
    if (outpost) {
      const wasRevealed = outpost.kind === 'outpost' && outpost.revealed;
      bump(ctx, enemy, outpost.id);
      if (!wasRevealed) {
        planner.invalidate(); // a newly revealed outpost changes the avoid costs
      }
      return;
    }
    let yielder: Enemy | undefined;
    if (!flies && !hasRoomFor(s, rules, next, enemy.kind)) {
      yielder = yielderAt(ctx, planner, next, enemy);
      if (!yielder) {
        return;
      }
    }
    enemy.bank -= cost;
    const from = enemy.hex;
    enemy.hex = next;
    steps++;
    emit(ctx, {
      type: 'enemyMoved',
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      from,
      to: next,
      tracked: enemy.detected,
    });
    if (yielder) {
      makeWay(ctx, yielder, from);
    }
    const entered = enterHex(ctx, enemy);
    if (entered === 'revealed') {
      planner.invalidate(); // a scout revealed an outpost: avoid costs change
    }
    if (entered === 'removed' || tryPlantMine(ctx, enemy) || isPinned(s, rules, grid, enemy)) {
      return;
    }
    if (marching && !isMarching(s, rules, grid, enemy)) {
      enemy.bank = 0;
      return;
    }
  }
}

/**
 * Turn step 3, enemy movement in spawn order. For each enemy:
 * - skip if pinned (no move points gained, no route planned);
 * - bank += move points (on the march those of the march; DESIGN.md 6.30),
 *   capped at that + 1;
 * - plan its route to its goal (it pays lane spread on routes planned by
 *   enemies that moved before it; DESIGN.md 5.25);
 * - take its steps (see `stepEnemy`);
 * - add the planned route to the lane traffic for the enemies after it.
 */
export function moveEnemies(ctx: Ctx): void {
  const { s, rules, grid } = ctx;
  const planner = new MovePlanner(ctx);
  for (const enemy of [...s.enemies]) {
    if (!s.enemies.includes(enemy) || isPinned(s, rules, grid, enemy)) {
      continue;
    }
    const marching = isMarching(s, rules, grid, enemy);
    const speed = marching ? rules.ai.march.movePoints : rules.enemies[enemy.kind].movePoints;
    enemy.bank = Math.min(enemy.bank + speed, speed + rules.ai.bankExtra);
    keepTarget(ctx, enemy, planner.costField(enemy.kind));
    const route = planner.plannedRoute(
      enemy.kind,
      enemy.hex,
      goalTargetFor(s, rules, grid, enemy, planner.costField(enemy.kind)),
    );
    stepEnemy(ctx, planner, enemy, marching);
    planner.addTraffic(enemy.kind, route);
  }
}
