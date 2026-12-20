/**
 * Enemy goals and movement (original spec, "Enemy units", "Movement rules",
 * "Enemy AI and pathfinding" and "Turn resolution order" step 3; DESIGN.md
 * 2.5 step 3 and 2.7 for trucks).
 *
 * @module
 */
import type { EnemyKind, HuntTarget, Rules } from '../data/index.ts';
import { firingOutpostNear } from './combat.ts';
import { emit, type Ctx } from './context.ts';
import { raidVillage } from './economy.ts';
import { hexDistance, type Grid, type HexIndex } from './hex.ts';
import { overrunTrucksAt } from './logistics.ts';
import { enemyCostField, findPath, type CostField } from './pathfinding.ts';
import { enemiesAt, isInTransit } from './queries.ts';
import { moveCost } from './rules.ts';
import type { Enemy, GameState } from './state.ts';

/**
 * True if an enemy is pinned: next to a firing (not holding) outpost
 * (original spec, "Pinning").
 */
export function isPinned(state: GameState, grid: Grid, enemy: Enemy): boolean {
  return firingOutpostNear(state, grid, enemy.hex) !== undefined;
}

/** Positions (with ids for tie-breaks) of everything of one hunt-target type. */
function huntCandidates(state: GameState, target: HuntTarget): { id: number; hex: HexIndex }[] {
  switch (target) {
    case 'fpv':
    case 'recon':
      return state.units.filter((u) => u.kind === target);
    case 'revealedOutpost':
      return state.units.filter((u) => u.kind === 'outpost' && u.revealed);
    case 'truck':
      // DESIGN.md 2.7: trucks in transit; idle trucks at the warehouse are safe.
      return state.trucks.filter((t) => isInTransit(state, t));
  }
}

/**
 * Goal hex of an enemy (original spec, "Goal selection"; DESIGN.md 2.7): a
 * hunter goes for the nearest target of its kinds within range (ties: lowest
 * id, DESIGN.md 5.19); everything else, and a hunter with nothing in range, heads for the
 * warehouse. Re-evaluated before every step.
 */
export function goalFor(
  state: GameState,
  rules: Rules,
  grid: Grid,
  enemy: Enemy,
  cost?: CostField,
): HexIndex {
  const goal = rules.enemies[enemy.kind].goal;
  if (goal.kind === 'hunt') {
    let best: { id: number; hex: HexIndex } | null = null;
    let bestDist = Infinity;
    for (const target of goal.targets) {
      for (const c of huntCandidates(state, target)) {
        const d = hexDistance(grid, enemy.hex, c.hex);
        if (d > goal.range) {
          continue;
        }
        // Simulator finding: a target across a river is "within range" by
        // straight distance but far by road, so a hunter at the edge of its
        // range flipped between hunting and marching on the warehouse and
        // oscillated forever. With a cost field the walk must also fit the range.
        if (cost && (findPath(grid, enemy.hex, c.hex, cost)?.length ?? Infinity) > goal.range) {
          continue;
        }
        if (d < bestDist || (d === bestDist && best !== null && c.id < best.id)) {
          best = c;
          bestDist = d;
        }
      }
    }
    if (best) {
      return best.hex;
    }
  }
  return state.map.warehouse;
}

/** Result of an enemy entering a hex. */
type EnterResult = 'stay' | 'removed';

/**
 * Applies the hex an enemy just entered (original spec, step 3: "warehouse
 * hit, unit overrun, village raid"; DESIGN.md 2.5 step 3 for trucks).
 */
function enterHex(ctx: Ctx, enemy: Enemy): EnterResult {
  const { s } = ctx;
  const hex = enemy.hex;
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
    return 'removed';
  }
  overrunSupportAt(ctx, hex, enemy);
  if (ctx.rules.terrain[s.map.terrain[hex] ?? 'field'].income > 0) {
    raidVillage(ctx, hex, enemy);
  }
  return 'stay';
}

/**
 * Destroys every overrunnable player unit (FPV spot, recon wing) and every
 * truck on a hex an enemy entered or spawned on; the enemy keeps moving.
 */
export function overrunSupportAt(ctx: Ctx, hex: HexIndex, enemy: Enemy): void {
  for (const u of ctx.s.units.filter((x) => x.hex === hex)) {
    if (!ctx.rules.units[u.kind].overrunnable) {
      continue;
    }
    ctx.s.units = ctx.s.units.filter((x) => x.id !== u.id);
    ctx.s.stats.unitsLost++;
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
    emit(ctx, { type: 'outpostRevealed', unitId: o.id, hex: o.hex, cause: 'bumped' });
  }
  if (o.holdFire) {
    o.holdFire = false;
    emit(ctx, { type: 'holdFireToggled', unitId: o.id, holdFire: false });
  }
  enemy.bank = 0;
}

/**
 * Turn step 3, enemy movement in spawn order. For each enemy:
 * - skip if pinned (no move points gained);
 * - bank += move points, capped at move points + 1;
 * - step while the bank covers the next hex's move cost (max 4 steps),
 *   re-planning the route before every step;
 * - next hex holds an outpost: bump, stop;
 * - next hex holds 2 enemies: stop;
 * - move, then apply the hex (warehouse hit, overrun, village raid);
 * - stop if now next to a firing outpost.
 */
export function moveEnemies(ctx: Ctx): void {
  const { s, rules, grid } = ctx;
  const fields = new Map<EnemyKind, CostField>();
  const costFieldFor = (kind: EnemyKind): CostField => {
    let f = fields.get(kind);
    if (!f) {
      f = enemyCostField(s, rules, grid, kind);
      fields.set(kind, f);
    }
    return f;
  };
  for (const enemy of [...s.enemies]) {
    if (!s.enemies.includes(enemy) || isPinned(s, grid, enemy)) {
      continue;
    }
    const def = rules.enemies[enemy.kind];
    enemy.bank = Math.min(enemy.bank + def.movePoints, def.movePoints + rules.ai.bankExtra);
    for (let steps = 0; steps < rules.ai.maxStepsPerTurn;) {
      const costField = costFieldFor(enemy.kind);
      const goal = goalFor(s, rules, grid, enemy, costField);
      const next = findPath(grid, enemy.hex, goal, costField)?.[0];
      if (next === undefined) {
        break;
      }
      const cost = moveCost(rules, def.movement, s.map.terrain[next] ?? 'river');
      if (enemy.bank < cost) {
        break;
      }
      const outpost = s.units.find((u) => u.kind === 'outpost' && u.hex === next);
      if (outpost) {
        const wasRevealed = outpost.kind === 'outpost' && outpost.revealed;
        bump(ctx, enemy, outpost.id);
        if (!wasRevealed) {
          fields.clear(); // a newly revealed outpost changes the avoid costs
        }
        break;
      }
      if (enemiesAt(s, next).length >= rules.ai.maxEnemiesPerHex) {
        break;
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
      if (enterHex(ctx, enemy) === 'removed' || isPinned(s, grid, enemy)) {
        break;
      }
    }
  }
}
