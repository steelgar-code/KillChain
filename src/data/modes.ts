/**
 * Difficulty levels and the survival mode (DESIGN.md 6.29). A mode changes
 * only what is listed here; everything else is the same in every mode.
 *
 * The supply a wave brings and what its enemy units cost to destroy are
 * compared in `src/sim/budget.ts`; the table is in DESIGN.md 6.29.
 *
 * @module
 */
import type { EconomyRules, GameMode, WaveDef } from './types.ts';
import { HARD_WAVES, SURVIVAL_WAVES, WAVES } from './waves.ts';

/** What a mode changes. */
export interface ModeDef {
  readonly economy: Partial<EconomyRules>;
  /** The planned waves. */
  readonly waves: readonly WaveDef[];
  /** From this wave on every armor unit comes with an AA team or EW truck; `null`: never. */
  readonly escortsFromWave: number | null;
  /** After the planned waves the game goes on with growing ones. */
  readonly endless: boolean;
  /** Its victory can be followed by survival waves. */
  readonly thenSurvival: boolean;
}

/** The modes in menu order. */
export const GAME_MODES: readonly GameMode[] = ['easy', 'normal', 'hard', 'survival'];

/** Every mode. Normal is the base rule set. */
export const MODES: Readonly<Record<GameMode, ModeDef>> = {
  easy: {
    economy: { startSupply: 40, supplyCap: 40, incomePerTurn: 7, warehouseHits: 4 },
    waves: WAVES,
    escortsFromWave: null,
    endless: false,
    thenSurvival: false,
  },
  normal: {
    economy: {},
    waves: WAVES,
    escortsFromWave: null,
    endless: false,
    thenSurvival: false,
  },
  hard: {
    economy: { startSupply: 25, supplyCap: 25, incomePerTurn: 4, warehouseHits: 2 },
    waves: HARD_WAVES,
    escortsFromWave: 5,
    endless: false,
    thenSurvival: true,
  },
  survival: {
    economy: { restock: true },
    waves: SURVIVAL_WAVES,
    escortsFromWave: 1,
    endless: true,
    thenSurvival: false,
  },
};
