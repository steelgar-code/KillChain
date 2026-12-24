/**
 * What a hex means for the player (DESIGN.md 6.25): the effects of its terrain,
 * and for a game unit placed there also the area it covers.
 */
import { describe, expect, it } from 'vitest';
import { siteEffects, terrainEffects, unitReach } from '../../src/client/site.ts';
import { getGrid, hexIndex, hexesWithin, view, type UnitKind } from '../../src/core/index.ts';
import { openMap, scenario } from '../helpers/scenario.ts';

const grid = getGrid(11, 15);
const at = (col: number, row: number): number => hexIndex(grid, col, row);
/** A forest at (4, 6), a village at (6, 6), ruins at (8, 6), a river at (1, 9), a ford at (2, 9). */
const map = openMap().map((r, i) => (i === 6 ? '....F.V.R..' : i === 9 ? '.~=........' : r));
const v = view(scenario({ map, phase: 'planning' }));

describe('the area a unit covers', () => {
  it('range of an FPV spot, reach of a UAV, view of an outpost', () => {
    const { units } = v.rules;
    expect(unitReach(v, 'fpv', at(5, 7))).toEqual(hexesWithin(grid, at(5, 7), units.fpv.range));
    expect(unitReach(v, 'recon', at(5, 7))).toEqual(
      hexesWithin(grid, at(5, 7), units.recon.uavRange),
    );
    // The forest next to it hides the hex behind it.
    expect(unitReach(v, 'outpost', at(5, 6))).not.toContain(at(3, 6));
    expect(unitReach(v, 'outpost', at(5, 6))).toContain(at(4, 6));
  });
});

describe('what the terrain does for a unit', () => {
  const lines = (kind: UnitKind, hex: number): string[] =>
    siteEffects(v, kind, hex).map((e) => `${e.icon} ${e.tone}: ${e.text}`);

  it('cover and the blocked view for an outpost', () => {
    expect(lines('outpost', at(5, 11))).toEqual(['shieldOff bad: No cover']);
    expect(lines('outpost', at(5, 6))).toEqual([
      'shieldOff bad: No cover',
      'eyeOff bad: Forest blocks its view (1 hex)',
    ]);
    expect(lines('outpost', at(6, 6))).toEqual(['shield good: Harder to hit (−20%)']);
  });

  it('no cover for the others: enemy units that reach them roll no dice', () => {
    expect(lines('fpv', at(5, 11))).toEqual(['info plain: No terrain effects']);
    expect(lines('fpv', at(6, 6))).toEqual(['shieldOff plain: Cover helps outposts only']);
    expect(lines('recon', at(4, 6))).toEqual([
      'shieldOff plain: Cover helps outposts only',
      'truck bad: Slows trucks (×2)',
      'walk bad: Preferred for infiltration',
    ]);
  });
});

describe('the effects of the terrain, for everyone on it', () => {
  const lines = (hex: number): string[] =>
    terrainEffects(v, hex).map((e) => `${e.icon}: ${e.text}`);

  it('one line per effect', () => {
    expect(lines(at(4, 6))).toEqual([
      'uav: Wing detection chance (55%)',
      'shield: Harder to hit (−10%)',
      'eyeOff: Blocks the view from the ground',
      'truck: Slows vehicles (×2)',
      'walk: Preferred for infiltration',
    ]);
    expect(lines(at(6, 6))).toEqual([
      'uav: Wing detection chance (60%)',
      'shield: Harder to hit (−20%)',
    ]);
    expect(lines(at(9, 6))).toEqual(['uav: Wing detection chance (90%)', 'shieldOff: No cover']);
  });

  it('water: a river nobody crosses, a ford that slows everyone', () => {
    expect(lines(at(1, 9))).toEqual(['cancel: Ground units can’t cross']);
    expect(lines(at(2, 9))).toContain('hourglass: Slows everyone (×1.5)');
  });
});
