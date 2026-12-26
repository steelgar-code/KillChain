/**
 * Per-game metrics: a {@link GameRecorder} folds the engine's events (and the
 * final state's stats) into one small, JSON-friendly {@link GameRecord}.
 *
 * The simulator reads the engine's **full** event list (not the player-visible
 * one) because it measures the game, it does not play it. Nothing here
 * re-implements a rule: every number is an event count or an engine stat.
 *
 * @module
 */
import type { EnemyKind, GameEvent, GameState } from '../core/index.ts';

/** Unit and truck kinds that can be lost. */
export type LossKind = 'fpv' | 'recon' | 'outpost' | 'truck';

/** How a simulated game ended. */
export type GameResult = 'victory' | 'defeat' | 'error';

/** Everything the report needs to know about one game. */
export interface GameRecord {
  readonly bot: string;
  /** Index of the game within the run (game seed = `<run seed>-<index>`). */
  readonly index: number;
  readonly seed: string;
  readonly result: GameResult;
  /** The wave the game ended in (the last wave on victory). */
  readonly wave: number;
  readonly totalWaves: number;
  /** Actions taken. */
  readonly actions: number;
  /** Turns of each wave played (index 0 = wave 1); the last may be unfinished. */
  readonly turnsPerWave: readonly number[];
  /** Warehouse hits taken per wave. */
  readonly warehouseHitsPerWave: readonly number[];
  readonly kills: number;
  /** FPV strikes (drones fired). */
  readonly strikes: number;
  readonly duds: number;
  readonly supplyWasted: number;
  readonly killsByFpv: number;
  readonly killsByOutpost: number;
  readonly killsByKind: Readonly<Record<EnemyKind, number>>;
  readonly losses: Readonly<Record<LossKind, number>>;
  readonly truckDeliveries: number;
  readonly truckAmbushes: number;
  readonly truckOverruns: number;
  readonly trucksBought: number;
  readonly uavLost: number;
  /** Where enemies died: `[wave, hex]` pairs. */
  readonly killSpots: readonly (readonly [number, number])[];
  readonly mapWidth: number;
  readonly mapHeight: number;
  /** Set when the game threw or hit a guard. */
  readonly error?: { readonly message: string; readonly actionIndex: number };
}

const ENEMY_ZERO: Readonly<Record<EnemyKind, number>> = {
  infantry: 0,
  raider: 0,
  armor: 0,
  aa: 0,
  ew: 0,
  scout: 0,
  sapper: 0,
};

/** Folds the events of one game into counters. */
export class GameRecorder {
  private wave = 1;
  private actions = 0;
  private readonly turns: number[] = [];
  private readonly hits: number[] = [];
  private byFpv = 0;
  private byOutpost = 0;
  private readonly byKind: Record<EnemyKind, number> = { ...ENEMY_ZERO };
  private readonly losses: Record<LossKind, number> = { fpv: 0, recon: 0, outpost: 0, truck: 0 };
  private deliveries = 0;
  private ambushes = 0;
  private overruns = 0;
  private bought = 0;
  private uavLost = 0;
  private readonly spots: [number, number][] = [];

  /** Counts one applied action and folds in its events. */
  record(events: readonly GameEvent[]): void {
    this.actions++;
    for (const e of events) this.event(e);
  }

  private event(e: GameEvent): void {
    switch (e.type) {
      case 'waveStarted':
        this.wave = e.wave;
        this.turns[e.wave - 1] = 1;
        break;
      case 'turnStarted':
        this.turns[e.wave - 1] = e.turn;
        break;
      case 'warehouseHit':
        this.hits[this.wave - 1] = (this.hits[this.wave - 1] ?? 0) + 1;
        break;
      case 'enemyKilled':
        if (e.by === 'fpv') this.byFpv++;
        else this.byOutpost++;
        this.byKind[e.enemyKind]++;
        this.spots.push([this.wave, e.hex]);
        break;
      case 'unitOverrun':
      case 'unitAmbushed':
      case 'unitMined':
        // Units lost on their hex or on the way (DESIGN.md 6.6).
        this.losses[e.unitKind]++;
        break;
      case 'outpostDestroyed':
        this.losses.outpost++;
        break;
      case 'truckOverrun':
        this.losses.truck++;
        this.overruns++;
        break;
      case 'truckAmbushed':
        this.losses.truck++;
        this.ambushes++;
        break;
      case 'truckDelivered':
        this.deliveries++;
        break;
      case 'truckBought':
        this.bought++;
        break;
      case 'uavDown':
      case 'uavCrashed':
        this.uavLost++;
        break;
      default:
        break;
    }
  }

  /** Builds the record once the game is over (or aborted). */
  finish(
    bot: string,
    index: number,
    state: GameState,
    totalWaves: number,
    error?: { message: string; actionIndex: number },
  ): GameRecord {
    const result: GameResult = error ? 'error' : state.outcome === 'victory' ? 'victory' : 'defeat';
    const waves = Math.max(this.turns.length, state.wave);
    const dense = (a: readonly (number | undefined)[]): number[] =>
      Array.from({ length: waves }, (_, i) => a[i] ?? 0);
    const base = {
      bot,
      index,
      seed: String(state.seed),
      result,
      wave: state.wave,
      totalWaves,
      actions: this.actions,
      turnsPerWave: dense(this.turns),
      warehouseHitsPerWave: dense(this.hits),
      kills: state.stats.kills,
      strikes: state.stats.strikes,
      duds: state.stats.duds,
      supplyWasted: state.stats.supplyWasted,
      killsByFpv: this.byFpv,
      killsByOutpost: this.byOutpost,
      killsByKind: { ...this.byKind },
      losses: { ...this.losses },
      truckDeliveries: this.deliveries,
      truckAmbushes: this.ambushes,
      truckOverruns: this.overruns,
      trucksBought: this.bought,
      uavLost: this.uavLost,
      killSpots: this.spots,
      mapWidth: state.map.width,
      mapHeight: state.map.height,
    };
    return error ? { ...base, error } : base;
  }
}
