/**
 * The simulation runner: plays `games` games per strategy, in parallel on
 * worker threads, and builds the {@link SimReport}.
 *
 * Deterministic: game `i` uses the seed `<seed>-<i>` for every strategy, jobs
 * are independent, and records are sorted before aggregation, so the report
 * does not depend on the number of workers or on scheduling (only
 * `timing` does).
 *
 * @module
 */
import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { modeRules, type GameMode } from '../core/index.ts';
import { BOT_IDS } from './bots/index.ts';
import { buildReport, type SimReport } from './report.ts';
import type { GameRecord } from './record.ts';
import { runJob, type Job } from './worker.ts';

/** Options of {@link runSimulation}. */
export interface RunOptions {
  /** Games per strategy. */
  readonly games: number;
  /** Strategy ids; defaults to all. */
  readonly bots?: readonly string[];
  /** Run seed (game seeds are `<seed>-<index>`). */
  readonly seed?: string;
  /** Worker threads; 0 or 1 runs in this thread. Default: CPU count. */
  readonly workers?: number;
  /** Games per job (default 25). */
  readonly batch?: number;
  /** Difficulty level (default normal). Survival has no end to win. */
  readonly mode?: GameMode;
}

/** Splits the work into jobs, strategy by strategy. */
export function planJobs(
  bots: readonly string[],
  games: number,
  seed: string,
  batch: number,
  mode: GameMode = 'normal',
): Job[] {
  const jobs: Job[] = [];
  for (const bot of bots) {
    for (let start = 0; start < games; start += batch) {
      jobs.push({ bot, seed, start, count: Math.min(batch, games - start), mode });
    }
  }
  return jobs;
}

async function runInWorkers(jobs: readonly Job[], workers: number): Promise<GameRecord[]> {
  const records: GameRecord[] = [];
  const queue = [...jobs];
  const url = new URL('./worker.ts', import.meta.url);
  await Promise.all(
    Array.from({ length: Math.min(workers, jobs.length) }, () => {
      const worker = new Worker(url);
      return new Promise<void>((resolve, reject) => {
        const next = (): void => {
          const job = queue.shift();
          if (job) worker.postMessage(job);
          else {
            void worker.terminate().then(() => {
              resolve();
            });
          }
        };
        worker.on('message', (batch: GameRecord[]) => {
          records.push(...batch);
          next();
        });
        worker.on('error', reject);
        next();
      });
    }),
  );
  return records;
}

/** Runs the simulation and returns the report. */
export async function runSimulation(options: RunOptions): Promise<SimReport> {
  const bots = options.bots ?? BOT_IDS;
  const seed = options.seed ?? '1';
  const mode = options.mode ?? 'normal';
  const workers = options.workers ?? Math.max(1, cpus().length);
  const jobs = planJobs(bots, options.games, seed, options.batch ?? 25, mode);
  const t0 = Date.now();
  const records = workers <= 1 ? jobs.flatMap((j) => runJob(j)) : await runInWorkers(jobs, workers);
  return buildReport(
    { games: options.games, seed, bots, totalWaves: modeRules(mode).waves.length },
    records,
    { elapsedMs: Date.now() - t0, workers: Math.max(1, workers) },
  );
}
