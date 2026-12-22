/**
 * Golden replays (original spec, "Determinism"): recorded seeds and action
 * lists must reproduce the stored final state hash. A failure means the
 * rules or the RNG use changed; if that was intended, run
 * `npm run replays:update` and review the diff.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Action } from '../src/core/actions.ts';
import { replay, ReplayError, stateHash } from '../src/core/replay.ts';
import type { ReplayFile } from '../scripts/update-replays.ts';

const dir = join(import.meta.dirname, 'replays');
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const load = (file: string): ReplayFile =>
  JSON.parse(readFileSync(join(dir, file), 'utf8')) as ReplayFile;

describe('golden replays', () => {
  it('there are recorded replays', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it.each(files)('%s reproduces its final state', (file) => {
    const r = load(file);
    const final = replay(r.seed, r.options, r.actions);
    expect({
      outcome: final.outcome,
      wave: final.wave,
      turn: final.turn,
      kills: final.stats.kills,
      actions: r.actions.length,
    }).toEqual({
      outcome: r.expected.outcome,
      wave: r.expected.wave,
      turn: r.expected.turn,
      kills: r.expected.kills,
      actions: r.expected.actions,
    });
    expect(stateHash(final)).toBe(r.expected.hash);
  });
});

describe('replay errors', () => {
  it('reports the index and reason of the first illegal action', () => {
    const actions: Action[] = [{ type: 'startWave' }, { type: 'startWave' }];
    let error: unknown;
    try {
      replay('bad-replay', {}, actions);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ReplayError);
    expect(error).toMatchObject({ index: 1, reason: 'notPlanning' });
  });

  it('rejects unknown options', () => {
    expect(() => replay('x', { mapSize: 'gigantic' as 'standard' }, [])).toThrow(
      /Unknown map size/,
    );
  });
});
