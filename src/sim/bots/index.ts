/**
 * Registry of the simulator's bot strategies.
 *
 * @module
 */
import { heuristicBot, STRATEGIES } from './heuristic.ts';
import { passiveBot, randomBot } from './random.ts';
import type { BotFactory } from './types.ts';

export type { Bot, BotFactory, BotInput } from './types.ts';
export { hashSeed, seededRandom } from './types.ts';
export { STRATEGIES, heuristicBot } from './heuristic.ts';
export type { Strategy } from './heuristic.ts';
export { botRandom, passiveBot, randomBot, randomPolicy } from './random.ts';
export type { Policy, RandomPolicyOptions } from './random.ts';

/** Every strategy by id, in report order. */
export const BOTS: Readonly<Record<string, BotFactory>> = {
  ...Object.fromEntries(STRATEGIES.map((s) => [s.id, heuristicBot(s)])),
  random: randomBot,
  passive: passiveBot,
};

/** Strategy ids in report order. */
export const BOT_IDS: readonly string[] = [...STRATEGIES.map((s) => s.id), 'random', 'passive'];
