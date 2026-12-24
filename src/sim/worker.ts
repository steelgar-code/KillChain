/**
 * Worker thread entry: plays batches of games for the runner.
 *
 * Receives `{ bot, seed, start, count }` jobs and answers with the records.
 * Runs directly in Node (type stripping).
 *
 * @module
 */
import { parentPort } from 'node:worker_threads';
import type { GameMode } from '../core/index.ts';
import { BOTS } from './bots/index.ts';
import { playGame } from './play.ts';
import type { GameRecord } from './record.ts';

/** One batch of games. */
export interface Job {
  readonly bot: string;
  readonly seed: string;
  readonly start: number;
  readonly count: number;
  /** Difficulty level (default normal). */
  readonly mode?: GameMode;
}

/** Plays a batch; shared by workers and the in-process runner. */
export function runJob(job: Job): GameRecord[] {
  const factory = BOTS[job.bot];
  if (!factory) throw new Error(`unknown bot "${job.bot}"`);
  const out: GameRecord[] = [];
  for (let i = job.start; i < job.start + job.count; i++) {
    out.push(playGame(job.bot, factory, `${job.seed}-${i}`, i, undefined, job.mode));
  }
  return out;
}

if (parentPort) {
  const port = parentPort;
  port.on('message', (job: Job) => {
    port.postMessage(runJob(job));
  });
}
