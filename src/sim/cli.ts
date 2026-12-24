/**
 * Command line of the simulator (`npm run sim -- --help`).
 *
 * Exit code 0: ran, no errors, gates passed. 1: a game threw or hit a guard,
 * or a win-rate gate failed. 2: bad arguments.
 *
 * @module
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { GAME_MODES } from '../core/index.ts';
import { BOT_IDS } from './bots/index.ts';
import { checkGates, toMarkdown } from './report.ts';
import { runSimulation } from './run.ts';

const HELP = `Kill Chain simulator

Usage: npm run sim -- [options]

  --games <n>          games per strategy (default 100)
  --bot <ids|all>      comma-separated strategy ids or "all" (default all)
                       ids: ${BOT_IDS.join(', ')}
  --seed <text>        run seed; game i uses "<seed>-<i>" (default 1)
  --mode <id>          easy, normal or hard (default normal)
  --workers <n>        worker threads (default: CPU count; 1 = in-process)
  --out <file>         write the JSON report
  --md <file>          write the Markdown report
  --gate-bot <id>      strategy the win-rate gates apply to (default balanced)
  --min-win-rate <x>   fail if the gate bot wins less than x (0..1, default off)
  --max-win-rate <x>   fail if the gate bot wins more than x (default off)
  --quiet              no progress summary on stdout
  --help
`;

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      games: { type: 'string', default: '100' },
      bot: { type: 'string', default: 'all' },
      seed: { type: 'string', default: '1' },
      mode: { type: 'string', default: 'normal' },
      workers: { type: 'string' },
      out: { type: 'string' },
      md: { type: 'string' },
      'gate-bot': { type: 'string', default: 'balanced' },
      'min-win-rate': { type: 'string' },
      'max-win-rate': { type: 'string' },
      quiet: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const games = Number(values.games);
  if (!Number.isInteger(games) || games < 1) {
    console.error('--games must be a positive integer');
    return 2;
  }
  const bots = values.bot === 'all' ? [...BOT_IDS] : values.bot.split(',').map((s) => s.trim());
  const unknown = bots.filter((b) => !BOT_IDS.includes(b));
  if (unknown.length > 0) {
    console.error(`unknown strategy: ${unknown.join(', ')} (known: ${BOT_IDS.join(', ')})`);
    return 2;
  }
  const mode = GAME_MODES.find((m) => m === values.mode && m !== 'survival');
  if (!mode) {
    console.error(`unknown mode: ${values.mode} (known: easy, normal, hard)`);
    return 2;
  }
  const workers = values.workers === undefined ? undefined : Number(values.workers);
  const min = values['min-win-rate'] === undefined ? undefined : Number(values['min-win-rate']);
  const max = values['max-win-rate'] === undefined ? undefined : Number(values['max-win-rate']);

  const report = await runSimulation({
    games,
    bots,
    seed: values.seed,
    mode,
    ...(workers === undefined ? {} : { workers }),
  });
  if (values.out) write(values.out, `${JSON.stringify(report, null, 2)}\n`);
  if (values.md) write(values.md, toMarkdown(report));

  if (!values.quiet) {
    for (const b of report.bots) {
      console.log(
        `${b.bot.padEnd(14)} win ${(b.winRate.value * 100).toFixed(1).padStart(5)}% ` +
          `[${(b.winRate.low * 100).toFixed(1)}, ${(b.winRate.high * 100).toFixed(1)}]  lost in wave: ${b.lossesPerWave.join('/')}  errors ${b.errors}`,
      );
    }
    console.log(
      `${(report.timing.elapsedMs / 1000).toFixed(1)} s on ${report.timing.workers} worker(s)`,
    );
  }
  let failed = false;
  for (const e of report.errors.slice(0, 20)) {
    console.error(`ERROR ${e.bot} seed ${e.seed} action ${e.actionIndex}: ${e.message}`);
    failed = true;
  }
  if (report.errors.length > 0) failed = true;
  if (min !== undefined || max !== undefined) {
    const gate = {
      bot: values['gate-bot'],
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
    for (const f of checkGates(report, gate)) {
      console.error(`GATE ${f}`);
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
