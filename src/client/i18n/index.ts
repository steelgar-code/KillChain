/**
 * The language of the game: {@link txt} holds every player-facing text in the
 * chosen language. Read it when a text is drawn (`txt.dock.endTurn`), never at
 * module load, so a language switch needs only a new render.
 *
 * @module
 */
import { en, type Texts } from './en.ts';

export type { Texts } from './en.ts';
export type {
  Briefing,
  BriefingEntry,
  EventTexts,
  HelpItem,
  HelpSection,
  LoggedEvent,
  QuestionText,
  RuleTopic,
  SilentEvent,
  TextContext,
} from './types.ts';
export { capitalize, pct, sizeText } from './format.ts';

/** Every text in the current language (a live binding). */
// eslint-disable-next-line prefer-const -- replaced by the language switch
export let txt: Texts = en;
