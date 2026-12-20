/**
 * Simple deterministic players for property tests and golden replays.
 *
 * Bots see the game only through the public API (`legalActions`, `view`), so
 * they never use hidden information. Each bot has its own xorshift generator,
 * separate from the engine's RNG. This file runs both under Vitest and
 * directly in Node (`scripts/update-replays.ts`), so it uses only erasable
 * TypeScript syntax.
 */
import { botRandom, randomPolicy } from '../../src/sim/bots/random.ts';
import {
  apply,
  legalActions,
  view,
  type Action,
  type GameEvent,
  type GameState,
  type HexIndex,
  type PlayerView,
} from '../../src/core/index.ts';

export { botRandom, randomPolicy } from '../../src/sim/bots/random.ts';
export type { RandomPolicyOptions } from '../../src/sim/bots/random.ts';

/** Picks the next action from the full state. `legal` is never empty. */
export type Policy = (state: GameState, legal: readonly Action[]) => Action;

function first(legal: readonly Action[]): Action {
  const a = legal[0];
  if (!a) throw new Error('no legal action');
  return a;
}

function distanceTo(v: PlayerView, a: HexIndex, b: HexIndex): number {
  const ar = Math.floor(a / v.width);
  const br = Math.floor(b / v.width);
  const aq = (a % v.width) - ((ar - (ar & 1)) >> 1);
  const bq = (b % v.width) - ((br - (br & 1)) >> 1);
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/**
 * A plain "sensible" player: builds a screen of outposts, FPV spots and one
 * recon wing north of the warehouse, keeps a UAV up, strikes the weakest
 * visible enemy in reach (else clears the revealed mine with the best odds)
 * and buys a second truck. Deterministic.
 */
export function greedyPolicy(): Policy {
  return (state, legal) => {
    const v = view(state);
    const find = (pred: (a: Action) => boolean): Action | undefined => legal.find(pred);

    if (v.phase === 'planning') {
      const count = (kind: string): number => v.units.filter((u) => u.kind === kind).length;
      const target: readonly [string, number][] = [
        ['outpost', 2],
        ['fpv', 2],
        ['recon', 1],
        ['outpost', 3],
        ['fpv', 3],
      ];
      for (const [kind, wanted] of target) {
        if (count(kind) >= wanted) continue;
        // The buildable hex closest to a point a few rows north of the warehouse.
        const anchor = v.warehouse - v.width * (kind === 'outpost' ? 6 : 3);
        const places = legal.filter(
          (a): a is Extract<Action, { type: 'place' }> => a.type === 'place' && a.unit === kind,
        );
        let best: Extract<Action, { type: 'place' }> | undefined;
        for (const p of places) {
          if (!best || distanceTo(v, p.hex, anchor) < distanceTo(v, best.hex, anchor)) best = p;
        }
        if (best) return best;
      }
      if (v.fleet.trucks + v.fleet.onOrder < 2) {
        const buy = find((a) => a.type === 'buyTruck');
        if (buy) return buy;
      }
      return find((a) => a.type === 'startWave') ?? first(legal);
    }

    // Wave: strike the weakest visible enemy in reach.
    const targets = [...v.enemies]
      .filter((e) => e.strikers.length > 0)
      .sort((a, b) => a.hp - b.hp || b.strikeChance - a.strikeChance || a.id - b.id);
    const target = targets[0];
    if (target) {
      const strike = find(
        (a) => a.type === 'strike' && a.enemyId === target.id && a.unitId === target.strikers[0],
      );
      if (strike) return strike;
    }
    // Else clear the revealed mine with the best odds.
    const mine = [...v.mines]
      .filter((m) => m.strikers.length > 0)
      .sort((a, b) => b.strikeChance - a.strikeChance || a.hex - b.hex)[0];
    if (mine) {
      const strike = find(
        (a) => a.type === 'strikeMine' && a.hex === mine.hex && a.unitId === mine.strikers[0],
      );
      if (strike) return strike;
    }
    // Keep a UAV over the middle of the map.
    const launch = find(
      (a) => a.type === 'launchUav' && distanceTo(v, a.hex, v.warehouse - v.width * 7) === 0,
    );
    if (launch) return launch;
    const order = find((a) => a.type === 'orderUav');
    if (order) return order;
    return find((a) => a.type === 'endTurn') ?? first(legal);
  };
}

/**
 * {@link greedyPolicy} with noise: a random legal action (by
 * {@link randomPolicy}) with probability `epsilon`. Reaches later waves than
 * pure random play while still exploring odd choices.
 */
export function noisyGreedyPolicy(seed: number, epsilon = 0.3): Policy {
  const random = botRandom(seed ^ 0x2545f491);
  const greedy = greedyPolicy();
  const noise = randomPolicy(seed, { startChance: 0.05, endChance: 0.1 });
  return (state, legal) => (random() < epsilon ? noise(state, legal) : greedy(state, legal));
}

/** The record of one bot game. */
export interface PlayedGame {
  readonly state: GameState;
  readonly actions: Action[];
  /** Every state, including the first (only if `keepStates`). */
  readonly states: GameState[];
  readonly events: GameEvent[];
}

/**
 * Plays a game with a policy until it ends or `maxActions` is reached.
 * `onStep` runs after every applied action.
 */
export function playGame(
  start: GameState,
  policy: Policy,
  options: {
    maxActions?: number;
    keepStates?: boolean;
    onStep?: (state: GameState, action: Action, events: readonly GameEvent[]) => void;
  } = {},
): PlayedGame {
  const maxActions = options.maxActions ?? 5000;
  let state = start;
  const actions: Action[] = [];
  const states: GameState[] = options.keepStates ? [start] : [];
  const events: GameEvent[] = [];
  while (state.phase !== 'over' && actions.length < maxActions) {
    const legal = legalActions(state);
    const action = policy(state, legal);
    const r = apply(state, action);
    if (!r.ok) {
      throw new Error(`bot chose an illegal action ${JSON.stringify(action)}: ${r.reason}`);
    }
    state = r.state;
    actions.push(action);
    events.push(...r.events);
    if (options.keepStates) states.push(state);
    options.onStep?.(state, action, r.events);
  }
  return { state, actions, states, events };
}
