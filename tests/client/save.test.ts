/**
 * Autosave slot (src/client/save.ts) and seeds for new games
 * (src/client/seed.ts).
 */
import { describe, expect, it, vi } from 'vitest';
import { apply, newGame, serialize, type GameState } from '../../src/core/index.ts';
import {
  MemoryStore,
  SAVE_FORMAT,
  SAVE_KEY,
  SaveSlot,
  browserStore,
  type KeyValueStore,
} from '../../src/client/save.ts';
import { SEED_ALPHABET, randomSeed, seedFromSearch } from '../../src/client/seed.ts';

function playedState(): GameState {
  const r = apply(newGame('save-slot'), { type: 'startWave' });
  if (!r.ok) throw new Error(r.reason);
  return r.state;
}

/** A store whose every call throws (blocked storage, quota exceeded). */
const BROKEN_STORE: KeyValueStore = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

describe('SaveSlot', () => {
  it('round-trips the game, the log and the preferences', () => {
    const store = new MemoryStore();
    const slot = new SaveSlot(store);
    const state = playedState();
    expect(slot.load()).toEqual({ kind: 'empty' });
    expect(
      slot.save(
        state,
        [
          { text: 'Turn 1', tone: 'turn' },
          { text: 'FPV 1 hit the Infantry (75%).', tone: 'good', wave: 1, turn: 3, side: 'you' },
        ],
        { showMemory: true, feedHidden: true },
        [[4, 'fpv', 1]],
      ),
    ).toBe(true);

    const loaded = slot.load();
    if (loaded.kind !== 'ok') throw new Error(`not loaded: ${loaded.kind}`);
    expect(serialize(loaded.data.state)).toBe(serialize(state));
    expect(loaded.data.log).toEqual([
      { text: 'Turn 1', tone: 'turn' },
      { text: 'FPV 1 hit the Infantry (75%).', tone: 'good', wave: 1, turn: 3, side: 'you' },
    ]);
    expect(loaded.data.prefs).toEqual({
      showMemory: true,
      feedHidden: true,
      logShowAll: false,
      pauseOnAlerts: true,
      animation: 'normal',
      mapLook: 'landscape',
    });
    expect(loaded.data.labels).toEqual([[4, 'fpv', 1]]);
  });

  it('loads older envelopes without log groups or unit numbers', () => {
    const store = new MemoryStore();
    store.setItem(
      SAVE_KEY,
      JSON.stringify({
        format: SAVE_FORMAT,
        game: serialize(playedState()),
        log: [{ text: 'ok', tone: 'good', side: 'sideways', turn: 'x' }],
        prefs: { showMemory: true },
      }),
    );
    const loaded = new SaveSlot(store).load();
    if (loaded.kind !== 'ok') throw new Error(`not loaded: ${loaded.kind}`);
    expect(loaded.data.log).toEqual([{ text: 'ok', tone: 'good' }]);
    expect(loaded.data.prefs).toEqual({
      showMemory: true,
      feedHidden: false,
      logShowAll: false,
      pauseOnAlerts: true,
      animation: 'normal',
      mapLook: 'landscape',
    });
    expect(loaded.data.labels).toBeNull();
  });

  it('stores an envelope around the engine save', () => {
    const store = new MemoryStore();
    new SaveSlot(store).save(playedState(), [], { showMemory: false });
    const env = JSON.parse(store.getItem(SAVE_KEY) ?? 'null') as Record<string, unknown>;
    expect(env['format']).toBe(SAVE_FORMAT);
    expect(typeof env['game']).toBe('string');
  });

  it('drops malformed log entries and preferences', () => {
    const store = new MemoryStore();
    store.setItem(
      SAVE_KEY,
      JSON.stringify({
        format: SAVE_FORMAT,
        game: serialize(playedState()),
        log: [{ text: 'ok', tone: 'good' }, { text: 3 }, null, { text: 'x', tone: 'loud' }],
        prefs: 'yes',
      }),
    );
    const loaded = new SaveSlot(store).load();
    expect(loaded.kind === 'ok' && loaded.data.log).toEqual([{ text: 'ok', tone: 'good' }]);
    expect(loaded.kind === 'ok' && loaded.data.prefs).toEqual({
      showMemory: false,
      feedHidden: false,
      logShowAll: false,
      pauseOnAlerts: true,
      animation: 'normal',
      mapLook: 'landscape',
    });
  });

  it.each([
    ['corrupt JSON', 'not json'],
    ['a non-object', 'true'],
    ['an unknown format', JSON.stringify({ format: 99, game: '{}' })],
    ['a missing game', JSON.stringify({ format: SAVE_FORMAT })],
    ['a game the engine rejects', JSON.stringify({ format: SAVE_FORMAT, game: '[]' })],
  ])('reports %s as an error', (_name, text) => {
    const store = new MemoryStore();
    store.setItem(SAVE_KEY, text);
    const loaded = new SaveSlot(store).load();
    expect(loaded.kind).toBe('error');
  });

  it('never throws when storage fails', () => {
    const slot = new SaveSlot(BROKEN_STORE);
    expect(slot.load()).toEqual({ kind: 'empty' });
    expect(slot.save(playedState(), [], { showMemory: false })).toBe(false);
    expect(() => {
      slot.clear();
    }).not.toThrow();
  });

  it('does nothing without a store', () => {
    const slot = new SaveSlot(null);
    expect(slot.save(playedState(), [], { showMemory: false })).toBe(false);
    expect(slot.load()).toEqual({ kind: 'empty' });
  });

  it('clears the slot', () => {
    const store = new MemoryStore();
    const slot = new SaveSlot(store, 'other-key');
    slot.save(playedState(), [], { showMemory: false });
    expect(store.getItem('other-key')).not.toBeNull();
    slot.clear();
    expect(slot.load()).toEqual({ kind: 'empty' });
  });

  it('uses localStorage only where it works', () => {
    const working = new MemoryStore();
    vi.stubGlobal('localStorage', working);
    expect(browserStore()).toBe(working);
    vi.stubGlobal('localStorage', BROKEN_STORE);
    expect(browserStore()).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('seeds', () => {
  it('makes readable seeds from random bytes', () => {
    const seed = randomSeed((bytes) => bytes.map((_, i) => i * 37));
    expect(seed).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    for (const ch of seed.replace('-', '')) {
      expect(SEED_ALPHABET).toContain(ch);
    }
    expect(SEED_ALPHABET).not.toMatch(/[ilo01]/);
  });

  it('uses crypto randomness by default', () => {
    const seeds = new Set(Array.from({ length: 20 }, () => randomSeed()));
    expect(seeds.size).toBeGreaterThan(18);
  });

  it('reads the seed from the URL', () => {
    expect(seedFromSearch('?seed=ridge-42')).toBe('ridge-42');
    expect(seedFromSearch('?x=1&seed=%20spaced%20')).toBe('spaced');
    expect(seedFromSearch('?seed=')).toBeNull();
    expect(seedFromSearch('')).toBeNull();
    expect(seedFromSearch(`?seed=${'a'.repeat(100)}`)).toHaveLength(64);
  });
});
