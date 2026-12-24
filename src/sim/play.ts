/**
 * Plays one simulated game: a bot against the engine, with guards against
 * runaway games and recorded errors.
 *
 * The bot gets only `view`, `legalActions` and the visible events
 * ({@link BotInput}); the state stays here.
 *
 * @module
 */
import {
  apply,
  legalActions,
  newGame,
  rulesFor,
  view,
  visibleEvents,
  type Action,
  type GameEvent,
  type GameMode,
} from '../core/index.ts';
import type { BotFactory } from './bots/index.ts';
import { GameRecorder, type GameRecord } from './record.ts';

/** Limits that turn an endless game into a recorded error. */
export interface Guards {
  /** Most actions in a whole game. */
  readonly maxActions: number;
  /** Most wave turns in one wave. */
  readonly maxTurnsPerWave: number;
  /** Most actions during one wave turn (stuck bots). */
  readonly maxActionsPerTurn: number;
}

/** Defaults: generous, a normal game uses a few hundred actions. */
export const DEFAULT_GUARDS: Guards = {
  maxActions: 6000,
  maxTurnsPerWave: 80,
  maxActionsPerTurn: 150,
};

/** Plays a whole game and returns its record; never throws. */
export function playGame(
  bot: string,
  factory: BotFactory,
  gameSeed: string,
  index: number,
  guards: Guards = DEFAULT_GUARDS,
  mode: GameMode = 'normal',
): GameRecord {
  let state = newGame(gameSeed, { mode });
  const player = factory(gameSeed);
  const recorder = new GameRecorder();
  const totalWaves = rulesFor(state).waves.length;
  let events: readonly GameEvent[] = [];
  let actionsThisTurn = 0;
  let lastTurnKey = '';
  let error: { message: string; actionIndex: number } | undefined;
  let actionIndex = 0;
  try {
    while (state.phase !== 'over') {
      if (actionIndex >= guards.maxActions) {
        throw new Error(`guard: more than ${guards.maxActions} actions in one game`);
      }
      if (state.turn > guards.maxTurnsPerWave) {
        throw new Error(
          `guard: wave ${state.wave} lasted more than ${guards.maxTurnsPerWave} turns`,
        );
      }
      const key = `${state.wave}/${state.turn}/${state.phase}`;
      actionsThisTurn = key === lastTurnKey ? actionsThisTurn + 1 : 0;
      lastTurnKey = key;
      if (actionsThisTurn > guards.maxActionsPerTurn) {
        throw new Error(`guard: more than ${guards.maxActionsPerTurn} actions in one turn`);
      }
      const legal = legalActions(state);
      const action: Action = player.decide({ view: view(state), legal, events });
      const r = apply(state, action);
      if (!r.ok) {
        throw new Error(`illegal action ${JSON.stringify(action)}: ${r.reason}`);
      }
      state = r.state;
      recorder.record(r.events);
      events = visibleEvents(r.events, state);
      actionIndex++;
    }
  } catch (e) {
    error = { message: e instanceof Error ? e.message : String(e), actionIndex };
  }
  return recorder.finish(bot, index, state, totalWaves, error);
}
