/**
 * The glossary under Menu (DESIGN.md 6.17): every game unit, enemy unit and
 * terrain with a short text and its numbers on small plates (the owner's copy,
 * DESIGN.md 6.18). All numbers come from the rules, so the glossary follows
 * every change of them.
 *
 * @module
 */
import {
  TERRAIN_IDS,
  type EnemyDef,
  type EnemyKind,
  type PlayerRules,
  type TerrainId,
} from '../core/index.ts';
import { pct, txt, type HelpItem } from './i18n/index.ts';
import type { IconName } from './ui/icons.ts';
import { enemyKindName, enemyLetter, terrainName, unitKindName } from './text.ts';

/** One plate of an entry: `Reach` `4`; the label is empty where the value says it all. */
export interface Fact {
  readonly label: string;
  readonly value: string;
  /** Icon of a terrain effect, the same as in the terrain popup. */
  readonly icon?: IconName;
}

/** One entry of the glossary. */
export interface GlossaryEntry<Id extends string = string> {
  readonly id: Id;
  readonly name: string;
  /** Letter of an enemy unit on the map. */
  readonly letter?: string;
  readonly text: string;
  readonly facts: readonly Fact[];
}

/** What the player has on the map. */
export type OwnId = 'fpv' | 'recon' | 'outpost' | 'truck' | 'warehouse';

/** The glossary's three lists. */
export interface Glossary {
  readonly own: readonly GlossaryEntry<OwnId>[];
  /** What experience changes (DESIGN.md 6.32). */
  readonly ownNotes: readonly HelpItem[];
  readonly enemies: readonly GlossaryEntry<EnemyKind>[];
  readonly terrain: readonly GlossaryEntry<TerrainId>[];
  /** What holds for every terrain. */
  readonly terrainNotes: readonly HelpItem[];
}

const fact = (label: string, value: string | number, icon?: IconName): Fact => ({
  label,
  value: String(value),
  ...(icon ? { icon } : {}),
});

function ownEntries(rules: PlayerRules): GlossaryEntry<OwnId>[] {
  const { fpv, recon, outpost } = rules.units;
  const { logistics: l, economy: e, sensors } = rules;
  const { own, fact: f } = txt.glossary;
  return [
    {
      id: 'fpv',
      name: unitKindName('fpv'),
      text: own.fpv(rules),
      facts: [
        fact(f.cost, fpv.cost),
        fact(f.reach, fpv.range),
        fact(f.hit, f.hitJammed(fpv.hitChance, fpv.jammedHitChance)),
        fact('', f.perTurn(fpv.launchesPerTurn)),
        fact(f.drones, `${fpv.startStock}/${fpv.maxStock}`),
      ],
    },
    {
      id: 'recon',
      name: unitKindName('recon'),
      text: own.recon(rules),
      facts: [
        fact(f.cost, recon.cost),
        fact(f.reach, recon.uavRange),
        fact(f.vision, recon.loiterRadius),
        fact(f.flies, f.turnsShort(recon.flightTurns)),
        fact(f.recharge, f.turnsShort(recon.rechargeTurns)),
        fact(f.newUav, f.crates(recon.replacementCrates)),
      ],
    },
    {
      id: 'outpost',
      name: txt.names.unit.outpost,
      text: own.outpost(rules),
      facts: [
        fact(f.cost, outpost.cost),
        fact(f.hp, outpost.maxHp),
        fact(f.hit, f.hitArmor(outpost.hitChance, outpost.armoredHitChance)),
        fact(f.surprise, `+${pct(outpost.surpriseBonus)}`),
        fact(f.vision, sensors.groundRange),
      ],
    },
    {
      id: 'truck',
      name: txt.names.truck,
      text: own.truck(rules),
      facts: [
        fact(f.cost, l.truckCost),
        fact(f.cargo, f.crates(l.truckCapacity)),
        fact(f.oneCrate, f.supply(l.crateCost)),
        fact(f.speed, l.truckMovePoints),
        fact(f.max, l.maxFleet),
      ],
    },
    {
      id: 'warehouse',
      name: txt.names.warehouse,
      text: own.warehouse(rules),
      facts: [
        fact(f.hits, e.warehouseHits),
        fact(f.max, f.supply(e.supplyCap)),
        fact('', f.perTurn(`+${e.incomePerTurn}`)),
        ...(e.restock ? [] : [fact('', f.perWave(`+${e.waveBonus}`))]),
      ],
    },
  ];
}

/** What an enemy kind does: its glossary text, and its introduction on the wave card. */
export function enemyText(kind: EnemyKind, rules: PlayerRules): string {
  const def = rules.enemies[kind];
  const { goal } = def;
  const say = txt.glossary.enemy;
  switch (kind) {
    case 'infantry':
      return say.infantry(goal.kind === 'warehouse' && goal.lockOn ? goal.lockOn.range : 1);
    case 'raider':
      return say.raider('range' in goal ? goal.range : 0);
    case 'aa':
      return say.aa(def.antiAir?.range ?? 0);
    case 'ew':
      return say.ew(def.jammer?.range ?? 0);
    case 'scout':
      return say.scout(def.revealer?.radius ?? 0);
    case 'armor':
    case 'sapper':
      return say[kind]();
  }
}

function enemyEntry(def: EnemyDef, rules: PlayerRules): GlossaryEntry<EnemyKind> {
  const f = txt.glossary.fact;
  const facts = [
    fact(f.hp, def.maxHp),
    fact(f.speed, def.movePoints),
    fact('', f.moves[def.movement]),
  ];
  if (def.damage > 0) facts.push(fact(f.outpostDamage, `${def.damage} (${pct(def.hitChance)})`));
  if (def.antiAir) facts.push(fact('', f.againstUav(def.antiAir.chance, def.antiAir.range)));
  if (def.jammer) {
    facts.push(fact(f.jam, f.jamValue(def.jammer.range, rules.units.fpv.jammedHitChance)));
  }
  if (def.revealer) facts.push(fact(f.reveals, f.range(def.revealer.radius)));
  return {
    id: def.kind,
    name: enemyKindName(def.kind),
    letter: enemyLetter(def.kind),
    text: enemyText(def.kind, rules),
    facts,
  };
}

function terrainEntry(id: TerrainId, rules: PlayerRules): GlossaryEntry<TerrainId> {
  const def = rules.terrain[id];
  const { fact: f, terrain, infantryLikes } = txt.glossary;
  const liked = rules.enemies.infantry.terrainPreference?.preferred.includes(id) === true;
  const { foot, vehicle } = def.moveCost;
  const facts: Fact[] = [];
  if (foot !== null) facts.push(fact(f.foot, f.move(foot), 'walk'));
  if (vehicle !== null) facts.push(fact(f.vehicles, f.move(vehicle), 'truck'));
  if (def.passable) {
    facts.push(
      fact(f.uavSpots, pct(def.spot.quiet.uav), 'uav'),
      fact(f.outpostSpots, f.nearFar(def.spot.quiet.near, def.spot.quiet.far), 'eye'),
      fact(f.droneFinds, f.search(def.spot.quiet.scout, def.spot.quiet.scoutMarked), 'search'),
    );
    if (def.cover > 0) facts.push(fact(f.cover, f.points(def.cover), 'shield'));
  } else {
    facts.push(fact('', f.noCrossing, 'cancel'));
  }
  if (!def.buildable) facts.push(fact('', f.noBuilding));
  return {
    id,
    name: terrainName(id),
    text: `${terrain[id]}${liked ? ` ${infantryLikes}` : ''}`,
    facts,
  };
}

/** The whole glossary; `kinds` are the enemy kinds the waves can bring. */
export function glossary(rules: PlayerRules, kinds: ReadonlySet<EnemyKind>): Glossary {
  const { sensors } = rules;
  return {
    own: ownEntries(rules),
    ownNotes: txt.glossary.ranks(rules.experience),
    enemies: Object.values(rules.enemies)
      .filter((d) => kinds.has(d.kind))
      .map((d) => enemyEntry(d, rules)),
    terrain: TERRAIN_IDS.map((id) => terrainEntry(id, rules)),
    terrainNotes: txt.glossary.notes(
      sensors.jammedDetectionMultiplier,
      Math.round(1 / sensors.watchedLossMultiplier),
    ),
  };
}
