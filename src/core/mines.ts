/**
 * Sappers and mines (DESIGN.md section 3 "Sapper (v1) redesigned" and 5.28).
 *
 * - **Truck traffic:** every hex a truck enters during a wave is stamped
 *   with the wave turn (`GameState.truckTraffic`; never the warehouse).
 * - **Sapper goal:** while it carries mines, the nearest *minable* hex within
 *   `range` (6): stamped in the last `recentTurns` (5) turns, not the
 *   warehouse, no mine and no player unit on it (ties: lowest index). With
 *   no such hex, or no mines left, it heads for the warehouse.
 * - **Planting:** a sapper plants when it starts its move on a minable hex
 *   (and then does not move) or right after stepping onto one (and then
 *   stops): at most one mine per turn, one mine per hex. Planting empties its
 *   move bank.
 * - **Hidden mines:** a mine is hidden until a sensor detects its hex (the
 *   chances of spotting an infantry there, `detection.ts`); revealing is
 *   permanent. A truck that enters a hidden mine is destroyed with its cargo
 *   and the mine is used up. Revealed mines are impassable for truck routing
 *   (`knowledge.ts`) and can be cleared by an FPV strike. Enemies ignore
 *   mines.
 * - **Between waves** every mine is cleared and truck traffic is forgotten.
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { finishLaunch, launchDrone, rollHit } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import type { MineRevealCause } from './events.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import { withinWalk, type CostField } from './pathfinding.ts';
import { unitAt } from './queries.ts';
import type { Enemy, FpvSpot, GameState, Mine, Truck } from './state.ts';
import { leaveWreck } from './wrecks.ts';

/** The mine on a hex, if any (at most one per hex). */
export function mineAt(state: GameState, hex: HexIndex): Mine | undefined {
  return state.mines.find((m) => m.hex === hex);
}

/** The revealed mine on a hex, if any: the only mines the player knows. */
export function revealedMineAt(state: GameState, hex: HexIndex): Mine | undefined {
  const mine = mineAt(state, hex);
  return mine?.revealed ? mine : undefined;
}

/**
 * True if a truck entered `hex` in the last `recentTurns` wave turns: stamped
 * on turn `t` with `turn - t < recentTurns`.
 */
export function isRecentTruckHex(state: GameState, hex: HexIndex, recentTurns: number): boolean {
  const t = state.truckTraffic[hex] ?? 0;
  return t > 0 && state.turn - t < recentTurns;
}

/**
 * Hexes trucks used recently enough for some enemy kind to mine them (the
 * longest `recentTurns` of any `truckRoutes` goal), ascending. Player
 * knowledge: the player's own trucks drove there.
 */
export function recentTruckHexes(state: GameState, rules: Rules): HexIndex[] {
  let recentTurns = 0;
  for (const def of Object.values(rules.enemies)) {
    if (def.goal.kind === 'truckRoutes') {
      recentTurns = Math.max(recentTurns, def.goal.recentTurns);
    }
  }
  const out: HexIndex[] = [];
  for (let h = 0; h < state.truckTraffic.length; h++) {
    if (isRecentTruckHex(state, h, recentTurns)) {
      out.push(h);
    }
  }
  return out;
}

/**
 * True if a sapper may plant on `hex`: a truck entered it in the last
 * `recentTurns` turns, and it is not the warehouse and holds no mine and no
 * game unit standing on it (a travelling unit, like a truck, does not stop
 * a sapper; DESIGN.md 5.35).
 */
export function isMinable(state: GameState, hex: HexIndex, recentTurns: number): boolean {
  return (
    hex !== state.map.warehouse &&
    isRecentTruckHex(state, hex, recentTurns) &&
    !mineAt(state, hex) &&
    unitAt(state, hex) === undefined
  );
}

/**
 * The hex a mine-laying enemy is heading for: the nearest minable hex within
 * its goal's range (ties: lowest index), or `null` if it carries no mines,
 * does not lay mines, or has nothing in range. With the enemy's `cost`
 * field, the walk there must fit the range too (DESIGN.md 5.29).
 */
export function mineTargetHex(
  state: GameState,
  rules: Rules,
  grid: Grid,
  enemy: Enemy,
  cost?: CostField,
): HexIndex | null {
  const goal = rules.enemies[enemy.kind].goal;
  if (goal.kind !== 'truckRoutes' || enemy.mines <= 0) {
    return null;
  }
  const inRange: { hex: HexIndex }[] = [];
  for (let h = 0; h < grid.size; h++) {
    if (isMinable(state, h, goal.recentTurns) && hexDistance(grid, enemy.hex, h) <= goal.range) {
      inRange.push({ hex: h });
    }
  }
  const candidates = cost ? withinWalk(grid, enemy.hex, inRange, goal.range, cost) : inRange;
  let best: HexIndex | null = null;
  let bestDist = Infinity;
  for (const { hex } of candidates) {
    const d = hexDistance(grid, enemy.hex, hex);
    if (d < bestDist) {
      best = hex;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Plants a mine on the enemy's hex if it lays mines (a `truckRoutes` goal),
 * carries one and the hex is minable.
 * The mine starts hidden; the enemy's bank empties (planting ends its move).
 *
 * @returns true if a mine was planted.
 */
export function tryPlantMine(ctx: Ctx, enemy: Enemy): boolean {
  const { s, rules } = ctx;
  const goal = rules.enemies[enemy.kind].goal;
  if (
    goal.kind !== 'truckRoutes' ||
    enemy.mines <= 0 ||
    !isMinable(s, enemy.hex, goal.recentTurns)
  ) {
    return false;
  }
  s.mines.push({ hex: enemy.hex, revealed: false });
  enemy.mines--;
  enemy.bank = 0;
  emit(ctx, { type: 'minePlanted', hex: enemy.hex, enemyId: enemy.id });
  return true;
}

/** Records that a truck entered `hex` this turn (never the warehouse). */
export function stampTruckTraffic(ctx: Ctx, hex: HexIndex): void {
  if (hex !== ctx.s.map.warehouse) {
    ctx.s.truckTraffic[hex] = ctx.s.turn;
  }
}

/**
 * Something just drove onto `hex`: a hidden mine there goes off and is used
 * up. Revealed mines are never entered (routing avoids them).
 *
 * @returns true if a hidden mine went off.
 */
export function detonateHiddenMine(ctx: Ctx, hex: HexIndex): boolean {
  const mine = mineAt(ctx.s, hex);
  if (!mine || mine.revealed) {
    return false;
  }
  ctx.s.mines = ctx.s.mines.filter((m) => m !== mine);
  return true;
}

/**
 * A truck that just entered a hex with a hidden mine is destroyed with its
 * cargo; the mine is used up (`truckMined`).
 *
 * @returns true if the truck hit a mine.
 */
export function triggerMine(ctx: Ctx, truck: Truck): boolean {
  const { s } = ctx;
  if (!detonateHiddenMine(ctx, truck.hex)) {
    return false;
  }
  s.trucks = s.trucks.filter((t) => t.id !== truck.id);
  s.stats.trucksLost++;
  leaveWreck(ctx, 'truck', truck.hex);
  emit(ctx, { type: 'truckMined', truckId: truck.id, hex: truck.hex, cargoLost: truck.cargo });
  return true;
}

/** Reveals a mine (permanent) and emits `mineRevealed`. */
export function revealMine(ctx: Ctx, mine: Mine, cause: MineRevealCause): void {
  mine.revealed = true;
  emit(ctx, { type: 'mineRevealed', hex: mine.hex, cause });
}

/**
 * Resolves an FPV strike on a revealed mine (turn step 1): one drone and the
 * spot's launch, at the same hit chance as a strike on an enemy on that hex
 * (jamming and streak protection included). A hit clears the mine.
 */
export function resolveMineStrike(ctx: Ctx, spot: FpvSpot, mine: Mine): void {
  launchDrone(spot);
  const shot = rollHit(ctx, spot, mine.hex, false);
  if (shot.hit) {
    ctx.s.mines = ctx.s.mines.filter((m) => m !== mine);
    ctx.s.stats.minesCleared++;
  }
  emit(ctx, {
    type: 'mineStrike',
    unitId: spot.id,
    from: spot.hex,
    hex: mine.hex,
    chance: shot.shown,
    streakBonus: shot.streakBonus,
    outcome: shot.hit ? 'cleared' : 'dud',
    possibleJamming: !shot.hit && shot.actual < shot.shown,
  });
  finishLaunch(ctx, spot);
}

/**
 * Wave cleared: every mine is removed and truck traffic is forgotten. Emits
 * `minesSwept` with the revealed mines' hexes if there were any (hidden mines
 * vanish silently).
 */
export function clearMinefields(ctx: Ctx): void {
  const { s } = ctx;
  const hexes = s.mines.filter((m) => m.revealed).map((m) => m.hex);
  if (hexes.length > 0) {
    emit(ctx, { type: 'minesSwept', hexes });
  }
  s.mines = [];
  s.truckTraffic.fill(0);
}
