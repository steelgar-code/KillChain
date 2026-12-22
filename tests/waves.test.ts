/**
 * The 10-wave campaign (original spec, "Waves, intel and progression" incl.
 * "(v1) Campaign"; DESIGN.md 5.31): wave data, the 3-sector final wave and
 * its intel.
 */
import { describe, expect, it } from 'vitest';
import { createCtx } from '../src/core/context.ts';
import { seedToState } from '../src/core/rng.ts';
import { firstMetKinds, prepareWave, spawnEnemies } from '../src/core/waves.ts';
import { BASE_RULES, ENEMY_KINDS, SECTOR_IDS, WAVES, kindsIn } from '../src/data/index.ts';
import type { EnemyKind, SectorId } from '../src/data/index.ts';
import { act, eventsOf, scenario } from './helpers/scenario.ts';

const total = (i: number): number =>
  Object.values(WAVES[i]?.composition ?? {}).reduce((a, b) => a + b, 0);
const has = (i: number, kind: EnemyKind): boolean => (WAVES[i]?.composition[kind] ?? 0) > 0;

/** Prepares wave `wave` on the default open map with a seeded RNG. */
function prepared(wave: number, seed: number) {
  const s = scenario({ phase: 'planning', wave });
  s.rng = seedToState(`waves-${seed}`);
  const ctx = createCtx(s);
  prepareWave(ctx);
  return ctx;
}

describe('campaign wave table', () => {
  it('has 10 waves and follows the gradual table (DESIGN.md 6.8, 6.11)', () => {
    expect(WAVES).toHaveLength(10);
    expect(BASE_RULES.waves).toBe(WAVES);
    expect(WAVES.slice(0, 5).map((w) => w.composition)).toEqual([
      { infantry: 5 },
      { infantry: 5, raider: 2 },
      { infantry: 4, raider: 1 },
      { infantry: 5, raider: 2 },
      { infantry: 6, raider: 2, aa: 1 },
    ]);
  });

  it('goes from 5 enemies in wave 1 to 25 in wave 10', () => {
    expect(WAVES.map((_, i) => total(i))).toEqual([5, 7, 5, 7, 9, 10, 13, 16, 19, 25]);
  });

  it('introduces at most one new kind per wave, in the decided order', () => {
    const firsts = WAVES.map((_, w) =>
      ENEMY_KINDS.filter((k) => has(w, k) && !WAVES.slice(0, w).some((_, e) => has(e, k))),
    );
    expect(firsts).toEqual([
      ['infantry'],
      ['raider'],
      [],
      [],
      ['aa'],
      ['armor'],
      ['ew'],
      ['scout'],
      [],
      [],
    ]);
  });

  it('uses every enemy kind but sappers, for now (DESIGN.md 6.12)', () => {
    expect(ENEMY_KINDS.filter((k) => !kindsIn(WAVES).has(k))).toEqual(['sapper']);
    expect([...kindsIn([{ composition: { armor: 0, sapper: 1 } }])]).toEqual(['sapper']);
  });

  it('never drops a kind once introduced, and only uses known kinds', () => {
    for (let i = 1; i < WAVES.length; i++) {
      for (const kind of ENEMY_KINDS) {
        if (has(i - 1, kind)) expect(has(i, kind), `wave ${i + 1} ${kind}`).toBe(true);
      }
      for (const kind of Object.keys(WAVES[i]?.composition ?? {})) {
        expect(ENEMY_KINDS).toContain(kind);
      }
    }
  });

  it('only wave 10 fixes its sectors (3)', () => {
    expect(WAVES.map((w) => w.sectors ?? null)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      3,
    ]);
    for (const w of WAVES) expect(w.note.length).toBeGreaterThan(0);
  });
});

describe('preparing campaign waves', () => {
  it('waves 6-9 still use 1 or 2 sectors', () => {
    const used = new Set<number>();
    for (let wave = 6; wave <= 9; wave++) {
      for (let seed = 0; seed < 20; seed++) {
        const { s } = prepared(wave, seed);
        const real = new Set(s.queue.map((q) => q.sector));
        used.add(real.size);
        expect(real.size).toBeLessThanOrEqual(2);
        for (const sector of real) expect(s.intel.sectors).toContain(sector);
        expect(s.queue).toHaveLength(total(wave - 1));
      }
    }
    expect([...used].sort()).toEqual([1, 2]);
  });

  it('wave 10 attacks from exactly 3 sectors, and intel shows exactly those', () => {
    const seen = new Set<SectorId>();
    for (let seed = 0; seed < 30; seed++) {
      const { s } = prepared(10, seed);
      const real = [...new Set(s.queue.map((q) => q.sector))];
      expect(s.intel.sectors).toHaveLength(3);
      for (const sector of real) expect(s.intel.sectors).toContain(sector);
      // 23 enemies over 3 sectors: every shown sector really attacks here.
      expect(real).toHaveLength(3);
      expect(s.queue).toHaveLength(25);
      const order = s.intel.sectors.map((id) => SECTOR_IDS.indexOf(id));
      expect(order).toEqual([...order].sort((a, b) => a - b));
      for (const id of s.intel.sectors) seen.add(id);
    }
    expect(seen.size).toBe(SECTOR_IDS.length);
  });

  it('wave 10 intel lists every kind and estimates 25 +- 1', () => {
    const counts = new Set<number>();
    for (let seed = 0; seed < 30; seed++) {
      const { s } = prepared(10, seed);
      expect(s.intel.wave).toBe(10);
      expect(s.intel.kinds).toEqual(['infantry', 'raider', 'armor', 'aa', 'ew', 'scout']);
      counts.add(s.intel.estimatedCount);
    }
    expect([...counts].sort()).toEqual([24, 25, 26]);
  });

  it('a fixed sector count draws no "two sectors?" roll and is capped at the sector count', () => {
    const rules = {
      ...BASE_RULES,
      waves: [{ composition: { infantry: 4 }, note: 'all', sectors: 99 }],
    };
    const base = createCtx(scenario({ phase: 'planning', wave: 1 }));
    const chances: number[] = [];
    const rng = {
      ...base.rng,
      chance: (p: number) => {
        chances.push(p);
        return base.rng.chance(p);
      },
    };
    const ctx = { ...base, rules, rng };
    prepareWave(ctx);
    expect(ctx.s.intel.sectors).toEqual([...SECTOR_IDS]);
    expect(chances).not.toContain(BASE_RULES.spawning.twoSectorChance);
  });

  it('wave 10 enemies spawn in their own sectors', () => {
    const ctx = prepared(10, 3);
    const sectorOf = new Map<number, SectorId>();
    for (const id of SECTOR_IDS) for (const hex of ctx.s.map.sectors[id]) sectorOf.set(hex, id);
    const expected = ctx.s.queue.slice(0, 2).map((q) => q.sector);
    spawnEnemies(ctx);
    expect(ctx.s.enemies.map((e) => sectorOf.get(e.hex))).toEqual(expected);
  });
});

describe('first-met enemy kinds (the NEW marks of the intel brief, DESIGN.md 6.8)', () => {
  const table = [
    { composition: { infantry: 3 } },
    { composition: { infantry: 5 } },
    { composition: { infantry: 4, raider: 1 } },
    { composition: { infantry: 5, raider: 2, aa: 1, armor: 0 } },
  ];

  it('marks every kind of the first wave as new', () => {
    expect(firstMetKinds(table, 1, ['infantry'])).toEqual(['infantry']);
  });

  it('marks only kinds no earlier wave had, in the given order', () => {
    expect(firstMetKinds(table, 2, ['infantry'])).toEqual([]);
    expect(firstMetKinds(table, 3, ['raider', 'infantry'])).toEqual(['raider']);
    expect(firstMetKinds(table, 4, ['infantry', 'raider', 'aa'])).toEqual(['aa']);
  });

  it('reads only the waves before the current one, and counts zero as absent', () => {
    // Wave 4 lists armor 0: armor is still new in a later wave.
    expect(firstMetKinds(table, 5, ['armor', 'aa'])).toEqual(['armor']);
    // A wave's own composition never hides its kinds.
    expect(firstMetKinds(table, 3, ['raider'])).toEqual(['raider']);
    expect(firstMetKinds([], 7, ['scout'])).toEqual(['scout']);
  });

  it('agrees with the campaign table', () => {
    for (let w = 1; w <= WAVES.length; w++) {
      const kinds = ENEMY_KINDS.filter((k) => has(w - 1, k));
      for (const k of firstMetKinds(WAVES, w, kinds)) {
        for (let earlier = 0; earlier < w - 1; earlier++) expect(has(earlier, k)).toBe(false);
      }
    }
  });
});

describe('support units (DESIGN.md 6.14)', () => {
  it('are the AA team, the EW truck and the scout drone', () => {
    expect(ENEMY_KINDS.filter((k) => BASE_RULES.enemies[k].support)).toEqual(['aa', 'ew', 'scout']);
  });

  it('a wave ends when only they are left, on the map or still to come', () => {
    const s = scenario({
      enemies: [
        { kind: 'aa', at: [5, 3] },
        { kind: 'ew', at: [6, 3] },
      ],
      queue: [{ kind: 'scout', sector: 'N' }],
    });
    const r = act(s, { type: 'endTurn' });
    expect(r.state.phase).toBe('planning');
    expect(r.state.enemies).toEqual([]);
    expect(eventsOf(r.events, 'supportWithdrew')).toEqual([{ type: 'supportWithdrew', count: 3 }]);
  });

  it.each(['infantry', 'raider', 'armor'] as const)('a %s still to come keeps it going', (kind) => {
    const s = scenario({
      enemies: [{ kind: 'aa', at: [5, 3] }],
      queue: [
        { kind: 'scout', sector: 'N' },
        { kind: 'scout', sector: 'N' },
        { kind, sector: 'N' },
      ],
    });
    expect(act(s, { type: 'endTurn' }).state.phase).toBe('wave');
  });

  it('from wave 5 on, fighting units outnumber the old table by one per AA team and EW truck', () => {
    const old = [6 + 1, 6 + 2, 6 + 3, 6 + 5, 7 + 5, 8 + 7]; // infantry + raiders + armor before
    WAVES.slice(4).forEach((w, i) => {
      const { infantry = 0, raider = 0, armor = 0, aa = 0, ew = 0 } = w.composition;
      expect(infantry + raider + armor, `wave ${i + 5}`).toBe((old[i] ?? 0) + aa + ew);
    });
  });
});
