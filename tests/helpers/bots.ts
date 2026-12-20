/**
 * Simple deterministic players for property tests and golden replays.
 *
 * Bots see the game only through the public API (`legalActions`, `view`), so
 * they never use hidden information. Each bot has its own xorshift generator,
 * separate from the engine's RNG. This file runs both under Vitest and
 * directly in Node (`scripts/update-replays.ts`), so it uses only erasable
 * TypeScript syntax.
 */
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

/** Picks the next action. `legal` is never empty. */
export type Policy = (state: GameState, legal: readonly Action[]) => Action;

/** A small seeded generator (xorshift32) for bot choices. */
export function botRandom(seed: number): () => number {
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

function pickOne<T>(items: readonly T[], random: () => number): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) {
    throw new Error('pickOne: empty list');
  }
  return item;
}

/** Tuning for {@link randomPolicy}. */
export interface RandomPolicyOptions {
  /** Chance per decision of starting the wave during planning (default 0.1). */
  readonly startChance?: number;
  /** Chance per decision of ending the turn during a wave (default 0.3). */
  readonly endChance?: number;
  /** Chance per decision of striking when a strike is possible (default 0). */
  readonly strikeBias?: number;
  /** Chance per planning decision of placing a unit when one is affordable (default 0). */
  readonly buildBias?: number;
}

/**
 * Random legal play: picks an action *type* uniformly among those available,
 * then a random action of that type. Starting the wave and ending the turn
 * have their own chances so games always progress; `strikeBias` and
 * `buildBias` make the bot fight back so games reach later waves.
 */
export function randomPolicy(seed: number, options: RandomPolicyOptions = {}): Policy {
  const random = botRandom(seed);
  const startChance = options.startChance ?? 0.1;
  const endChance = options.endChance ?? 0.3;
  const strikeBias = options.strikeBias ?? 0;
  const buildBias = options.buildBias ?? 0;
  return (state, legal) => {
    const end = legal.find((a) => a.type === 'endTurn' || a.type === 'startWave');
    if (end && random() < (state.phase === 'planning' ? startChance : endChance)) {
      return end;
    }
    const strikes = legal.filter((a) => a.type === 'strike' || a.type === 'strikeMine');
    if (strikes.length > 0 && random() < strikeBias) {
      return pickOne(strikes, random);
    }
    const places = legal.filter((a) => a.type === 'place');
    if (places.length > 0 && random() < buildBias) {
      return pickOne(places, random);
    }
    const types = [...new Set(legal.map((a) => a.type))];
    const type = pickOne(types, random);
    return pickOne(
      legal.filter((a) => a.type === type),
      random,
    );
  };
}

function first(legal: readonly Action[]): Action {
  return pickOne(legal.slice(0, 1), () => 0);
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
