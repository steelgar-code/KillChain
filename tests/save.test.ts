/**
 * Saves (original spec, "Saves"): JSON round trips, version checks, the
 * migration hook and rejection of damaged saves.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apply } from '../src/core/actions.ts';
import { newGame } from '../src/core/game.ts';
import { legalActions } from '../src/core/legal.ts';
import { stateHash } from '../src/core/replay.ts';
import {
  deserialize,
  migrate,
  migrateV1ToV2,
  migrateV2ToV3,
  migrateV3ToV4,
  migrateV4ToV5,
  migrateV5ToV6,
  migrateV6ToV7,
  migrateV7ToV8,
  migrateV8ToV9,
  migrateV9ToV10,
  migrateV10ToV11,
  migrateV11ToV12,
  migrateV12ToV13,
  migrateV13ToV14,
  migrateV14ToV15,
  MIGRATIONS,
  SaveError,
  serialize,
} from '../src/core/save.ts';
import { STATE_VERSION, type GameState } from '../src/core/state.ts';
import { BASE_RULES } from '../src/data/index.ts';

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
    ['no mines', without('mines')],
    ['short truck traffic', withField('truckTraffic', [0])],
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

/**
 * Fields version 2 (M3a), version 3 (Slice 2: `order`) and version 4 (Slice
 * 2b: `deploy`, `destination`) and version 5 (`autoOrder`, `supplyWait`)
 * added, the mission fields of version 8, the outpost fields version 6 limits (`hp`, `holdFire`), and the ones
 * version 3 removed
 * (`raided`, `taskedTurn`); everything else must survive the migrations as
 * is.
 */
const MIGRATED_FIELDS = [
  'xp',
  'hp',
  'holdFire',
  'attacked',
  'targetId',
  'wrecks',
  'autoOrder',
  'supplyWait',
  'mission',
  'autoLaunch',
  'watchContacts',
  'lastPoint',
  'paused',
  'watching',
  'follow',
  'passed',
  'deploy',
  'destination',
  'dudStreak',
  'searched',
  'swept',
  'mines',
  'truckTraffic',
  'minesCleared',
  'order',
  'raided',
  'taskedTurn',
  'mode',
  'endless',
  'plan',
];

/** A real version 1 save (wave 2, turn 11), written by the M1 engine. */
const V1_SAVE = readFileSync(join(import.meta.dirname, 'fixtures', 'save-v1.json'), 'utf8');

describe('migrations', () => {
  it('is at version 15 with migrations from versions 1 to 14', () => {
    expect(STATE_VERSION).toBe(15);
    expect(Object.keys(MIGRATIONS)).toEqual(Array.from({ length: 14 }, (_, i) => String(i + 1)));
    expect(MIGRATIONS[1]).toBe(migrateV1ToV2);
    expect(MIGRATIONS[2]).toBe(migrateV2ToV3);
    expect(MIGRATIONS[3]).toBe(migrateV3ToV4);
    expect(MIGRATIONS[4]).toBe(migrateV4ToV5);
    expect(MIGRATIONS[5]).toBe(migrateV5ToV6);
    expect(MIGRATIONS[6]).toBe(migrateV6ToV7);
    expect(MIGRATIONS[7]).toBe(migrateV7ToV8);
    expect(MIGRATIONS[8]).toBe(migrateV8ToV9);
    expect(MIGRATIONS[9]).toBe(migrateV9ToV10);
    expect(MIGRATIONS[10]).toBe(migrateV10ToV11);
    expect(MIGRATIONS[11]).toBe(migrateV11ToV12);
    expect(MIGRATIONS[12]).toBe(migrateV12ToV13);
    expect(MIGRATIONS[13]).toBe(migrateV13ToV14);
    expect(MIGRATIONS[14]).toBe(migrateV14ToV15);
  });

  it('loads a version 1 save, adding the M3a fields with neutral values', () => {
    const before = JSON.parse(V1_SAVE) as Record<string, unknown>;
    expect(before['version']).toBe(1);
    const s = deserialize(V1_SAVE);
    expect(s.version).toBe(15);
    const fpv = s.units.filter((u) => u.kind === 'fpv');
    expect(fpv.length).toBeGreaterThan(0);
    for (const u of fpv) expect(u.dudStreak).toBe(0);
    expect(s.enemies.length).toBeGreaterThan(0);
    for (const e of s.enemies) expect(e).toMatchObject({ swept: [], mines: 0 });
    expect(s.mines).toEqual([]);
    expect(s.truckTraffic).toEqual(new Array(s.map.terrain.length).fill(0));
    expect(s.stats.minesCleared).toBe(0);
    // Everything that existed in version 1 is kept as it was.
    const keep = (state: Record<string, unknown>): unknown => {
      const { version: _v, ...rest } = state;
      return JSON.parse(
        JSON.stringify(rest, (k, v: unknown) => (MIGRATED_FIELDS.includes(k) ? undefined : v)),
      ) as unknown;
    };
    expect(keep(JSON.parse(serialize(s)) as Record<string, unknown>)).toEqual(keep(before));
  });

  it('a migrated version 1 game plays on', () => {
    const s = deserialize(V1_SAVE);
    expect(s.phase).toBe('wave');
    const next = play(s, 120);
    expect(next.version).toBe(15);
    expect(stateHash(play(deserialize(V1_SAVE), 120))).toBe(stateHash(next));
  });

  it('the migration leaves malformed fields for the shape check', () => {
    const broken = JSON.parse(V1_SAVE) as Record<string, unknown>;
    broken['units'] = 'nope';
    expect(migrateV1ToV2(broken)['units']).toBe('nope');
    expect(() => deserialize(JSON.stringify(broken))).toThrow(SaveError);
    const noMap = migrateV1ToV2({ version: 1, stats: 'x' });
    expect(noMap['truckTraffic']).toEqual([]);
    expect(noMap['stats']).toBe('x');
  });

  it('version 13 to 14: the units of a running game are Veterans (DESIGN.md 6.32)', () => {
    const units = ['fpv', 'recon', 'outpost'].map((kind, id) => ({ id, kind }));
    const v14 = migrateV13ToV14({ version: 13, units });
    expect(v14['version']).toBe(14);
    const { thresholds } = BASE_RULES.experience;
    // On today's scale: version 15 changed that of FPV spots.
    expect(migrateV14ToV15(v14)['units']).toEqual([
      { id: 0, kind: 'fpv', xp: thresholds.fpv.veteran },
      { id: 1, kind: 'recon', xp: thresholds.recon.veteran },
      { id: 2, kind: 'outpost', xp: thresholds.outpost.veteran },
    ]);
    expect(migrateV13ToV14({ version: 13, units: 'x' })['units']).toBe('x');
  });

  it('version 14 to 15: FPV spots keep their rank on the new scale (DESIGN.md 6.32)', () => {
    const spots = [0, 2, 3, 9, 10, 17, 25, 40].map((xp) => ({ kind: 'fpv', xp }));
    const wing = { kind: 'recon', xp: 12 };
    const v15 = migrateV14ToV15({ version: 14, units: [...spots, wing] });
    expect(v15['version']).toBe(15);
    expect((v15['units'] as { xp: number }[]).map((u) => u.xp)).toEqual([
      0, 5, 8, 26, 30, 51, 75, 90, 12,
    ]);
  });

  it('version 2 to 3: drops village raids, no pending orders, no taskedTurn (Slice 2)', () => {
    const v1 = JSON.parse(V1_SAVE) as Record<string, unknown>;
    const v2 = migrateV1ToV2(v1);
    expect(v2['raided']).toBeDefined();
    const v3 = migrateV2ToV3(v2);
    expect(v3['version']).toBe(3);
    expect('raided' in v3).toBe(false);
    const wing = (v3['units'] as Record<string, unknown>[]).find((u) => u['kind'] === 'recon');
    // The fixture is mid-wave with a flying UAV: it keeps flying.
    expect(wing).toMatchObject({
      order: null,
      uav: { status: 'flying', center: 71, turnsLeft: 5 },
    });
    expect(JSON.stringify(wing)).not.toContain('taskedTurn');
    const others = (v3['units'] as Record<string, unknown>[]).filter((u) => u['kind'] !== 'recon');
    for (const u of others) expect('order' in u).toBe(false);
  });

  it('version 2 to 3: a UAV flying during planning becomes ready with a launch order there', () => {
    const v2 = migrateV1ToV2(JSON.parse(V1_SAVE) as Record<string, unknown>);
    const planning = migrateV2ToV3({ ...v2, phase: 'planning' });
    const wing = (planning['units'] as Record<string, unknown>[]).find(
      (u) => u['kind'] === 'recon',
    );
    expect(wing?.['uav']).toEqual({ status: 'ready' });
    expect(wing?.['order']).toEqual({ kind: 'launch', hex: 71 });
    expect(migrateV2ToV3({ version: 2, units: 'nope' })['units']).toBe('nope');
  });

  it('version 2 to 3: a planning save with a flying UAV loads and launches it at wave start', () => {
    const v2 = migrateV1ToV2(JSON.parse(V1_SAVE) as Record<string, unknown>);
    // Turn a mid-wave save into a planning one (as a version 2 engine wrote it).
    const planning = { ...v2, phase: 'planning', turn: 0, enemies: [], queue: [] };
    const s = deserialize(JSON.stringify(planning));
    const wing = s.units.find((u) => u.kind === 'recon');
    expect(wing).toMatchObject({ uav: { status: 'ready' }, order: { kind: 'launch', hex: 71 } });
    const r = apply(s, { type: 'startWave' });
    if (!r.ok) throw new Error(r.reason);
    expect(r.events).toContainEqual({ type: 'uavLaunched', unitId: wing?.id, center: 71 });
  });

  it('version 3 to 4: every unit is ready with no deployment order (DESIGN.md 6.6)', () => {
    const v3 = migrateV2ToV3(migrateV1ToV2(JSON.parse(V1_SAVE) as Record<string, unknown>));
    const v4 = migrateV3ToV4(v3);
    expect(v4['version']).toBe(4);
    const units = v4['units'] as Record<string, unknown>[];
    expect(units.length).toBeGreaterThan(0);
    for (const u of units) expect(u).toMatchObject({ deploy: 'ready', destination: null });
    // Everything else is kept.
    const strip = (list: Record<string, unknown>[]): unknown =>
      list.map(({ deploy: _d, destination: _t, ...rest }) => rest);
    expect(strip(units)).toEqual(v3['units']);
    expect(migrateV3ToV4({ version: 3, units: 'nope' })['units']).toBe('nope');
  });

  it('version 3 to 4: an old planning save plays on with its units in place', () => {
    const v3 = migrateV2ToV3(migrateV1ToV2(JSON.parse(V1_SAVE) as Record<string, unknown>));
    const planning = { ...v3, phase: 'planning', turn: 0, enemies: [], queue: [] };
    const s = deserialize(JSON.stringify(planning));
    const hexes = s.units.map((u) => u.hex);
    const r = apply(s, { type: 'startWave' });
    if (!r.ok) throw new Error(r.reason);
    expect(r.state.units.map((u) => u.hex)).toEqual(hexes);
    expect(r.state.units.every((u) => u.deploy === 'ready')).toBe(true);
    expect(r.events.some((e) => e.type === 'deploymentBegun')).toBe(false);
  });

  it('version 4 to 5: every recon wing gets Auto-order UAV on (DESIGN.md 6.9)', () => {
    const v4 = migrateV3ToV4(
      migrateV2ToV3(migrateV1ToV2(JSON.parse(V1_SAVE) as Record<string, unknown>)),
    );
    const v5 = migrateV4ToV5(v4);
    expect(v5['version']).toBe(5);
    const units = v5['units'] as Record<string, unknown>[];
    const wings = units.filter((u) => u['kind'] === 'recon');
    expect(wings.length).toBeGreaterThan(0);
    for (const u of wings) expect(u).toMatchObject({ autoOrder: true, supplyWait: false });
    for (const u of units.filter((x) => x['kind'] !== 'recon')) {
      expect('autoOrder' in u).toBe(false);
    }
    expect(migrateV4ToV5({ version: 4, units: 'nope' })['units']).toBe('nope');
  });

  it('version 5 to 6: outposts have at most 2 HP, revealed ones do not hold fire (6.11)', () => {
    const outpost = (hp: number, revealed: boolean) => ({
      kind: 'outpost',
      hp,
      revealed,
      holdFire: true,
    });
    const fpv = { kind: 'fpv', stock: 3 };
    const v6 = migrateV5ToV6({
      version: 5,
      units: [outpost(3, false), outpost(1, true), fpv],
    });
    expect(v6).toEqual({
      version: 6,
      units: [
        { kind: 'outpost', hp: 2, revealed: false, holdFire: true },
        { kind: 'outpost', hp: 1, revealed: true, holdFire: false },
        fpv,
      ],
    });
    expect(migrateV5ToV6({ version: 5, units: 'nope' })['units']).toBe('nope');
  });

  it('version 8 gives recon wings an empty mission on Auto (DESIGN.md 6.15)', () => {
    const v8 = migrateV7ToV8({
      version: 7,
      units: [
        { id: 1, kind: 'recon', uav: { status: 'ready' } },
        { id: 2, kind: 'fpv' },
      ],
    });
    expect(v8).toEqual({
      version: 8,
      units: [
        {
          id: 1,
          kind: 'recon',
          uav: { status: 'ready' },
          mission: [],
          autoLaunch: true,
          watchContacts: true,
          lastPoint: null,
          paused: false,
          watching: false,
          passed: [],
        },
        { id: 2, kind: 'fpv' },
      ],
    });
  });

  it('version 9 drops the auto-order setting, also where it was off (DESIGN.md 6.15)', () => {
    const v9 = migrateV8ToV9({
      version: 8,
      units: [
        { id: 1, kind: 'recon', autoOrder: false, supplyWait: true },
        { id: 2, kind: 'fpv', stock: 3 },
      ],
    });
    expect(v9).toEqual({
      version: 9,
      units: [
        { id: 1, kind: 'recon', supplyWait: true },
        { id: 2, kind: 'fpv', stock: 3 },
      ],
    });
  });

  it('version 10 adds the searched hex of FPV spots (DESIGN.md 6.24)', () => {
    const units = [
      { id: 1, kind: 'fpv', stock: 3 },
      { id: 2, kind: 'outpost', hp: 2 },
    ];
    expect(migrateV9ToV10({ version: 9, units })).toEqual({
      version: 10,
      units: [{ id: 1, kind: 'fpv', stock: 3, searched: null }, units[1]],
    });
  });

  it('a UAV that watched enemy units in version 10 follows none yet (DESIGN.md 6.27)', () => {
    const units = [
      { id: 1, kind: 'recon', paused: false, watching: true, passed: [4] },
      { id: 2, kind: 'outpost', holdFire: true },
    ];
    expect(migrateV10ToV11({ version: 10, units })).toEqual({
      version: 11,
      units: [{ id: 1, kind: 'recon', paused: false, follow: null, passed: [4] }, units[1]],
    });
  });

  it('a version 11 game goes on at Normal difficulty (DESIGN.md 6.29)', () => {
    expect(migrateV11ToV12({ version: 11, options: { mapSize: 'large' } })).toEqual({
      version: 12,
      options: { mapSize: 'large', mode: 'normal' },
      endless: false,
    });
    // A malformed field is left for the shape check.
    expect(migrateV11ToV12({ version: 11, options: 'x' })['options']).toBe('x');
  });

  it('a wave prepared in version 12 has no attack plan (DESIGN.md 6.30)', () => {
    expect(migrateV12ToV13({ version: 12, intel: { wave: 3 } })).toEqual({
      version: 13,
      intel: { wave: 3, plan: null },
    });
    expect(migrateV12ToV13({ version: 12, intel: 'x' })['intel']).toBe('x');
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
