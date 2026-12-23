/**
 * Choosing the language of the game and remembering the choice. The choice is
 * kept apart from the saved game: a new game or a broken save does not change
 * it.
 *
 * @module
 */
import { LANGUAGES, setLanguage, type LanguageId } from './i18n/index.ts';
import type { KeyValueStore } from './save.ts';

/** Storage key of the chosen language. */
export const LANGUAGE_KEY = 'killchain.language';

function isLanguage(id: string | null | undefined): id is LanguageId {
  return typeof id === 'string' && Object.hasOwn(LANGUAGES, id);
}

/**
 * The language to start in: the one chosen before, else the first language of
 * the browser that the game has (`uk-UA` counts as `uk`), else English.
 */
export function pickLanguage(saved: string | null, preferred: readonly string[]): LanguageId {
  if (isLanguage(saved)) return saved;
  return preferred.map((tag) => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en';
}

/** Sets the language of the first render from the stored choice or the browser. */
export function startLanguage(store: KeyValueStore | null, preferred: readonly string[]): void {
  setLanguage(pickLanguage(store?.getItem(LANGUAGE_KEY) ?? null, preferred));
}

/** Switches the language and remembers it; the caller draws everything again. */
export function switchLanguage(store: KeyValueStore | null, id: LanguageId): void {
  setLanguage(id);
  try {
    store?.setItem(LANGUAGE_KEY, id);
  } catch {
    // Storage is full or blocked: the choice holds until the page is closed.
  }
}
