/**
 * Rough numbers behind the wave tables (DESIGN.md 6.29): the supply a wave
 * brings against the supply its enemy units cost to destroy. Plain
 * arithmetic, no games are played.
 *
 * Assumptions, on a Standard map:
 * - the last enemy unit needs about {@link MARCH} turns to the warehouse;
 * - a strike hits 65% of the time (75%, less for cover), or 40% when jammed;
 *   every EW truck jams 4 HP worth of enemy units (an armor unit and one more);
 * - all fighting units are destroyed by FPV strikes. What outposts destroy for
 *   free is taken to pay for lost units, UAVs and trucks;
 * - half of the supply pool is left from before; drones already in stock (up
 *   to 4 per spot) are not counted, so they are the player's reserve.
 *
 * @module
 */
import { waveDef, type EnemyKind, type Rules } from '../core/index.ts';

/** Turns the last enemy unit is on its way. */
export const MARCH = 14;
const HIT = 0.65;
const HIT_JAMMED = 0.4;
const JAMMED_HP = 4;

/** The balance of one wave. */
export interface WaveBudget {
  readonly wave: number;
  /** Enemy units. */
  readonly units: number;
  /** Hits needed to destroy the fighting ones. */
  readonly hp: number;
  /** Turns until the last one would arrive. */
  readonly turns: number;
  /** Supply the player can spend in that time. */
  readonly supply: number;
  /** Supply the strikes cost. */
  readonly cost: number;
  /** `cost / supply`: above 1 the player lives on reserves. */
  readonly share: number;
}

/** The balance of wave `wave`, or `null` if there is no such wave. */
export function waveBudget(rules: Rules, wave: number): WaveBudget | null {
  const def = waveDef(rules, wave);
  if (!def) return null;
  const { economy, enemies, logistics, spawning } = rules;
  const counts = Object.entries(def.composition) as [EnemyKind, number][];
  const units = counts.reduce((n, [, k]) => n + k, 0);
  const hp = counts.reduce((n, [k, m]) => n + (enemies[k].support ? 0 : m * enemies[k].maxHp), 0);
  const perTurn = def.spawnsPerTurn ?? spawning.maxSpawnsPerTurn;
  const first = def.firstTurnSpawns ?? perTurn;
  const turns = 1 + Math.ceil(Math.max(0, units - first) / perTurn) + MARCH;
  const pool = economy.restock ? economy.supplyCap : economy.supplyCap / 2;
  const supply = pool + economy.incomePerTurn * (turns - 1);
  const jammed = Math.min(hp, JAMMED_HP * (def.composition.ew ?? 0));
  const strikes = jammed / HIT_JAMMED + (hp - jammed) / HIT;
  const cost = (strikes * logistics.crateCost) / logistics.dronesPerCrate;
  return { wave, units, hp, turns, supply, cost, share: cost / supply };
}
