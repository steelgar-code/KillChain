/**
 * Saves (original spec, "Saves"): JSON round trips, version checks, the
 * migration hook and rejection of damaged saves.
 */
import { describe, expect, it } from 'vitest';
import { apply } from '../src/core/actions.ts';
import { newGame } from '../src/core/game.ts';
import { legalActions } from '../src/core/legal.ts';
import { stateHash } from '../src/core/replay.ts';
import { deserialize, migrate, MIGRATIONS, SaveError, serialize } from '../src/core/save.ts';
import { STATE_VERSION, type GameState } from '../src/core/state.ts';

/** Plays `steps` actions, always picking the n-th legal action round-robin. */
function play(state: GameState, steps: number): GameState {
  let s = state;
  for (let i = 0; i < steps && s.phase !== 'over'; i++) {
    const actions = legalActions(s);
    const a =
      i % 3 === 0
        ? actions.find((x) => x.type === 'startWave' || x.type === 'endTurn')
        : actions[(i * 7919) % actions.length];
    if (!a) break;
    const r = apply(s, a);
    if (!r.ok) throw new Error(r.reason);
    s = r.state;
  }
  return s;
}

const raw = (s: GameState): Record<string, unknown> =>
  JSON.parse(serialize(s)) as Record<string, unknown>;

describe('serialize / deserialize', () => {
  it('round-trips a state exactly', () => {
    const s = play(newGame('save-1'), 60);
    const loaded = deserialize(serialize(s));
    expect(loaded).toEqual(s);
    expect(stateHash(loaded)).toBe(stateHash(s));
  });

  it('a loaded game continues exactly like the original', () => {
    const s = play(newGame('save-2'), 40);
    const a = play(s, 80);
    const b = play(deserialize(serialize(s)), 80);
    expect(stateHash(b)).toBe(stateHash(a));
  });

  it('freezes the loaded map like a generated one', () => {
    const loaded = deserialize(serialize(newGame('save-3')));
    expect(Object.isFrozen(loaded.map)).toBe(true);
    expect(Object.isFrozen(loaded.map.terrain)).toBe(true);
    expect(Object.isFrozen(loaded.map.sectors.N)).toBe(true);
  });

  it('records the current version', () => {
    expect(raw(newGame('v'))['version']).toBe(STATE_VERSION);
  });
});

describe('rejecting bad saves', () => {
  const good = raw(newGame('bad'));
  const without = (key: string): string => {
    const { [key]: _omitted, ...rest } = good;
    return JSON.stringify(rest);
  };
  const withField = (key: string, value: unknown): string =>
    JSON.stringify({ ...good, [key]: value });

  it.each<[string, string]>([
    ['invalid JSON', '{nope'],
    ['an array', '[]'],
    ['a number', '7'],
    ['null', 'null'],
    ['no version', without('version')],
    ['a newer version', withField('version', STATE_VERSION + 1)],
    ['version 0', withField('version', 0)],
    ['a fractional version', withField('version', 1.5)],
    ['no supply', without('supply')],
    ['a string supply', withField('supply', '30')],
    ['no units', without('units')],
    ['no map', without('map')],
    ['an unknown phase', withField('phase', 'lunch')],
    ['short danger memory', withField('danger', [0, 0])],
  ])('rejects %s', (_label, text) => {
    expect(() => deserialize(text)).toThrow(SaveError);
  });

  it('rejects a damaged map', () => {
    const map = good['map'] as Record<string, unknown>;
    const broken = (patch: Record<string, unknown>): string =>
      JSON.stringify({ ...good, map: { ...map, ...patch } });
    expect(() => deserialize(broken({ terrain: ['field'] }))).toThrow(SaveError);
    expect(() => deserialize(broken({ width: 0 }))).toThrow(SaveError);
    expect(() => deserialize(broken({ sectors: { N: [] } }))).toThrow(SaveError);
    expect(() => deserialize(broken({ warehouse: -1 }))).toThrow(SaveError);
  });
});

describe('migrations', () => {
  it('ships no migrations while the state is at version 1', () => {
    expect(STATE_VERSION).toBe(1);
    expect(Object.keys(MIGRATIONS)).toEqual([]);
  });

  it('runs one migration per version step, in order', () => {
    const calls: number[] = [];
    const migrations = {
      1: (r: Record<string, unknown>) => {
        calls.push(1);
        return { ...r, version: 2, added: 'two' };
      },
      2: (r: Record<string, unknown>) => {
        calls.push(2);
        return { ...r, version: 3, renamed: r['added'] };
      },
    };
    const out = migrate({ version: 1, keep: true }, migrations, 3);
    expect(calls).toEqual([1, 2]);
    expect(out).toEqual({ version: 3, keep: true, added: 'two', renamed: 'two' });
  });

  it('returns current saves untouched', () => {
    const r = { version: STATE_VERSION, x: 1 };
    expect(migrate(r)).toBe(r);
  });

  it('fails clearly on a missing migration or a newer save', () => {
    expect(() => migrate({ version: 1 }, {}, 2)).toThrow(/No migration from save version 1/);
    expect(() => migrate({ version: 3 }, {}, 2)).toThrow(/newer/);
    expect(() => migrate({ version: 'one' })).toThrow(SaveError);
  });
});
