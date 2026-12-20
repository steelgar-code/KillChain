/**
 * Player unit table (original spec, "Player units"; DESIGN.md 2.2 for the
 * crate-based UAV replacement and section 3 for the removed supply hub).
 *
 * @module
 */
import type { UnitDefs, UnitKind } from './types.ts';

/** Unit kinds in a fixed order (build menu order). */
export const UNIT_KINDS: readonly UnitKind[] = ['fpv', 'recon', 'outpost'];

/** Base player unit definitions. */
export const UNITS: UnitDefs = {
  fpv: {
    kind: 'fpv',
    name: 'FPV spot',
    cost: 8,
    overrunnable: true,
    startStock: 2,
    maxStock: 4,
    range: 4,
    launchesPerTurn: 1,
    hitChance: 0.75,
    jammedHitChance: 0.4,
    damage: 1,
    streakProtection: { duds: 2, bonus: 0.15, maxChance: 0.95 },
  },
  recon: {
    kind: 'recon',
    name: 'Recon wing',
    cost: 10,
    overrunnable: true,
    uavRange: 6,
    loiterRadius: 2,
    flightTurns: 6,
    rechargeTurns: 3,
    recallRecharge: { base: 3, divisor: 2, min: 1 },
    replacementCrates: 2,
    replacementRechargeTurns: 2,
  },
  outpost: {
    kind: 'outpost',
    name: 'Hidden outpost',
    cost: 6,
    overrunnable: false,
    maxHp: 3,
    hitChance: 0.55,
    armoredHitChance: 0.3,
    damage: 1,
  },
};
