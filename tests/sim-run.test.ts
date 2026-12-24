import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOT_IDS } from '../src/sim/bots/index.ts';
import { planJobs, runSimulation } from '../src/sim/run.ts';

const strip = (r: { timing: unknown }): string => JSON.stringify({ ...r, timing: null });
const cli = join(import.meta.dirname, '..', 'src', 'sim', 'cli.ts');

describe('runner', () => {
  it('plans batches per strategy', () => {
    const jobs = planJobs(['a', 'b'], 5, 's', 2);
    expect(jobs.map((j) => [j.bot, j.start, j.count])).toEqual([
      ['a', 0, 2],
      ['a', 2, 2],
      ['a', 4, 1],
      ['b', 0, 2],
      ['b', 2, 2],
      ['b', 4, 1],
    ]);
  });

  it('finishes 20 games per strategy without errors', async () => {
    const report = await runSimulation({ games: 20, seed: 'e2e', workers: 1 });
    expect(report.errors).toEqual([]);
    expect(report.bots.map((b) => b.bot)).toEqual(BOT_IDS);
    for (const b of report.bots) expect(b.games).toBe(20);
    const wins = (id: string): number => report.bots.find((b) => b.bot === id)?.victories ?? 0;
    expect(wins('passive')).toBe(0);
    expect(wins('balanced')).toBeGreaterThanOrEqual(wins('random'));
  }, 60_000);

  it('is deterministic: same flags, same report, whatever the worker count', async () => {
    const opts = { games: 12, bots: ['balanced', 'random'], seed: 'det', batch: 5 };
    const a = await runSimulation({ ...opts, workers: 1 });
    const b = await runSimulation({ ...opts, workers: 1 });
    const c = await runSimulation({ ...opts, workers: 3 });
    expect(strip(b)).toBe(strip(a));
    expect(strip(c)).toBe(strip(a));
    const other = await runSimulation({ ...opts, seed: 'det2', workers: 1 });
    expect(strip(other)).not.toBe(strip(a));
  }, 60_000);
});

describe('difficulty (DESIGN.md 6.29)', () => {
  it('plays the waves of the chosen level', async () => {
    const report = await runSimulation({
      games: 2,
      bots: ['balanced'],
      seed: 'hard',
      workers: 1,
      mode: 'hard',
    });
    expect(report.errors).toEqual([]);
    expect(report.meta.totalWaves).toBe(15);
  }, 60_000);
});

describe('cli', () => {
  const run = (...args: string[]): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

  it('writes JSON and Markdown reports and exits 0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kc-sim-'));
    const r = run(
      '--games',
      '4',
      '--bot',
      'balanced,passive',
      '--workers',
      '1',
      '--out',
      join(dir, 'r.json'),
      '--md',
      join(dir, 'r.md'),
      '--quiet',
    );
    expect(r.status).toBe(0);
    const json = JSON.parse(readFileSync(join(dir, 'r.json'), 'utf8')) as { bots: unknown[] };
    expect(json.bots).toHaveLength(2);
    expect(readFileSync(join(dir, 'r.md'), 'utf8')).toContain('# Kill Chain simulator report');
  }, 60_000);

  it('exits 1 when a win-rate gate fails and 2 on bad arguments', () => {
    expect(
      run(
        '--games',
        '3',
        '--bot',
        'passive',
        '--gate-bot',
        'passive',
        '--min-win-rate',
        '0.5',
        '--workers',
        '1',
        '--quiet',
      ).status,
    ).toBe(1);
    expect(run('--bot', 'nonsense').status).toBe(2);
    expect(run('--games', '0').status).toBe(2);
    expect(run('--mode', 'survival').status).toBe(2);
  }, 60_000);
});
