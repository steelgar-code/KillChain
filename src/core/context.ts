/**
 * The working context of one `apply` call: a private mutable copy of the
 * state, the effective rules, the grid tables, the random source and the
 * event list being built.
 *
 * @module
 */
import type { Rules } from '../data/index.ts';
import { cloneState } from './clone.ts';
import type { GameEvent } from './events.ts';
import { getGrid, type Grid } from './hex.ts';
import { rngFrom, stateRandom, type RandomFn, type Rng } from './rng.ts';
import { rulesFor } from './rules.ts';
import type { GameState } from './state.ts';

/** Mutable working context passed through the rules code. */
export interface Ctx {
  /** Private working copy; mutated in place. */
  readonly s: GameState;
  readonly rules: Rules;
  readonly grid: Grid;
  readonly rng: Rng;
  readonly events: GameEvent[];
}

/**
 * Creates a context over a copy of `state`. By default randomness comes from
 * (and advances) the copy's `rng` field; tests may inject another source.
 */
export function createCtx(state: GameState, random?: RandomFn): Ctx {
  const s = cloneState(state);
  return {
    s,
    rules: rulesFor(s),
    grid: getGrid(s.map.width, s.map.height),
    rng: rngFrom(random ?? stateRandom(s)),
    events: [],
  };
}

/** Records an event. */
export function emit(ctx: Ctx, event: GameEvent): void {
  ctx.events.push(event);
}
