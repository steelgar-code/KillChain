/**
 * What a hex means for a game unit placed there (DESIGN.md 6.25): the area it
 * covers and what the terrain does.
 */
import { describe, expect, it } from 'vitest';
import { siteFacts, unitReach } from '../../src/client/site.ts';
import { getGrid, hexIndex, hexesWithin, view } from '../../src/core/index.ts';
import { openMap, scenario } from '../helpers/scenario.ts';

const grid = getGrid(11, 15);
const at = (col: number, row: number): number => hexIndex(grid, col, row);
/** A forest at (4, 6), a village at (6, 6), ruins at (8, 6). */
const map = openMap().map((r, i) => (i === 6 ? '....F.V.R..' : r));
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
  it('cover and hidden hexes for an outpost', () => {
    expect(siteFacts(v, 'outpost', at(5, 11))).toEqual(['no cover']);
    expect(siteFacts(v, 'outpost', at(5, 6))).toEqual(['no cover', 'forest hides 1 hex']);
    expect(siteFacts(v, 'outpost', at(6, 6))).toEqual(['enemy hits −20%']);
  });

  it('not for the others: enemy units that reach them roll no dice', () => {
    expect(siteFacts(v, 'fpv', at(6, 6))).toEqual(['no effect']);
    expect(siteFacts(v, 'recon', at(4, 6))).toEqual([
      'slows trucks ×2',
      'enemy infantry prefers it',
    ]);
  });
});
