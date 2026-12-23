/** The glossary: complete, short, and every number taken from the rules. */
import { describe, expect, it } from 'vitest';
import { ENEMY_KINDS, TERRAIN_IDS, kindsIn, view, newGame } from '../../src/core/index.ts';
import { TERRAIN, UNITS, WAVES } from '../../src/data/index.ts';
import { enemyText, glossary, type GlossaryEntry } from '../../src/client/glossary.ts';

const RULES = view(newGame('glossary')).rules;
const all = glossary(RULES, new Set(ENEMY_KINDS));

/** The plates of an entry as shown: `Hit 75% (40% jammed)`. */
function plates(list: readonly GlossaryEntry[], id: string): string[] {
  const e = list.find((x) => x.id === id);
  if (!e) throw new Error(`no entry ${id}`);
  return e.facts.map((f) => `${f.label} ${f.value}`.trim());
}

describe('the glossary (DESIGN.md 6.17)', () => {
  it('has every game unit, enemy kind and terrain, with a text and facts', () => {
    expect(all.own.map((e) => e.id)).toEqual([...Object.keys(UNITS), 'truck', 'warehouse']);
    expect(all.enemies.map((e) => e.id).sort()).toEqual([...ENEMY_KINDS].sort());
    expect(all.terrain.map((e) => e.id)).toEqual(TERRAIN_IDS);
    for (const e of [...all.own, ...all.enemies, ...all.terrain]) {
      const words = [e.name, e.text, ...plates([e], e.id)].join(' ');
      expect(e.text.length, e.id).toBeGreaterThan(20);
      expect(e.text.length, e.id).toBeLessThanOrEqual(240);
      expect(e.facts.length, e.id).toBeGreaterThan(1);
      expect(words, e.id).not.toMatch(/undefined|null|NaN|\[object| {2}/);
    }
  });

  it('leaves out enemy kinds that no wave has', () => {
    const shown = glossary(RULES, kindsIn(WAVES)).enemies.map((e) => e.id);
    expect(shown).not.toContain('sapper');
    expect(shown).toContain('scout');
  });

  it('gives the numbers of the game units', () => {
    expect(plates(all.own, 'fpv')).toEqual([
      'Cost 8',
      'Reach 4',
      'Hit 75% (40% jammed)',
      '1/turn',
      'Drones 2/4',
    ]);
    expect(plates(all.own, 'recon')).toEqual([
      'Cost 10',
      'Reach 6',
      'Vision 2',
      'Flies 6t',
      'Recharge 3t',
      'New UAV: 2 crates',
    ]);
    expect(plates(all.own, 'outpost')).toEqual([
      'Cost 6',
      'HP 2',
      'Hit 55% (30% armor)',
      'Surprise +20%',
      'Vision 2',
    ]);
    expect(plates(all.own, 'truck')).toEqual([
      'Cost 6',
      'Cargo 2 crates',
      '1 crate = 2 supply',
      'Speed 3',
      'Max 4',
    ]);
    expect(plates(all.own, 'warehouse')).toEqual(['Hits 3', 'Max 30 supply', '+5/turn', '+5/wave']);
  });

  it('gives the numbers of the enemy units', () => {
    expect(plates(all.enemies, 'infantry')).toEqual([
      'HP 1',
      'Speed 1',
      'Foot',
      'Outpost dmg: 1 (65%)',
    ]);
    expect(plates(all.enemies, 'armor')).toContain('Outpost dmg: 2 (65%)');
    expect(plates(all.enemies, 'aa')).toEqual(['HP 1', 'Speed 1', 'Foot', '30% vs UAV (3 hexes)']);
    expect(plates(all.enemies, 'ew')).toContain('Jam 3 hexes (FPV 40%)');
    expect(plates(all.enemies, 'scout')).toEqual([
      'HP 1',
      'Speed 3',
      'Air',
      'Reveals outposts (2 hexes)',
    ]);
    expect(enemyText('infantry', RULES)).toContain('(within 2 hexes)');
    expect(enemyText('raider', RULES)).toContain('within 6 hexes');
  });

  it('gives the effects of each terrain, and follows the rules', () => {
    expect(plates(all.terrain, 'forest')).toEqual([
      'Foot: 1 move',
      'Vehicles: 2 move',
      'UAV finds 55%',
      'Outpost spots 60% (2 hexes: 25%)',
      'FPV search 20% (last seen: 40%)',
      'Harder to hit −10%',
    ]);
    expect(plates(all.terrain, 'field')).not.toContain('Harder to hit −0%');
    expect(plates(all.terrain, 'river')).toEqual(['No crossing', 'No building']);
    const liked = all.terrain.filter((e) => e.text.includes('Infantry prefers')).map((e) => e.id);
    expect(liked).toEqual(['forest', 'ruins']);
    const { spot } = TERRAIN.forest;
    const forest = { ...TERRAIN.forest, spot: { ...spot, quiet: { ...spot.quiet, uav: 0.65 } } };
    const changed = glossary(
      { ...RULES, terrain: { ...RULES.terrain, forest } },
      new Set(ENEMY_KINDS),
    );
    expect(plates(changed.terrain, 'forest')).toContain('UAV finds 65%');
  });
});
