/**
 * Replays and state hashes (original spec, "Determinism"; DESIGN.md 4): a
 * game is fully described by seed + options + action list.
 *
 * @module
 */
import { apply, type Action, type RejectReason } from './actions.ts';
import { newGame } from './game.ts';
import type { Seed } from './rng.ts';
import type { GameOptions, GameState } from './state.ts';

/** Thrown when a recorded action is illegal during a replay. */
export class ReplayError extends Error {
  override readonly name = 'ReplayError';
  /** Index of the failing action. */
  readonly index: number;
  readonly reason: RejectReason;

  constructor(index: number, reason: RejectReason, action: Action) {
    super(`Replay action ${index} (${JSON.stringify(action)}) was rejected: ${reason}`);
    this.index = index;
    this.reason = reason;
  }
}

/**
 * Replays a game from its seed, options and actions.
 *
 * @throws {ReplayError} if an action is illegal (the replay has diverged).
 */
export function replay(
  seed: Seed,
  options: Partial<GameOptions>,
  actions: readonly Action[],
): GameState {
  let state = newGame(seed, options);
  actions.forEach((action, index) => {
    const r = apply(state, action);
    if (!r.ok) {
      throw new ReplayError(index, r.reason, action);
    }
    state = r.state;
  });
  return state;
}

/** JSON with object keys sorted at every level: equal states give equal text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      return v;
    }
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      sorted[k] = (v as Record<string, unknown>)[k];
    }
    return sorted;
  });
}

/**
 * A short, stable hash of a whole state (cyrb53 over the canonical JSON), for
 * golden replays and desync checks.
 */
export function stateHash(state: GameState): string {
  const text = canonicalJson(state);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hi = (h2 >>> 0).toString(16).padStart(8, '0');
  const lo = (h1 >>> 0).toString(16).padStart(8, '0');
  return hi + lo;
}
