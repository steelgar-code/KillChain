/**
 * Seeded pseudo-random numbers (original spec, "Determinism"; DESIGN.md 4).
 *
 * The generator is mulberry32. Its whole state is one unsigned 32-bit integer
 * that lives in `GameState.rng`, so a saved game resumes the exact same
 * sequence. `Math.random` is forbidden in `src/core` (enforced by ESLint).
 *
 * @module
 */

/** A source of uniform floats in [0, 1). */
export type RandomFn = () => number;

/** A seed as the player types or shares it, or as a number. */
export type Seed = string | number;

/**
 * Turns a seed into the initial 32-bit generator state.
 *
 * Numbers are truncated to unsigned 32-bit integers; strings are hashed with
 * FNV-1a, so `"lake-7"` always gives the same game.
 */
export function seedToState(seed: Seed): number {
  if (typeof seed === 'number') {
    return Math.trunc(seed) >>> 0;
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Advances a mulberry32 state by one step.
 *
 * @returns the next state and a float in [0, 1).
 */
export function mulberry32(state: number): { state: number; value: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { state: next, value };
}

/** Random helpers over one source. All methods consume exactly one float. */
export interface Rng {
  /** Uniform float in [0, 1). */
  float(): number;
  /** Uniform integer in [0, n). `n` must be >= 1. */
  int(n: number): number;
  /** Uniform integer in [min, max], inclusive. */
  intBetween(min: number, max: number): number;
  /** True with probability `p` (always consumes one float). */
  chance(p: number): boolean;
  /** A uniform element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
}

/** Builds {@link Rng} helpers over any float source. */
export function rngFrom(random: RandomFn): Rng {
  const int = (n: number): number => Math.floor(random() * n);
  return {
    float: random,
    int,
    intBetween: (min, max) => min + int(max - min + 1),
    chance: (p) => random() < p,
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('rng.pick: empty array');
      }
      return items[int(items.length)] as T;
    },
  };
}

/**
 * A float source that reads and advances `holder.rng` in place. The engine
 * uses it on its private working copy of the state.
 */
export function stateRandom(holder: { rng: number }): RandomFn {
  return () => {
    const { state, value } = mulberry32(holder.rng);
    holder.rng = state;
    return value;
  };
}

/** Shuffles an array in place (Fisher-Yates) and returns it. */
export function shuffle<T>(rng: Rng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const a = items[i] as T;
    items[i] = items[j] as T;
    items[j] = a;
  }
  return items;
}
