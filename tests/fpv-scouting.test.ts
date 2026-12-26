import { describe, expect, it } from 'vitest';
import { checkAction } from '../src/core/actions.ts';
import { legalActions } from '../src/core/legal.ts';
import { findChance } from '../src/core/scouting.ts';
import { getGrid, hexesWithin } from '../src/core/hex.ts';
import { view } from '../src/core/view.ts';
import { BASE_RULES as R } from '../src/data/index.ts';
import {
  act,
  eventsOf,
  hexOf,
  justOver,
  justUnder,
  openMap,
  scenario,
  scripted,
  tryAct,
  type ScenarioSpec,
} from './helpers/scenario.ts';

const grid = getGrid(11, 15);

/** An FPV spot (unit 1) at (5, 9), an idle truck (2), then the enemies from 3 on. */
const spec = (more: ScenarioSpec = {}): ScenarioSpec => ({
  units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
  enemies: [{ kind: 'infantry', at: [5, 6] }],
  queue: [{ kind: 'infantry', sector: 'N' }],
  ...more,
});

const search = (s: ReturnType<typeof scenario>, c: number, r: number, rolls: number[]) =>
  act(s, { type: 'scout', unitId: 1, hex: hexOf(s, c, r) }, scripted(rolls));

describe('FPV scouting (DESIGN.md 6.24)', () => {
  it('finds a hidden enemy unit with one roll and strikes it with another', () => {
    const s = scenario(spec());
    const r = search(s, 5, 6, [justUnder(0.5), justUnder(0.75)]);
    expect(r.events.map((e) => e.type)).toEqual([
      'fpvScouted',
      'enemySpotted',
      'strike',
      'enemyKilled',
    ]);
    expect(r.events[0]).toEqual({
      type: 'fpvScouted',
      unitId: 1,
      from: hexOf(s, 5, 9),
      hex: hexOf(s, 5, 6),
      found: 1,
    });
    expect(r.events[1]).toMatchObject({ enemyId: 3, cause: 'scout' });
    // The drone strikes from the hex it searched.
    expect(r.events[2]).toMatchObject({
      from: hexOf(s, 5, 6),
      target: hexOf(s, 5, 6),
      chance: 0.75,
      outcome: 'kill',
    });
    expect(r.state.enemies).toEqual([]);
    expect(r.state.units[0]).toMatchObject({ stock: 1, launches: 1 });
  });

  it('uses the drone and the launch also when it finds nothing', () => {
    const s = scenario(spec());
    const r = search(s, 5, 6, [justOver(0.5)]);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ type: 'fpvScouted', found: 0 });
    expect(r.state.units[0]).toMatchObject({ stock: 1, launches: 1, dudStreak: 0 });
    expect(r.state.enemies[0]?.detected).toBe(false);
    const again = tryAct(r.state, { type: 'scout', unitId: 1, hex: hexOf(s, 5, 6) });
    expect(again.ok).toBe(false);
  });

  it('the searched area is out of the fog until the turn ends, also if nothing is found', () => {
    const s = scenario(spec());
    const r = search(s, 5, 6, [justOver(0.5)]);
    expect(r.state.units[0]).toMatchObject({ searched: hexOf(s, 5, 6) });
    const area = [hexOf(s, 5, 6), hexOf(s, 4, 6), hexOf(s, 6, 6)];
    expect(area.map((h) => view(s).coverage[h])).toEqual([0, 0, 0]);
    expect(area.map((h) => view(r.state).coverage[h])).toEqual([3, 3, 3]);
    const next = act(r.state, { type: 'endTurn' });
    expect(next.state.units[0]).toMatchObject({ searched: null });
    expect(view(next.state).coverage[hexOf(s, 5, 6)]).toBe(0);
  });

  it('a found unit that is missed stays in sight', () => {
    const s = scenario(spec());
    const r = search(s, 5, 6, [justUnder(0.5), justOver(0.75)]);
    expect(eventsOf(r.events, 'strike')[0]?.outcome).toBe('dud');
    expect(r.state.enemies[0]?.detected).toBe(true);
    expect(r.state.units[0]).toMatchObject({ dudStreak: 1 });
  });

  it('searches the hex and those next to it, and strikes the nearest it finds', () => {
    const s = scenario(
      spec({
        enemies: [
          { kind: 'infantry', at: [5, 5] },
          { kind: 'infantry', at: [5, 6] },
          { kind: 'infantry', at: [5, 3] },
        ],
      }),
    );
    // One roll for each of the two in the area, then the hit roll.
    const r = search(s, 5, 6, [0, 0, justOver(0.75)]);
    expect(r.events[0]).toMatchObject({ found: 2 });
    expect(eventsOf(r.events, 'strike')[0]?.enemyId).toBe(4);
    expect(r.state.enemies.map((e) => e.detected)).toEqual([true, true, false]);
  });

  it('does not roll for enemy units already in sight, nor strike them', () => {
    const s = scenario(spec({ enemies: [{ kind: 'infantry', at: [5, 6], detected: true }] }));
    const r = search(s, 5, 6, []);
    expect(r.events.map((e) => e.type)).toEqual(['fpvScouted']);
  });

  it.each([
    ['field', '.', 'infantry', 0.5, 0.65],
    ['village', 'V', 'infantry', 0.35, 0.5],
    ['ruins', 'R', 'infantry', 0.35, 0.5],
    ['forest', 'F', 'infantry', 0.2, 0.4],
    ['forest', 'F', 'armor', 0.3, 0.5],
    ['field', '.', 'armor', 0.6, 0.75],
  ] as const)('on %s (%s) finds %s with %f, %f with a marker', (t, ch, kind, plain, marked) => {
    expect(findChance(R, kind, t, false, false, 'veteran')).toBe(plain);
    expect(findChance(R, kind, t, true, false, 'veteran')).toBe(marked);
    const map = openMap().map((r, i) => (i === 6 ? `.....${ch}.....` : r));
    const found = (roll: number, seen: boolean): boolean => {
      const s = scenario(
        spec({
          map,
          turn: 3,
          enemies: [{ kind, at: [5, 6], ...(seen ? { lastSeen: { at: [5, 5], turn: 2 } } : {}) }],
        }),
      );
      const r = act(s, { type: 'scout', unitId: 1, hex: hexOf(s, 5, 6) }, scripted([roll], 0.99));
      return eventsOf(r.events, 'enemySpotted').length === 1;
    };
    expect(found(justUnder(plain), false)).toBe(true);
    expect(found(justOver(plain), false)).toBe(false);
    expect(found(justUnder(marked), true)).toBe(true);
    expect(found(justOver(marked), true)).toBe(false);
  });

  it('an EW truck nearby lowers the find chance (x0.6) and jams the hit', () => {
    expect(findChance(R, 'infantry', 'field', false, true, 'veteran')).toBe(0.3);
    const s = scenario(
      spec({
        enemies: [
          { kind: 'infantry', at: [5, 6] },
          { kind: 'ew', at: [5, 3], detected: true },
        ],
      }),
    );
    expect(search(s, 5, 6, [justOver(0.3)]).events[0]).toMatchObject({ found: 0 });
    const r = search(s, 5, 6, [justUnder(0.3), justUnder(0.4)]);
    expect(eventsOf(r.events, 'strike')[0]).toMatchObject({ chance: 0.4, outcome: 'kill' });
  });

  it('a flying enemy unit has no cover from forest', () => {
    expect(findChance(R, 'scout', 'forest', false, false, 'veteran')).toBe(0.5);
  });

  it('is offered on every hex in range, during a wave, by a spot that can launch', () => {
    const s = scenario(spec());
    const range = hexesWithin(grid, hexOf(s, 5, 9), R.units.fpv.range);
    const offered = legalActions(s).flatMap((a) => (a.type === 'scout' ? [a.hex] : []));
    expect(offered.sort((a, b) => a - b)).toEqual([...range].sort((a, b) => a - b));
    const why = (more: ScenarioSpec, c = 5, r = 6) => {
      const x = scenario(spec(more));
      return checkAction(x, { type: 'scout', unitId: 1, hex: hexOf(x, c, r) });
    };
    expect(why({})).toBeNull();
    expect(why({}, 5, 4)).toBe('outOfRange');
    expect(why({ phase: 'planning' })).toBe('notInWave');
    expect(why({ units: [{ kind: 'fpv', at: [5, 9], stock: 0 }] })).toBe('noDrones');
    expect(why({ units: [{ kind: 'fpv', at: [5, 9], launches: 1 }] })).toBe('alreadyLaunched');
    expect(why({ units: [{ kind: 'outpost', at: [5, 9] }] })).not.toBeNull();
  });

  it('finding and destroying the last enemy unit clears the area', () => {
    const s = scenario(spec({ queue: [] }));
    const hex = hexOf(s, 5, 6);
    const r = act(s, { type: 'scout', unitId: 1, hex }, scripted([0, 0], 0.5));
    expect(r.events.map((e) => e.type)).toContain('waveCleared');
  });
});
