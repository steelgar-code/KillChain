/**
 * Property tests: many seeded games with random and noisy-greedy players run
 * to completion without throwing, and the state invariants hold after every
 * action (DESIGN.md sections 2 and 4).
 */
import { describe, expect, it } from 'vitest';
import { checkAction } from '../src/core/actions.ts';
import { newGame } from '../src/core/game.ts';
import { legalActions } from '../src/core/legal.ts';
import { replay, stateHash } from '../src/core/replay.ts';
import type { GameMode } from '../src/data/index.ts';
import { noisyGreedyPolicy, playGame, randomPolicy, type Policy } from './helpers/bots.ts';
import { checkInvariants } from './helpers/invariants.ts';

interface FuzzCase {
  readonly name: string;
  readonly seed: string;
  readonly policy: () => Policy;
  /** Difficulty level (default normal). */
  readonly mode?: GameMode;
}

const CASES: FuzzCase[] = [];
for (let i = 0; i < 20; i++) {
  const options = [{}, { strikeBias: 0.9, buildBias: 0.7 }, { startChance: 0.02, endChance: 0.6 }][
    i % 3
  ];
  CASES.push({
    name: `random #${i}`,
    seed: `fuzz-random-${i}`,
    policy: () => randomPolicy(1000 + i, options),
  });
}
for (let i = 0; i < 20; i++) {
  CASES.push({
    name: `noisy greedy #${i}`,
    seed: `fuzz-greedy-${i}`,
    // Little noise in every third game, so that some reach later waves.
    policy: () => noisyGreedyPolicy(2000 + i, [0.4, 0.15, 0.02][i % 3]),
  });
}

for (const mode of ['easy', 'hard', 'survival'] as const) {
  for (let i = 0; i < 4; i++) {
    CASES.push({
      name: `${mode} #${i}`,
      seed: `fuzz-${mode}-${i}`,
      policy: () => noisyGreedyPolicy(3000 + i, i % 2 === 0 ? 0.02 : 0.2),
      mode,
    });
  }
}

describe('fuzz: seeded games run to completion with invariants', () => {
  const summary = { waves: 0, maxWave: 0, actions: 0 };

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const start = newGame(c.seed, { mode: c.mode ?? 'normal' });
    checkInvariants(start, []);
    let step = 0;
    const game = playGame(start, c.policy(), {
      maxActions: 4000,
      onStep: (state, _action, events) => {
        checkInvariants(state, events);
        if (++step % 25 === 0) {
          for (const a of legalActions(state)) {
            expect(checkAction(state, a)).toBeNull();
          }
        }
      },
    });
    expect(game.state.phase).toBe('over');
    summary.waves += game.state.wave;
    summary.maxWave = Math.max(summary.maxWave, game.state.wave);
    summary.actions += game.actions.length;
  });

  it('explored a meaningful part of the game', () => {
    expect(summary.waves).toBeGreaterThan(CASES.length + 10);
    expect(summary.maxWave).toBeGreaterThanOrEqual(3);
    expect(summary.actions).toBeGreaterThan(1500);
  });
});

describe('determinism', () => {
  it('replaying the recorded actions reproduces the final state', () => {
    for (const c of CASES.filter((c, i) => i % 8 === 0 && c.mode === undefined)) {
      const game = playGame(newGame(c.seed), c.policy());
      expect(stateHash(replay(c.seed, {}, game.actions))).toBe(stateHash(game.state));
    }
  });

  it('the same seed always generates the same game', () => {
    expect(stateHash(newGame('same'))).toBe(stateHash(newGame('same')));
    expect(stateHash(newGame('same'))).not.toBe(stateHash(newGame('other')));
  });
});
