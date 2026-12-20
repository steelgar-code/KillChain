/**
 * Copying states. `apply` works on a private deep copy so the caller's state
 * is never mutated.
 *
 * @module
 */
import type { GameState } from './state.ts';

/** Deep-copies plain JSON-like data (objects, arrays, primitives). */
export function cloneJson<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i++) {
      out[i] = cloneJson<unknown>(value[i]);
    }
    return out as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = cloneJson<unknown>(v);
  }
  return out as T;
}

/**
 * Deep-copies a state. The map is immutable and shared between all states of
 * a game, so it is copied by reference.
 */
export function cloneState(state: GameState): GameState {
  const { map, ...rest } = state;
  return { ...cloneJson(rest), map };
}
