/**
 * Report maths: aggregates {@link GameRecord}s into per-strategy metrics and
 * renders them as JSON-friendly objects and Markdown.
 *
 * Everything here is pure (no I/O, no clock) and unit-tested on hand-made
 * records, so the numbers can be trusted independently of the engine.
 *
 * @module
 */
import type { EnemyKind } from '../core/index.ts';
import type { GameRecord, LossKind } from './record.ts';

/** A proportion with its 95% Wilson confidence interval. */
export interface Proportion {
  readonly value: number;
  readonly low: number;
  readonly high: number;
}

/** Wilson score interval (95%) for `successes` out of `n`. `n = 0` gives 0..1. */
export function wilson(successes: number, n: number): Proportion {
  if (n <= 0) return { value: 0, low: 0, high: 1 };
  const z = 1.959964;
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { value: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Mean of numbers; 0 for an empty list. */
export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Where kills happen in one wave. */
export interface WaveHeat {
  readonly wave: number;
  /** Kills per hex (index = hex). */
  readonly counts: readonly number[];
  readonly total: number;
  /** Mean (col, row) of the kills, or `null` without kills. */
  readonly centroid: { readonly col: number; readonly row: number } | null;
  /** Cosine similarity of the distribution with the previous wave's, or `null`. */
  readonly similarityToPrevious: number | null;
  /** Distance between this centroid and the previous wave's (hexes of rows/cols), or `null`. */
  readonly centroidShift: number | null;
}

/** All metrics of one strategy. */
export interface BotReport {
  readonly bot: string;
  readonly games: number;
  /** Games that threw or hit a guard (excluded from every other metric). */
  readonly errors: number;
  readonly victories: number;
  readonly winRate: Proportion;
  /** Games lost in each wave (index 0 = wave 1). */
  readonly lossesPerWave: readonly number[];
  /** Average turns of each wave, over the games that played it. */
  readonly avgTurnsPerWave: readonly number[];
  /** Average supply lost to the cap per game. */
  readonly avgSupplyWasted: number;
  /** Average drones fired (FPV strikes) per game. */
  readonly avgDronesFired: number;
  /** Duds as a share of all strikes. */
  readonly dudShare: number;
  /** Share of kills by source. */
  readonly killShare: { readonly fpv: number; readonly outpost: number };
  readonly avgKills: number;
  readonly killsByKind: Readonly<Record<EnemyKind, number>>;
  /** Average units and trucks lost per game, by type. */
  readonly avgLosses: Readonly<Record<LossKind, number>>;
  readonly trucks: {
    readonly avgDeliveries: number;
    readonly avgAmbushes: number;
    readonly avgOverruns: number;
    readonly avgBought: number;
  };
  /** Average warehouse hits taken in each wave. */
  readonly avgWarehouseHitsPerWave: readonly number[];
  readonly avgUavLost: number;
  readonly mapWidth: number;
  readonly mapHeight: number;
  /** Kill heat map per wave. */
  readonly heat: readonly WaveHeat[];
}

const KINDS: readonly EnemyKind[] = ['infantry', 'raider', 'armor', 'aa', 'ew'];
const LOSS_KINDS: readonly LossKind[] = ['fpv', 'recon', 'outpost', 'truck'];

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** Kill counts per wave and hex, with centroids and wave-to-wave movement. */
export function killHeat(
  records: readonly GameRecord[],
  width: number,
  height: number,
  waves: number,
): WaveHeat[] {
  const size = width * height;
  const counts = Array.from({ length: waves }, () => new Array<number>(size).fill(0));
  for (const r of records) {
    for (const [wave, hex] of r.killSpots) {
      const row = counts[wave - 1];
      if (row && hex >= 0 && hex < size) row[hex] = (row[hex] ?? 0) + 1;
    }
  }
  const out: WaveHeat[] = [];
  let prev: WaveHeat | undefined;
  counts.forEach((c, i) => {
    const total = c.reduce((a, b) => a + b, 0);
    let centroid: WaveHeat['centroid'] = null;
    if (total > 0) {
      let col = 0;
      let row = 0;
      c.forEach((n, h) => {
        col += n * (h % width);
        row += n * Math.floor(h / width);
      });
      centroid = { col: col / total, row: row / total };
    }
    const sim = prev && prev.total > 0 && total > 0 ? cosine(prev.counts, c) : null;
    const shift =
      prev?.centroid && centroid
        ? Math.hypot(centroid.col - prev.centroid.col, centroid.row - prev.centroid.row)
        : null;
    const wh: WaveHeat = {
      wave: i + 1,
      counts: c,
      total,
      centroid,
      similarityToPrevious: sim,
      centroidShift: shift,
    };
    out.push(wh);
    prev = wh;
  });
  return out;
}

/** Aggregates the records of one strategy. Errored games count only in `games` and `errors`. */
export function aggregateBot(bot: string, all: readonly GameRecord[], totalWaves = 5): BotReport {
  const ok = all.filter((r) => r.result !== 'error');
  const n = ok.length;
  const victories = ok.filter((r) => r.result === 'victory').length;
  const lossesPerWave = new Array<number>(totalWaves).fill(0);
  for (const r of ok) {
    if (r.result === 'defeat') {
      const i = Math.min(totalWaves, r.wave) - 1;
      lossesPerWave[i] = (lossesPerWave[i] ?? 0) + 1;
    }
  }
  const avgTurnsPerWave = Array.from({ length: totalWaves }, (_, i) =>
    mean(ok.map((r) => r.turnsPerWave[i]).filter((t): t is number => t !== undefined && t > 0)),
  );
  const avgHits = Array.from({ length: totalWaves }, (_, i) =>
    mean(ok.filter((r) => r.turnsPerWave.length > i).map((r) => r.warehouseHitsPerWave[i] ?? 0)),
  );
  const sum = (f: (r: GameRecord) => number): number => ok.reduce((a, r) => a + f(r), 0);
  const strikes = sum((r) => r.strikes);
  const fpv = sum((r) => r.killsByFpv);
  const out = sum((r) => r.killsByOutpost);
  const avg = (f: (r: GameRecord) => number): number => (n === 0 ? 0 : sum(f) / n);
  const killsByKind = Object.fromEntries(
    KINDS.map((k) => [k, sum((r) => r.killsByKind[k])]),
  ) as Record<EnemyKind, number>;
  const avgLosses = Object.fromEntries(
    LOSS_KINDS.map((k) => [k, avg((r) => r.losses[k])]),
  ) as Record<LossKind, number>;
  const first = ok[0] ?? all[0];
  const width = first?.mapWidth ?? 0;
  const height = first?.mapHeight ?? 0;
  return {
    bot,
    games: all.length,
    errors: all.length - n,
    victories,
    winRate: wilson(victories, n),
    lossesPerWave,
    avgTurnsPerWave,
    avgSupplyWasted: avg((r) => r.supplyWasted),
    avgDronesFired: avg((r) => r.strikes),
    dudShare: strikes === 0 ? 0 : sum((r) => r.duds) / strikes,
    killShare: {
      fpv: fpv + out === 0 ? 0 : fpv / (fpv + out),
      outpost: fpv + out === 0 ? 0 : out / (fpv + out),
    },
    avgKills: avg((r) => r.kills),
    killsByKind,
    avgLosses,
    trucks: {
      avgDeliveries: avg((r) => r.truckDeliveries),
      avgAmbushes: avg((r) => r.truckAmbushes),
      avgOverruns: avg((r) => r.truckOverruns),
      avgBought: avg((r) => r.trucksBought),
    },
    avgWarehouseHitsPerWave: avgHits,
    avgUavLost: avg((r) => r.uavLost),
    mapWidth: width,
    mapHeight: height,
    heat: width > 0 ? killHeat(ok, width, height, totalWaves) : [],
  };
}

/** A recorded failure. */
export interface SimError {
  readonly bot: string;
  readonly seed: string;
  readonly actionIndex: number;
  readonly message: string;
}

/** The whole report: JSON-serialisable and deterministic (timing is separate). */
export interface SimReport {
  readonly meta: {
    readonly games: number;
    readonly seed: string;
    readonly bots: readonly string[];
    readonly totalWaves: number;
  };
  readonly bots: readonly BotReport[];
  readonly errors: readonly SimError[];
  /** Wall-clock data; excluded from determinism guarantees. */
  readonly timing: { readonly elapsedMs: number; readonly workers: number };
}

/** Builds the report from all records. Record order does not matter. */
export function buildReport(
  meta: SimReport['meta'],
  records: readonly GameRecord[],
  timing: SimReport['timing'],
): SimReport {
  const sorted = [...records].sort(
    (a, b) => meta.bots.indexOf(a.bot) - meta.bots.indexOf(b.bot) || a.index - b.index,
  );
  const bots = meta.bots.map((id) =>
    aggregateBot(
      id,
      sorted.filter((r) => r.bot === id),
      meta.totalWaves,
    ),
  );
  const errors: SimError[] = sorted.flatMap((r) =>
    r.error
      ? [{ bot: r.bot, seed: r.seed, actionIndex: r.error.actionIndex, message: r.error.message }]
      : [],
  );
  return { meta, bots, errors, timing };
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const num = (x: number, d = 1): string => x.toFixed(d);

/** Renders kill counts as an ASCII hex grid (odd rows shifted), digits 1-9 scaled to the maximum. */
export function renderHeatMap(counts: readonly number[], width: number, height: number): string {
  const max = Math.max(0, ...counts);
  const lines: string[] = [];
  for (let r = 0; r < height; r++) {
    let line = r % 2 === 1 ? '  ' : '';
    for (let c = 0; c < width; c++) {
      const n = counts[r * width + c] ?? 0;
      const ch = n === 0 || max === 0 ? '.' : String(Math.max(1, Math.round((n / max) * 9)));
      line += `${ch}   `;
    }
    lines.push(line.trimEnd());
  }
  return lines.join('\n');
}

/** Renders the report as Markdown. */
export function toMarkdown(report: SimReport): string {
  const L: string[] = [];
  L.push('# Kill Chain simulator report', '');
  L.push(
    `${report.meta.games} games per strategy, seed \`${report.meta.seed}\`, ` +
      `strategies: ${report.meta.bots.join(', ')}.`,
    '',
  );
  if (report.errors.length > 0) {
    L.push(`## Errors (${report.errors.length})`, '');
    for (const e of report.errors.slice(0, 20)) {
      L.push(`- \`${e.bot}\` seed \`${e.seed}\` action ${e.actionIndex}: ${e.message}`);
    }
    L.push('');
  }
  const waves = report.meta.totalWaves;
  L.push('## Summary', '');
  L.push(
    '| Strategy | Games | Win rate | 95% CI | Errors | Kills | Drones fired | Dud share | Supply wasted |',
  );
  L.push('| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const b of report.bots) {
    L.push(
      `| ${b.bot} | ${b.games} | ${pct(b.winRate.value)} | ${pct(b.winRate.low)} to ${pct(b.winRate.high)} | ${b.errors} | ` +
        `${num(b.avgKills)} | ${num(b.avgDronesFired)} | ${pct(b.dudShare)} | ${num(b.avgSupplyWasted)} |`,
    );
  }
  L.push('', '## Wave reached', '', 'Games lost in each wave (the rest were won).', '');
  L.push(
    `| Strategy | ${Array.from({ length: waves }, (_, i) => `W${i + 1}`).join(' | ')} | Won |`,
  );
  L.push(`| --- | ${Array.from({ length: waves }, () => '---:').join(' | ')} | ---: |`);
  for (const b of report.bots) {
    L.push(`| ${b.bot} | ${b.lossesPerWave.join(' | ')} | ${b.victories} |`);
  }
  L.push('', '## Turns per wave and warehouse hits', '');
  L.push(
    'Average turns per wave (target 10 to 16) and, in brackets, average warehouse hits taken in it.',
    '',
  );
  L.push(`| Strategy | ${Array.from({ length: waves }, (_, i) => `W${i + 1}`).join(' | ')} |`);
  L.push(`| --- | ${Array.from({ length: waves }, () => '---:').join(' | ')} |`);
  for (const b of report.bots) {
    const cells = b.avgTurnsPerWave.map(
      (t, i) => `${num(t)} (${num(b.avgWarehouseHitsPerWave[i] ?? 0, 2)})`,
    );
    L.push(`| ${b.bot} | ${cells.join(' | ')} |`);
  }
  L.push('', '## Kills and losses', '');
  L.push(
    '| Strategy | FPV kills | Outpost kills | Lost FPV | Lost recon | Lost outpost | Lost truck | UAVs shot down |',
  );
  L.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const b of report.bots) {
    L.push(
      `| ${b.bot} | ${pct(b.killShare.fpv)} | ${pct(b.killShare.outpost)} | ${num(b.avgLosses.fpv, 2)} | ` +
        `${num(b.avgLosses.recon, 2)} | ${num(b.avgLosses.outpost, 2)} | ${num(b.avgLosses.truck, 2)} | ${num(b.avgUavLost, 2)} |`,
    );
  }
  L.push('', '## Trucks', '', 'Average per game.', '');
  L.push('| Strategy | Deliveries | Ambushes | Overruns | Bought |');
  L.push('| --- | ---: | ---: | ---: | ---: |');
  for (const b of report.bots) {
    L.push(
      `| ${b.bot} | ${num(b.trucks.avgDeliveries)} | ${num(b.trucks.avgAmbushes, 2)} | ${num(b.trucks.avgOverruns, 2)} | ${num(b.trucks.avgBought, 2)} |`,
    );
  }
  L.push('', '## Where enemies die', '');
  L.push(
    'Kills per hex over all games (digits 1-9 scale to the busiest hex of that wave; maps differ per seed, the warehouse is on the bottom row). ' +
      'Centroid shift is how far the average kill position moved since the previous wave.',
    '',
  );
  for (const b of report.bots) {
    if (b.heat.length === 0 || b.errors === b.games) continue;
    if (b.bot === 'passive' || b.bot === 'random') continue;
    L.push(`### ${b.bot}`, '');
    L.push('| Wave | Kills | Centroid (col, row) | Shift | Similarity |');
    L.push('| ---: | ---: | --- | ---: | ---: |');
    for (const h of b.heat) {
      L.push(
        `| ${h.wave} | ${h.total} | ${h.centroid ? `${num(h.centroid.col)}, ${num(h.centroid.row)}` : '-'} | ` +
          `${h.centroidShift === null ? '-' : num(h.centroidShift)} | ${h.similarityToPrevious === null ? '-' : num(h.similarityToPrevious, 2)} |`,
      );
    }
    const total =
      b.heat[0]?.counts.map((_, i) => b.heat.reduce((a, h) => a + (h.counts[i] ?? 0), 0)) ?? [];
    L.push('', 'All waves:', '', '```', renderHeatMap(total, b.mapWidth, b.mapHeight), '```', '');
  }
  L.push(
    `Run time: ${(report.timing.elapsedMs / 1000).toFixed(1)} s on ${report.timing.workers} worker(s).`,
    '',
  );
  return L.join('\n');
}

/** Checks win-rate gates; returns human-readable failures (empty = pass). */
export function checkGates(
  report: SimReport,
  gates: { readonly bot: string; readonly min?: number; readonly max?: number },
): string[] {
  const b = report.bots.find((x) => x.bot === gates.bot);
  if (!b) return [`gate bot "${gates.bot}" was not simulated`];
  const out: string[] = [];
  const w = b.winRate.value;
  if (gates.min !== undefined && w < gates.min) {
    out.push(`${b.bot} win rate ${pct(w)} is below the minimum ${pct(gates.min)}`);
  }
  if (gates.max !== undefined && w > gates.max) {
    out.push(`${b.bot} win rate ${pct(w)} is above the maximum ${pct(gates.max)}`);
  }
  return out;
}
