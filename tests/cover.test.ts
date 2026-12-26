import { describe, expect, it } from 'vitest';
import { fpvHitChance, outpostCombat, outpostHitChance, strikeChance } from '../src/core/combat.ts';
import { createCtx } from '../src/core/context.ts';
import { withCover } from '../src/core/cover.ts';
import { getGrid } from '../src/core/hex.ts';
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
  type ScenarioSpec,
} from './helpers/scenario.ts';

const grid = getGrid(11, 15);

/** An open map with one hex of another terrain. */
const mapWith = (c: number, r: number, ch: string): string[] =>
  openMap().map((row, i) => (i === r ? row.slice(0, c) + ch + row.slice(c + 1) : row));

/** An FPV spot 3 hexes from an enemy unit at (5, 6) that stands on `ch`. */
const onTerrain = (ch: string, more: ScenarioSpec = {}) =>
  scenario({
    map: mapWith(5, 6, ch),
    units: [{ kind: 'fpv', at: [5, 9] }],
    enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
    ...more,
  });

describe('cover (DESIGN.md 6.23)', () => {
  it.each([
    ['field', 0.75, 0.4, 0.55, 0.3],
    ['ford', 0.75, 0.4, 0.55, 0.3],
    ['forest', 0.65, 0.35, 0.45, 0.25],
    ['village', 0.55, 0.3, 0.35, 0.2],
    ['ruins', 0.55, 0.3, 0.35, 0.2],
  ] as const)('%s: strikes %f (%f jammed), outposts %f (%f armor)', (t, fpv, jam, shot, armor) => {
    expect(withCover(R, R.units.fpv.hitChance, t)).toBe(fpv);
    expect(withCover(R, R.units.fpv.jammedHitChance, t)).toBe(jam);
    expect(outpostHitChance(R, 'infantry', t, false, 'veteran')).toBe(shot);
    expect(outpostHitChance(R, 'armor', t, false, 'veteran')).toBe(armor);
  });

  it('counts for a strike, before streak protection, and the view names the terrain', () => {
    const s = onTerrain('V', { units: [{ kind: 'fpv', at: [5, 9], dudStreak: 2 }] });
    const target = hexOf(s, 5, 6);
    const spot = s.units[0];
    if (spot?.kind !== 'fpv') throw new Error('no spot');
    expect(strikeChance(s, R, grid, target, true, true)).toBe(0.55);
    expect(fpvHitChance(s, R, grid, spot, target, true, true)).toBe(0.7);
    expect(view(s).enemies[0]).toMatchObject({
      strikeChance: 0.7,
      strikerChances: [0.7],
      cover: 'village',
    });
    const roll = (at: number) =>
      act(onTerrain('V'), { type: 'strike', unitId: 1, enemyId: 3 }, scripted([at], 0.99))
        .events[0];
    expect(roll(justUnder(0.55))).toMatchObject({ chance: 0.55, outcome: 'kill' });
    expect(roll(justOver(0.55))).toMatchObject({ chance: 0.55, outcome: 'dud' });
  });

  it('gives nothing to flying enemy units, mines and open ground', () => {
    const drone = onTerrain('V', { enemies: [{ kind: 'scout', at: [5, 6], detected: true }] });
    expect(view(drone).enemies[0]).toMatchObject({ strikeChance: 0.75, cover: null });
    const mine = onTerrain('V', { enemies: [], mines: [{ at: [5, 6], revealed: true }] });
    expect(view(mine).mines[0]).toMatchObject({ strikeChance: 0.75, cover: null });
    expect(view(onTerrain('.')).enemies[0]).toMatchObject({ strikeChance: 0.75, cover: null });
  });

  it('protects the player’s outposts just the same', () => {
    const fight = (ch: string, random: () => number) => {
      const ctx = createCtx(
        scenario({
          map: mapWith(5, 6, ch),
          units: [{ kind: 'outpost', at: [5, 6], holdFire: false, revealed: true }],
          enemies: [{ kind: 'infantry', at: [5, 5], detected: true, hp: 2 }],
        }),
        random,
      );
      outpostCombat(ctx);
      return ctx;
    };
    // The outpost misses, then the enemy unit rolls: 65%, 45% against ruins.
    const hit = fight('R', scripted([0.99, justUnder(0.45)]));
    expect(eventsOf(hit.events, 'outpostDamaged')).toHaveLength(1);
    const miss = fight('R', scripted([0.99, justOver(0.45)]));
    expect(eventsOf(miss.events, 'outpostMissed')).toHaveLength(1);
    const open = fight('.', scripted([0.99, justUnder(0.65)]));
    expect(eventsOf(open.events, 'outpostDamaged')).toHaveLength(1);
  });

  it('counts for a surprise attack (55% + 20%, less 20 points in a village)', () => {
    expect(outpostHitChance(R, 'infantry', 'field', true, 'veteran')).toBe(0.75);
    expect(outpostHitChance(R, 'infantry', 'village', true, 'veteran')).toBe(0.55);
  });
});
