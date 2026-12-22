/** The glossary: complete, and every number taken from the rules. */
import { describe, expect, it } from 'vitest';
import { ENEMY_KINDS, TERRAIN_IDS, kindsIn, view, newGame } from '../../src/core/index.ts';
import { TERRAIN, UNITS, WAVES } from '../../src/data/index.ts';
import { glossary, type GlossaryEntry } from '../../src/client/glossary.ts';

const RULES = view(newGame('glossary')).rules;
const all = glossary(RULES, new Set(ENEMY_KINDS));

function facts(list: readonly GlossaryEntry[], id: string): Record<string, string> {
  const e = list.find((x) => x.id === id);
  if (!e) throw new Error(`no entry ${id}`);
  return Object.fromEntries(e.facts.map((f) => [f.label, f.value]));
}

describe('the glossary (DESIGN.md 6.17)', () => {
  it('has every game unit, enemy kind and terrain, with a text and facts', () => {
    expect(all.own.map((e) => e.id)).toEqual([...Object.keys(UNITS), 'truck', 'warehouse']);
    expect(all.enemies.map((e) => e.id).sort()).toEqual([...ENEMY_KINDS].sort());
    expect(all.terrain.map((e) => e.id)).toEqual(TERRAIN_IDS);
    for (const e of [...all.own, ...all.enemies, ...all.terrain]) {
      const words = [e.name, e.text, ...e.facts.flatMap((f) => [f.label, f.value])].join(' ');
      expect(e.text.length, e.id).toBeGreaterThan(20);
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
    expect(facts(all.own, 'fpv')).toMatchObject({
      Cost: '8 supply',
      Reach: '4 hexes',
      'Hit chance': '75%',
      'When jammed': '40%',
    });
    expect(facts(all.own, 'recon')).toMatchObject({ Reach: '6 hexes', Flies: '6 turns' });
    expect(facts(all.own, 'outpost')).toMatchObject({ Health: '2', 'Against armor': '30%' });
    expect(facts(all.own, 'truck')).toMatchObject({ Carries: '2 crates', Fleet: 'up to 4' });
    expect(facts(all.own, 'warehouse')).toMatchObject({ Hits: '3', Income: '+5 a turn' });
  });

  it('gives the numbers of the enemy units', () => {
    expect(facts(all.enemies, 'armor')).toMatchObject({
      Health: '3',
      Moves: 'as a vehicle',
      'Against outposts': '65% for 2 damage',
    });
    expect(facts(all.enemies, 'aa')).toMatchObject({ 'Against UAVs': '30% within 3 hexes' });
    expect(facts(all.enemies, 'ew')).toMatchObject({ Jams: 'within 3 hexes' });
    expect(facts(all.enemies, 'scout')).not.toHaveProperty('Against outposts');
  });

  it('gives the effects of each terrain, and follows the rules', () => {
    expect(facts(all.terrain, 'forest')).toEqual({
      'On foot': '1 move point',
      'Vehicles, trucks': '2 move points',
      'UAV spots': '40%',
      'Outpost at 2 hexes': '30%',
      'Your units here': 'yes',
    });
    expect(facts(all.terrain, 'river')).toEqual({
      'On foot': 'no way',
      'Vehicles, trucks': 'no way',
      'Your units here': 'no',
    });
    const liked = all.terrain.filter((e) => e.text.includes('Infantry prefers')).map((e) => e.id);
    expect(liked).toEqual(['forest', 'ruins']);
    const forest = { ...TERRAIN.forest, uavSpotChance: 0.55 };
    const changed = glossary(
      { ...RULES, terrain: { ...RULES.terrain, forest } },
      new Set(ENEMY_KINDS),
    );
    expect(facts(changed.terrain, 'forest')).toMatchObject({ 'UAV spots': '55%' });
  });
});
