/**
 * The language of the game: {@link txt} holds every player-facing text in the
 * chosen language. Read it when a text is drawn (`txt.dock.endTurn`), never at
 * module load, so a language switch needs only a new render.
 *
 * @module
 */
import { en, type Texts } from './en.ts';
import { uk } from './uk.ts';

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

/** The languages of the game. */
export type LanguageId = 'en' | 'uk';

/** Every language, in the order the Menu lists them. */
export const LANGUAGES: Readonly<Record<LanguageId, Texts>> = { en, uk };

/** Every text in the current language (a live binding). */
export let txt: Texts = en;

/** Switches {@link txt}; the caller draws everything again. */
export function setLanguage(id: LanguageId): void {
  txt = LANGUAGES[id];
}
