/**
 * Effective rules of a game.
 *
 * All rules code reads numbers through {@link rulesFor} instead of importing
 * the data modules, so difficulty levels (DESIGN.md 6.29) change numbers
 * without touching any rules code. Upgrades held in the state would be
 * applied here, too.
 *
 * @module
 */
import { kindsIn, MODES, modeRules } from '../data/index.ts';
import type { EnemyKind, MovementClass, Rules, TerrainId, WaveDef } from '../data/index.ts';
import type { GameState } from './state.ts';

/** The rules in effect for a game. Never mutate the result. */
export function rulesFor(
  state: Pick<GameState, 'options'> & { readonly endless?: boolean },
): Rules {
  const { mode } = state.options;
  return modeRules(mode, state.endless ?? MODES[mode].endless);
}

/** Move cost of a terrain for a movement class; `Infinity` when impassable. */
export function moveCost(
  rules: Pick<Rules, 'terrain'>,
  movement: MovementClass,
  terrain: TerrainId,
): number {
  return rules.terrain[terrain].moveCost[movement] ?? Infinity;
}

/** Number of enemy units of a wave. */
export function waveSize(def: Pick<WaveDef, 'composition'>): number {
  return Object.values(def.composition).reduce((a, b) => a + b, 0);
}

type WaveRules = Pick<Rules, 'waves' | 'growth' | 'spawning'>;

/**
 * Wave `wave` (1-based): a planned one or, with endless waves, the last
 * planned one plus one growth step per wave after it (DESIGN.md 6.29).
 * `undefined`: there is no such wave.
 */
export function waveDef(rules: WaveRules, wave: number): WaveDef | undefined {
  const { waves, growth } = rules;
  const last = waves.at(-1);
  const extra = wave - waves.length;
  if (extra <= 0 || growth === null || last === undefined) return waves[wave - 1];
  const composition: Partial<Record<EnemyKind, number>> = { ...last.composition };
  for (let i = 0; i < extra; i++) {
    const step = growth.steps[i % growth.steps.length] ?? {};
    for (const [kind, n] of Object.entries(step) as [EnemyKind, number][]) {
      composition[kind] = (composition[kind] ?? 0) + n;
    }
  }
  const base = last.spawnsPerTurn ?? rules.spawning.maxSpawnsPerTurn;
  return {
    composition,
    note: 'Survival',
    spawnsPerTurn: Math.min(growth.maxSpawnsPerTurn, base + Math.floor(extra / growth.fasterEvery)),
    ...(waveSize({ composition }) >= growth.threeSectorsFrom ? { sectors: 3 } : {}),
  };
}

/** The first `count` waves. */
export function firstWaves(rules: WaveRules, count: number): WaveDef[] {
  const out: WaveDef[] = [];
  for (let wave = 1; wave <= count; wave++) {
    const def = waveDef(rules, wave);
    if (def) out.push(def);
  }
  return out;
}

/** Every enemy kind that can appear in a game with these rules. */
export function kindsInPlay(rules: WaveRules): ReadonlySet<EnemyKind> {
  const steps = (rules.growth?.steps ?? []).map((composition) => ({ composition }));
  return kindsIn([...rules.waves, ...steps]);
}

/** The game is won, and may go on with survival waves (Hard; DESIGN.md 6.29). */
export function canContinue(state: Pick<GameState, 'options' | 'outcome' | 'endless'>): boolean {
  return state.outcome === 'victory' && !state.endless && MODES[state.options.mode].thenSurvival;
}
