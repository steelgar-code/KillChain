/**
 * Unit experience (DESIGN.md 6.32): every game unit gains experience by doing
 * its job and rises from Newbie to Elite. Its rank multiplies the rolls it
 * makes itself and the rolls made against it. The shown chance is always the
 * rolled one, so both are whole percents.
 *
 * @module
 */
import { UNIT_RANKS, type Rules, type UnitKind, type UnitRank } from '../data/index.ts';
import { emit, type Ctx } from './context.ts';
import type { GameState, PlayerUnit } from './state.ts';

type XpRules = Pick<Rules, 'experience'>;

/** What the rank of a unit depends on. */
export interface Experienced {
  readonly kind: UnitKind;
  readonly xp: number;
}

/** The rank of a game unit: the last one whose threshold it has reached. */
export function rankOf(rules: XpRules, unit: Experienced): UnitRank {
  const thresholds = rules.experience.thresholds[unit.kind];
  return UNIT_RANKS.findLast((rank) => unit.xp >= thresholds[rank]) ?? 'newbie';
}

/** The next rank of a game unit and the experience it takes, or `null` at the last one. */
export function nextRank(
  rules: XpRules,
  unit: Experienced,
): { readonly rank: UnitRank; readonly xp: number } | null {
  const rank = UNIT_RANKS[UNIT_RANKS.indexOf(rankOf(rules, unit)) + 1];
  return rank === undefined ? null : { rank, xp: rules.experience.thresholds[unit.kind][rank] };
}

/** Experience of a new unit: the units placed before wave 1 start one rank higher. */
export function startXp(
  rules: XpRules,
  state: Pick<GameState, 'phase' | 'wave'>,
  kind: UnitKind,
): number {
  const { startRank, thresholds } = rules.experience;
  const first = state.phase === 'planning' && state.wave === 1;
  return thresholds[kind][first ? startRank.beforeWave1 : startRank.later];
}

/** `chance` times `factor` in whole percent; an increase stops at `maxChance`. */
function scaled(rules: XpRules, chance: number, factor: number): number {
  if (factor === 1) return chance;
  // The small term keeps halves like 0.385 from falling to the lower percent.
  const p = Math.round(chance * factor * 100 + 1e-9) / 100;
  return factor < 1 ? p : Math.max(chance, Math.min(rules.experience.maxChance, p));
}

/** A chance of a roll that a unit of `rank` makes itself: to hit, to spot, to find. */
export function ownChance(rules: XpRules, rank: UnitRank, chance: number): number {
  return scaled(rules, chance, rules.experience.ranks[rank].own);
}

/** A chance of a roll against a unit of `rank`: an enemy unit hits it. */
export function chanceAgainst(rules: XpRules, rank: UnitRank, chance: number): number {
  return scaled(rules, chance, rules.experience.ranks[rank].against);
}

/** The unit has done its job: adds experience, and reports a new rank. */
export function gainXp(ctx: Ctx, unit: PlayerUnit, amount: number): void {
  const before = rankOf(ctx.rules, unit);
  unit.xp += amount;
  const rank = rankOf(ctx.rules, unit);
  if (rank !== before) emit(ctx, { type: 'unitPromoted', unitId: unit.id, rank });
}
