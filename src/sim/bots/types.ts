/**
 * The bot interface of the simulator.
 *
 * **Fair play is structural.** A bot never receives the {@link GameState}: its
 * only inputs are the player's {@link PlayerView}, the list of legal actions
 * and the player-visible events of the previous action ({@link BotInput}).
 * Everything a bot may know is therefore exactly what a human player could
 * read from the screen. ESLint additionally forbids the bot modules from
 * importing the state, `view`, `apply` or the rules data (see
 * `eslint.config.js` and `tests/sim-bots.test.ts`).
 *
 * @module
 */
import type { Action, GameEvent, PlayerView } from '../../core/index.ts';

/** Everything a bot may look at when choosing its next action. */
export interface BotInput {
  /** The player's view of the game right now. */
  readonly view: PlayerView;
  /** Every legal action now, in the engine's deterministic order. Never empty. */
  readonly legal: readonly Action[];
  /** Player-visible events of the previous action (empty before the first). */
  readonly events: readonly GameEvent[];
}

/**
 * A player. One instance plays one game and may keep memory between calls;
 * it must be deterministic for a given game seed (use {@link seededRandom}).
 */
export interface Bot {
  /** Strategy id, e.g. `balanced`. */
  readonly id: string;
  /** Chooses the next action; the result must be one of `input.legal`. */
  decide(input: BotInput): Action;
}

/** Creates a fresh bot for a game with the given seed (string or number). */
export type BotFactory = (gameSeed: string | number) => Bot;

/** A small seeded generator (xorshift32) for bot tie-breaking and noise. */
export function seededRandom(seed: number): () => number {
  // Scramble the seed so small seeds do not start with tiny outputs.
  let x = Math.imul(seed ^ 0x5bd1e995, 0x9e3779b1) >>> 0 || 0x9e3779b9;
  const next = (): number => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 0x100000000;
  };
  for (let i = 0; i < 8; i++) next();
  return next;
}

/** FNV-1a hash of a string or number, as a 32-bit integer. */
export function hashSeed(seed: string | number): number {
  const text = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
