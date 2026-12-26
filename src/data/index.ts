/**
 * Base game data. {@link BASE_RULES} bundles every tunable number and
 * {@link modeRules} what a difficulty level changes; the engine reads the
 * rules of a game through `src/core/rules.ts`.
 *
 * @module
 */
import { AI } from './ai.ts';
import { ECONOMY } from './economy.ts';
import { ENEMIES } from './enemies.ts';
import { EXPERIENCE } from './experience.ts';
import { LOGISTICS } from './logistics.ts';
import { COVER, SENSORS } from './sensors.ts';
import { TERRAIN } from './terrain.ts';
import { GAME_MODES, MODES } from './modes.ts';
import type { EnemyDef, GameMode, Rules } from './types.ts';
import { UNITS } from './units.ts';
import { GROWTH, INTEL, SPAWNING, WAVES } from './waves.ts';

export type * from './types.ts';
export * from './map.ts';
export { AI } from './ai.ts';
export { ECONOMY } from './economy.ts';
export { ENEMIES, ENEMY_KINDS } from './enemies.ts';
export { EXPERIENCE, UNIT_RANKS } from './experience.ts';
export { LOGISTICS } from './logistics.ts';
export { GAME_MODES, MODES } from './modes.ts';
export type { ModeDef } from './modes.ts';
export { COVER, SENSORS } from './sensors.ts';
export { TERRAIN, TERRAIN_IDS } from './terrain.ts';
export { UNITS, UNIT_KINDS } from './units.ts';
export { ATTACK_PLANS, GROWTH, HARD_WAVES, INTEL, SPAWNING, WAVES, kindsIn } from './waves.ts';

/** Recursively freezes plain data so shared rule objects cannot be changed. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) {
      deepFreeze(v);
    }
    Object.freeze(value);
  }
  return value;
}

/**
 * The base rule set: Normal, before any upgrade. Deeply frozen: derive
 * modified copies instead of mutating it.
 */
export const BASE_RULES: Rules = deepFreeze({
  terrain: TERRAIN,
  units: UNITS,
  enemies: ENEMIES,
  economy: ECONOMY,
  logistics: LOGISTICS,
  sensors: SENSORS,
  cover: COVER,
  experience: EXPERIENCE,
  ai: AI,
  waves: WAVES,
  growth: null,
  spawning: SPAWNING,
  intel: INTEL,
});

/** The base rules with what `mode` changes; `endless`: the waves go on (DESIGN.md 6.29). */
function deriveRules(mode: GameMode, endless: boolean): Rules {
  const def = MODES[mode];
  const { aa, ew } = BASE_RULES.enemies;
  /** With escorted armor around, support units choose armor first. */
  const armorFirst = (e: EnemyDef): EnemyDef =>
    e.goal.kind === 'escort' ? { ...e, goal: { ...e.goal, prefers: 'armor' } } : e;
  return deepFreeze({
    ...BASE_RULES,
    enemies:
      def.escortsFromWave === null
        ? BASE_RULES.enemies
        : { ...BASE_RULES.enemies, aa: armorFirst(aa), ew: armorFirst(ew) },
    economy: { ...BASE_RULES.economy, ...def.economy, ...(endless ? { restock: true } : {}) },
    waves: def.waves,
    growth: endless ? GROWTH : null,
    spawning: { ...BASE_RULES.spawning, escortsFromWave: def.escortsFromWave },
  });
}

const DERIVED = new Map(
  GAME_MODES.flatMap((mode) =>
    [false, true].map((endless) => [`${mode}/${endless}`, deriveRules(mode, endless)] as const),
  ),
);

/**
 * The rules of a mode; always the same frozen object for the same arguments.
 *
 * @param endless The waves go on after the planned ones: always in survival,
 *   and after a won Hard game that the player continues.
 */
export function modeRules(mode: GameMode, endless: boolean = MODES[mode].endless): Rules {
  if (mode === 'normal' && !endless) return BASE_RULES;
  return DERIVED.get(`${mode}/${endless}`) ?? BASE_RULES;
}
