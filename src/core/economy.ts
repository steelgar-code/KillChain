/**
 * Supply pool and income (original spec, "Supply and economy"; DESIGN.md
 * section 2 keeps the pool and its cap; DESIGN.md 6.1 replaces the village
 * income and raids with a fixed income per wave turn).
 *
 * @module
 */
import { emit, type Ctx } from './context.ts';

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
 * Upkeep: adds this turn's fixed income (`economy.incomePerTurn`), capped
 * (DESIGN.md 6.1).
 */
export function collectIncome(ctx: Ctx): void {
  const amount = ctx.rules.economy.incomePerTurn;
  const { gained, wasted } = addSupply(ctx, amount);
  emit(ctx, { type: 'income', amount, gained, wasted, supply: ctx.s.supply });
}
