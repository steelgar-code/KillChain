import { describe, expect, it } from 'vitest';
import { mulberry32, rngFrom, seedToState, shuffle, stateRandom } from '../src/core/rng.ts';

describe('seeded generator', () => {
  it('produces the same sequence for the same seed', () => {
    const a = { rng: seedToState('lake-7') };
    const b = { rng: seedToState('lake-7') };
    const ra = stateRandom(a);
    const rb = stateRandom(b);
    for (let i = 0; i < 100; i++) {
      expect(ra()).toBe(rb());
    }
    expect(a.rng).toBe(b.rng);
  });

  it('differs between seeds and stays in [0, 1)', () => {
    const a = stateRandom({ rng: seedToState(1) });
    const b = stateRandom({ rng: seedToState(2) });
    let same = 0;
    for (let i = 0; i < 1000; i++) {
      const x = a();
      const y = b();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      if (x === y) same++;
    }
    expect(same).toBeLessThan(5);
  });

  it('matches the reference mulberry32 output', () => {
    // Reference: the classic JS implementation seeded with 1.
    let a = 1;
    const reference = (): number => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let state = 1;
    for (let i = 0; i < 50; i++) {
      const step = mulberry32(state);
      state = step.state;
      expect(step.value).toBe(reference());
    }
  });

  it('keeps its whole state in one unsigned 32-bit number', () => {
    const holder = { rng: 123 };
    const r = stateRandom(holder);
    r();
    expect(Number.isInteger(holder.rng)).toBe(true);
    expect(holder.rng).toBeGreaterThanOrEqual(0);
    expect(holder.rng).toBeLessThan(2 ** 32);
    // Resuming from a saved state continues the same sequence.
    const saved = holder.rng;
    const next = r();
    expect(stateRandom({ rng: saved })()).toBe(next);
  });

  it('hashes string seeds and truncates numeric seeds', () => {
    expect(seedToState('abc')).toBe(seedToState('abc'));
    expect(seedToState('abc')).not.toBe(seedToState('abd'));
    expect(seedToState(42)).toBe(42);
    expect(seedToState(-1)).toBe(2 ** 32 - 1);
    expect(seedToState(3.9)).toBe(3);
  });
});

describe('helpers', () => {
  it('int, intBetween, pick and chance use one float each', () => {
    let calls = 0;
    const r = rngFrom(() => {
      calls++;
      return 0.5;
    });
    expect(r.int(10)).toBe(5);
    expect(r.intBetween(-1, 1)).toBe(0);
    expect(r.pick(['a', 'b', 'c', 'd'])).toBe('c');
    expect(r.chance(0.6)).toBe(true);
    expect(r.chance(0.4)).toBe(false);
    expect(r.float()).toBe(0.5);
    expect(calls).toBe(6);
  });

  it('covers the whole range of intBetween', () => {
    const r = rngFrom(stateRandom({ rng: 9 }));
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      seen.add(r.intBetween(-1, 1));
    }
    expect([...seen].sort()).toEqual([-1, 0, 1]);
  });

  it('chance(0) never and chance(1) always succeed', () => {
    const r = rngFrom(stateRandom({ rng: 5 }));
    for (let i = 0; i < 100; i++) {
      expect(r.chance(0)).toBe(false);
      expect(r.chance(1)).toBe(true);
    }
  });

  it('pick throws on an empty array', () => {
    expect(() => rngFrom(() => 0).pick([])).toThrow();
  });

  it('shuffle is a deterministic permutation', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const a = shuffle(rngFrom(stateRandom({ rng: 77 })), [...items]);
    const b = shuffle(rngFrom(stateRandom({ rng: 77 })), [...items]);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual(items);
  });
});
