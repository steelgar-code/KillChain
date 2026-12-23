/**
 * Base game data. {@link BASE_RULES} bundles every tunable number; the engine
 * derives the effective rules of a game from it (`src/core/rules.ts`).
 *
 * @module
 */
import { AI } from './ai.ts';
import { ECONOMY } from './economy.ts';
import { ENEMIES } from './enemies.ts';
import { LOGISTICS } from './logistics.ts';
import { COVER, SENSORS } from './sensors.ts';
import { TERRAIN } from './terrain.ts';
import type { Rules } from './types.ts';
import { UNITS } from './units.ts';
import { INTEL, SPAWNING, WAVES } from './waves.ts';

export type * from './types.ts';
export * from './map.ts';
export { AI } from './ai.ts';
export { ECONOMY } from './economy.ts';
export { ENEMIES, ENEMY_KINDS } from './enemies.ts';
export { LOGISTICS } from './logistics.ts';
export { COVER, SENSORS } from './sensors.ts';
export { TERRAIN, TERRAIN_IDS } from './terrain.ts';
export { UNITS, UNIT_KINDS } from './units.ts';
export { INTEL, SPAWNING, WAVES, kindsIn } from './waves.ts';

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
 * The base rule set, before any upgrade or difficulty modifier. Deeply frozen:
 * derive modified copies instead of mutating it.
 */
export const BASE_RULES: Rules = deepFreeze({
  terrain: TERRAIN,
  units: UNITS,
  enemies: ENEMIES,
  economy: ECONOMY,
  logistics: LOGISTICS,
  sensors: SENSORS,
  cover: COVER,
  ai: AI,
  waves: WAVES,
  spawning: SPAWNING,
  intel: INTEL,
});
