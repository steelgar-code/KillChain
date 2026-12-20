/**
 * Supply pool, income and village raids (original spec, "Supply and
 * economy"; DESIGN.md section 2 keeps the pool and its cap).
 *
 * @module
 */
import { emit, type Ctx } from './context.ts';
import type { HexIndex } from './hex.ts';
import { incomePerTurn } from './queries.ts';
import type { Enemy } from './state.ts';

/**
 * Adds supply to the pool, capped at `supplyCap`. Everything that would go
 * above the cap is lost (and counted in `stats.supplyWasted`). This applies to
 * income, the wave bonus, truck refunds and unit-removal refunds alike, so
 * the pool never exceeds the cap (DESIGN.md 5.6).
 */
export function addSupply(ctx: Ctx, amount: number): { gained: number; wasted: number } {
  const cap = ctx.rules.economy.supplyCap;
  const before = ctx.s.supply;
  ctx.s.supply = Math.min(cap, before + amount);
  const gained = Math.max(0, ctx.s.supply - before);
  const wasted = amount - gained;
  ctx.s.stats.supplyWasted += wasted;
  return { gained, wasted };
}

/** Removes supply from the pool. Callers check affordability first. */
export function spendSupply(ctx: Ctx, amount: number): void {
  if (amount > ctx.s.supply) {
    throw new Error(`Cannot spend ${amount} supply with ${ctx.s.supply} in the pool`);
  }
  ctx.s.supply -= amount;
}

/**
 * Upkeep: raid counters tick down by one. Runs after {@link collectIncome}, so
 * a counter of `n` means exactly `n` more incomes lost (DESIGN.md 5.5).
 */
export function tickRaids(ctx: Ctx): void {
  const raided = ctx.s.raided;
  for (let i = 0; i < raided.length; i++) {
    const r = raided[i] ?? 0;
    if (r > 0) {
      raided[i] = r - 1;
    }
  }
}

/** Upkeep: adds this turn's income (1 + 1 per village not raided), capped. */
export function collectIncome(ctx: Ctx): void {
  const amount = incomePerTurn(ctx.s, ctx.rules);
  const { gained, wasted } = addSupply(ctx, amount);
  emit(ctx, { type: 'income', amount, gained, wasted, supply: ctx.s.supply });
}

/**
 * An enemy entering a village raids it: no income for the next `raidTurns`
 * upkeeps; the counter restarts if raided again (original spec, "Raids";
 * DESIGN.md 5.5).
 */
export function raidVillage(ctx: Ctx, hex: HexIndex, enemy: Enemy): void {
  const turns = ctx.rules.economy.raidTurns;
  ctx.s.raided[hex] = turns;
  emit(ctx, { type: 'villageRaided', hex, turns, enemyId: enemy.id, enemyKind: enemy.kind });
}
