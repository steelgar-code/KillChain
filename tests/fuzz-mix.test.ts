/**
 * Fuzz with the M3a enemies: the prototype waves are replaced by a test-only
 * wave mix with scout drones and sappers (DESIGN.md 5.27 and 5.28), and many
 * seeded bot games must run to completion with every state invariant intact
 * (`helpers/invariants.ts`), replay deterministically and actually exercise
 * the new rules.
 */
import { describe, expect, it, vi } from 'vitest';
import { checkAction } from '../src/core/actions.ts';
import type { GameEvent } from '../src/core/events.ts';
import { newGame } from '../src/core/game.ts';
import { legalActions } from '../src/core/legal.ts';
import { replay, stateHash } from '../src/core/replay.ts';
import { BASE_RULES } from '../src/data/index.ts';
import type * as WavesModule from '../src/data/waves.ts';
import { noisyGreedyPolicy, playGame, randomPolicy, type Policy } from './helpers/bots.ts';
import { checkInvariants } from './helpers/invariants.ts';

vi.mock('../src/data/waves.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WavesModule>();
  /** Test-only waves: every M3a enemy, alone and mixed with the old ones. */
  const WAVES: typeof original.WAVES = [
    { composition: { scout: 2, sapper: 2, infantry: 2 }, note: 'Test: scouts and sappers' },
    { composition: { sapper: 3, scout: 1, raider: 2, infantry: 3 }, note: 'Test: minefields' },
    {
      composition: { infantry: 4, sapper: 2, scout: 2, armor: 1, aa: 1, ew: 1 },
      note: 'Test: everything',
    },
    { composition: { sapper: 4, scout: 3, infantry: 4, raider: 2, ew: 1 }, note: 'Test: swarm' },
  ];
  return { ...original, WAVES };
});

interface FuzzCase {
  readonly name: string;
  readonly seed: string;
  readonly policy: () => Policy;
}

const CASES: FuzzCase[] = [];
for (let i = 0; i < 12; i++) {
  CASES.push({
    name: `noisy greedy #${i}`,
    seed: `fuzz-mix-greedy-${i}`,
    policy: () => noisyGreedyPolicy(3000 + i, i % 2 ? 0.1 : 0.3),
  });
}
for (let i = 0; i < 8; i++) {
  CASES.push({
    name: `random #${i}`,
    seed: `fuzz-mix-random-${i}`,
    policy: () => randomPolicy(4000 + i, { strikeBias: 0.9, buildBias: 0.7 }),
  });
}

describe('fuzz with scouts and sappers', () => {
  it('uses the test-only wave mix', () => {
    expect(BASE_RULES.waves).toHaveLength(4);
    expect(BASE_RULES.waves[0]?.composition).toEqual({ scout: 2, sapper: 2, infantry: 2 });
  });

  const seen = new Map<string, number>();
  const count = (events: readonly GameEvent[]): void => {
    for (const e of events) {
      const key = e.type === 'outpostRevealed' ? `outpostRevealed:${e.cause}` : e.type;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  };

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const start = newGame(c.seed);
    checkInvariants(start, []);
    let step = 0;
    const game = playGame(start, c.policy(), {
      maxActions: 4000,
      onStep: (state, _action, events) => {
        checkInvariants(state, events);
        count(events);
        if (++step % 25 === 0) {
          for (const a of legalActions(state)) {
            expect(checkAction(state, a)).toBeNull();
          }
        }
      },
    });
    expect(game.state.phase).toBe('over');
  });

  it('exercised the new rules', () => {
    for (const type of [
      'minePlanted',
      'mineRevealed',
      'truckMined',
      'mineStrike',
      'enemyLeft',
      'outpostRevealed:scouted',
    ]) {
      expect(seen.get(type) ?? 0, type).toBeGreaterThan(0);
    }
  });
});

describe('determinism with scouts and sappers', () => {
  it('replaying the recorded actions reproduces the final state', () => {
    for (const c of CASES.filter((_, i) => i % 5 === 0)) {
      const game = playGame(newGame(c.seed), c.policy());
      expect(stateHash(replay(c.seed, {}, game.actions))).toBe(stateHash(game.state));
    }
  });
});
