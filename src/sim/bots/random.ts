/**
 * The two floor strategies: `random` (uniform legal play, the baseline) and
 * `passive` (builds nothing and only ends turns).
 *
 * `randomPolicy` is also the engine fuzz tests' random player
 * (`tests/helpers/bots.ts` re-exports it), so the tests and the simulator
 * share one implementation. It needs only the phase, so it accepts either a
 * `GameState` or a `PlayerView`.
 *
 * @module
 */
import type { Action, Phase } from '../../core/index.ts';
import { hashSeed, seededRandom, type Bot, type BotFactory } from './types.ts';

/** Re-exported so tests keep their old import name. */
export const botRandom = seededRandom;

/** Picks the next action. `legal` is never empty. */
export type Policy = (state: { readonly phase: Phase }, legal: readonly Action[]) => Action;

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
  const random = seededRandom(seed);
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

/** The `random` strategy: random legal play that builds and strikes now and then. */
export const randomBot: BotFactory = (gameSeed) => {
  const policy = randomPolicy(hashSeed(gameSeed) ^ 0x7a3b, {
    startChance: 0.15,
    endChance: 0.3,
    strikeBias: 0.4,
    buildBias: 0.4,
  });
  const bot: Bot = { id: 'random', decide: ({ view, legal }) => policy(view, legal) };
  return bot;
};

/** The `passive` strategy: builds nothing, only starts waves and ends turns. */
export const passiveBot: BotFactory = () => ({
  id: 'passive',
  decide: ({ legal }) => {
    const act =
      legal.find((a) => a.type === 'startWave') ??
      legal.find((a) => a.type === 'endTurn') ??
      legal[0];
    if (!act) {
      throw new Error('passive: no legal action');
    }
    return act;
  },
});
