/**
 * Autosave to `localStorage` (original spec, "Saves").
 *
 * One slot holds an envelope `{ format, game, log, prefs }`: `game` is the
 * engine's own `serialize(state)` string, so `deserialize` migrates and
 * validates it; the field log and client preferences ride along so a reload
 * looks the same. Anything unreadable (corrupt JSON, an unknown envelope
 * format, a `SaveError` from the engine) is reported as an error and the
 * caller starts a new game. Storage failures (private mode, quota) never
 * throw: the game simply is not saved.
 *
 * This module and the controller are the only client modules that handle a
 * `GameState`; they treat it as an opaque value.
 *
 * @module
 */
import { deserialize, serialize, type GameState } from '../core/index.ts';
import type { Tone } from './text.ts';

/** The subset of the Web Storage API the save slot needs (tests pass a fake). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A field-log entry as saved. */
export interface SavedLogEntry {
  readonly text: string;
  readonly tone: Tone;
}

/** Client preferences saved with the game. */
export interface SavedPrefs {
  /** The "Enemy memory" overlay is on. */
  readonly showMemory: boolean;
}

/** Everything restored on load. */
export interface SaveData {
  readonly state: GameState;
  readonly log: readonly SavedLogEntry[];
  readonly prefs: SavedPrefs;
}

/** Result of {@link SaveSlot.load}. */
export type LoadResult =
  | { readonly kind: 'empty' }
  | { readonly kind: 'ok'; readonly data: SaveData }
  | { readonly kind: 'error'; readonly message: string };

/** Storage key of the autosave. */
export const SAVE_KEY = 'killchain.save';

/** Version of the envelope (the game inside has its own `version`). */
export const SAVE_FORMAT = 1;

const TONES: readonly string[] = ['good', 'bad', 'neutral', 'turn'];

function isLogEntry(v: unknown): v is SavedLogEntry {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r['text'] === 'string' && TONES.includes(r['tone'] as string);
}

/** The browser's `localStorage`, or `null` where it is unavailable or blocked. */
export function browserStore(): KeyValueStore | null {
  try {
    const store = globalThis.localStorage;
    const probe = '__killchain_probe__';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}

/** One autosave slot. */
export class SaveSlot {
  readonly #store: KeyValueStore | null;
  readonly #key: string;

  /** @param store Where to save; `null` disables saving. */
  constructor(store: KeyValueStore | null, key: string = SAVE_KEY) {
    this.#store = store;
    this.#key = key;
  }

  /** Reads the slot. Never throws. */
  load(): LoadResult {
    let text: string | null;
    try {
      text = this.#store?.getItem(this.#key) ?? null;
    } catch {
      return { kind: 'empty' };
    }
    if (text === null) {
      return { kind: 'empty' };
    }
    try {
      const raw: unknown = JSON.parse(text);
      if (typeof raw !== 'object' || raw === null) {
        return { kind: 'error', message: 'Save is not an object' };
      }
      const env = raw as Record<string, unknown>;
      if (env['format'] !== SAVE_FORMAT || typeof env['game'] !== 'string') {
        return { kind: 'error', message: 'Save has an unknown format' };
      }
      const state = deserialize(env['game']);
      const log = Array.isArray(env['log']) ? env['log'].filter(isLogEntry) : [];
      const prefsRaw = env['prefs'];
      const showMemory =
        typeof prefsRaw === 'object' &&
        prefsRaw !== null &&
        (prefsRaw as Record<string, unknown>)['showMemory'] === true;
      return { kind: 'ok', data: { state, log, prefs: { showMemory } } };
    } catch (err) {
      return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Writes the slot.
   *
   * @returns false if the storage refused the write (or saving is disabled).
   */
  save(state: GameState, log: readonly SavedLogEntry[], prefs: SavedPrefs): boolean {
    if (!this.#store) {
      return false;
    }
    const envelope = {
      format: SAVE_FORMAT,
      game: serialize(state),
      log: log.map((l) => ({ text: l.text, tone: l.tone })),
      prefs,
    };
    try {
      this.#store.setItem(this.#key, JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  /** Deletes the slot. Never throws. */
  clear(): void {
    try {
      this.#store?.removeItem(this.#key);
    } catch {
      // Storage unavailable: nothing to clear.
    }
  }
}

/** An in-memory {@link KeyValueStore} (tests and storage-less browsers). */
export class MemoryStore implements KeyValueStore {
  readonly #items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.#items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.#items.set(key, value);
  }

  removeItem(key: string): void {
    this.#items.delete(key);
  }
}
