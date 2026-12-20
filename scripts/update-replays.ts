/**
 * Regenerates the golden replays in `tests/replays/*.json`.
 *
 * Each replay is a seed, options and the action list a deterministic bot
 * chose, plus the expected final state hash. `tests/replays.test.ts` replays
 * them and fails if any hash changes, so an unintended rules change shows up
 * as a failing test. After an *intended* rules change, run:
 *
 *     npm run replays:update
 *
 * and review the diff (outcome, wave and turn are stored next to the hash so
 * the change is easy to read).
 *
 * Runs directly in Node (type stripping); no build step.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newGame, replay, stateHash, type Action } from '../src/core/index.ts';
import {
  greedyPolicy,
  noisyGreedyPolicy,
  playGame,
  randomPolicy,
  type Policy,
} from '../tests/helpers/bots.ts';

/** A recorded game, as stored in `tests/replays/<name>.json`. */
export interface ReplayFile {
  readonly name: string;
  readonly description: string;
  readonly seed: string;
  readonly options: Record<string, never>;
  readonly expected: {
    readonly hash: string;
    readonly outcome: string | null;
    readonly wave: number;
    readonly turn: number;
    readonly kills: number;
    readonly actions: number;
  };
  readonly actions: readonly Action[];
}

interface Case {
  readonly name: string;
  readonly description: string;
  readonly seed: string;
  readonly policy: () => Policy;
}

const CASES: readonly Case[] = [
  {
    name: 'greedy-1',
    description: 'Greedy bot: outposts, FPV spots, a recon wing and a second truck.',
    seed: 'golden-1',
    policy: greedyPolicy,
  },
  {
    name: 'greedy-7',
    description: 'Greedy bot on another map.',
    seed: 'golden-7',
    policy: greedyPolicy,
  },
  {
    name: 'noisy-greedy',
    description: 'Greedy bot with 30% random actions (UAV re-tasks, truck recalls, toggles).',
    seed: 'golden-3',
    policy: () => noisyGreedyPolicy(3, 0.3),
  },
  {
    name: 'random-play',
    description: 'Random legal actions that strike and build when they can.',
    seed: 'golden-4',
    policy: () => randomPolicy(4, { strikeBias: 0.9, buildBias: 0.7 }),
  },
];

const dir = join(import.meta.dirname, '..', 'tests', 'replays');
mkdirSync(dir, { recursive: true });
for (const file of readdirSync(dir)) {
  if (file.endsWith('.json')) {
    rmSync(join(dir, file));
  }
}

for (const c of CASES) {
  const game = playGame(newGame(c.seed), c.policy());
  const replayed = replay(c.seed, {}, game.actions);
  const hash = stateHash(replayed);
  if (hash !== stateHash(game.state)) {
    throw new Error(`${c.name}: replay does not reproduce the game`);
  }
  const record: ReplayFile = {
    name: c.name,
    description: c.description,
    seed: c.seed,
    options: {},
    expected: {
      hash,
      outcome: replayed.outcome,
      wave: replayed.wave,
      turn: replayed.turn,
      kills: replayed.stats.kills,
      actions: game.actions.length,
    },
    actions: game.actions,
  };
  // One action per line keeps diffs readable.
  const { actions, ...head } = record;
  const body = JSON.stringify(head, null, 2).replace(/\n}$/, '');
  const lines = actions.map((a) => `    ${JSON.stringify(a)}`).join(',\n');
  writeFileSync(join(dir, `${c.name}.json`), `${body},\n  "actions": [\n${lines}\n  ]\n}\n`);
  console.log(
    `${c.name}: ${String(replayed.outcome)} in wave ${replayed.wave}, ` +
      `${game.actions.length} actions, hash ${hash}`,
  );
}
