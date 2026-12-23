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
import { enemyKindName, pct, plural, terrainName, unitKindName, type HelpItem } from './text.ts';

/** One plate of an entry: `Reach` `4`; the label is empty where the value says it all. */
export interface Fact {
  readonly label: string;
  readonly value: string;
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
  readonly enemies: readonly GlossaryEntry<EnemyKind>[];
  readonly terrain: readonly GlossaryEntry<TerrainId>[];
  /** What holds for every terrain. */
  readonly terrainNotes: readonly HelpItem[];
}

const fact = (label: string, value: string | number): Fact => ({ label, value: String(value) });
const hexes = (n: number): string => plural(n, 'hex', 'hexes');

function ownEntries(rules: PlayerRules): GlossaryEntry<OwnId>[] {
  const { fpv, recon, outpost } = rules.units;
  const { logistics: l, economy: e, sensors } = rules;
  const sp = fpv.streakProtection;
  return [
    {
      id: 'fpv',
      name: unitKindName('fpv', rules),
      text: `Strikes any spotted target in range. Uses 1 drone per shot. After ${plural(sp.duds, 'miss', 'misses')} in a row, gets **+${pct(sp.bonus)} hit chance** until it hits. Destroyed if overrun.`,
      facts: [
        fact('Cost', fpv.cost),
        fact('Reach', fpv.range),
        fact('Hit', `${pct(fpv.hitChance)} (${pct(fpv.jammedHitChance)} jammed)`),
        fact('', `${fpv.launchesPerTurn}/turn`),
        fact('Drones', `${fpv.startStock}/${fpv.maxStock}`),
      ],
    },
    {
      id: 'recon',
      name: unitKindName('recon', rules),
      text: `Launches a UAV to reveal enemies. Flies a route (up to ${plural(recon.missionPoints, 'point')}) and pauses over contacts unless set to *Fly through*. Use *Go to spot* for quick detours. Auto-reorders if shot down. Destroyed if overrun.`,
      facts: [
        fact('Cost', recon.cost),
        fact('Reach', recon.uavRange),
        fact('Vision', recon.loiterRadius),
        fact('Flies', `${recon.flightTurns}t`),
        fact('Recharge', `${recon.rechargeTurns}t`),
        fact('New UAV:', plural(recon.replacementCrates, 'crate')),
      ],
    },
    {
      id: 'outpost',
      name: 'Outpost',
      text: `Blocks and pins adjacent enemies. Starts hidden on *Hold fire*: switch it off to shoot and pin, revealing it. Hidden outposts get one **surprise attack** (+${pct(outpost.surpriseBonus)} hit). Moving hides it again. Heals between waves.`,
      facts: [
        fact('Cost', outpost.cost),
        fact('HP', outpost.maxHp),
        fact('Hit', `${pct(outpost.hitChance)} (${pct(outpost.armoredHitChance)} armor)`),
        fact('Surprise', `+${pct(outpost.surpriseBonus)}`),
        fact('Vision', sensors.groundRange),
      ],
    },
    {
      id: 'truck',
      name: 'Truck',
      text: 'Delivers drones and replacement UAVs automatically (priority stars first, then emptiest FPVs). Routes around spotted enemies; destroyed if ambushed.',
      facts: [
        fact('Cost', l.truckCost),
        fact('Cargo', plural(l.truckCapacity, 'crate')),
        fact('1 crate =', `${l.crateCost} supply`),
        fact('Speed', l.truckMovePoints),
        fact('Max', l.maxFleet),
      ],
    },
    {
      id: 'warehouse',
      name: 'Warehouse',
      text: `Stores supply and dispatches trucks and new units. Sees like an outpost, does not shoot. **${plural(e.warehouseHits, 'hit')} = defeat.**`,
      facts: [
        fact('Hits', e.warehouseHits),
        fact('Max', `${e.supplyCap} supply`),
        fact('', `+${e.incomePerTurn}/turn`),
        fact('', `+${e.waveBonus}/wave`),
      ],
    },
  ];
}

const MOVES: Readonly<Record<EnemyDef['movement'], string>> = {
  foot: 'Foot',
  vehicle: 'Vehicle',
  air: 'Air',
};

/** What an enemy kind does: its glossary text, and its introduction on the wave card. */
export function enemyText(kind: EnemyKind, rules: PlayerRules): string {
  const def = rules.enemies[kind];
  const { goal } = def;
  const reach = 'range' in goal ? hexes(goal.range) : '';
  switch (kind) {
    case 'infantry': {
      const near = goal.kind === 'warehouse' && goal.lockOn ? hexes(goal.lockOn.range) : '1 hex';
      return `Slow. Uses forest/ruins to slip past outposts toward your warehouse or nearby FPVs/wings (within ${near}).`;
    }
    case 'raider':
      return `Fast. Avoids revealed outposts and hunts FPVs, wings, and trucks within ${reach}.`;
    case 'armor':
      return 'Tough. Hunts revealed outposts directly. Outposts rarely hit it.';
    case 'aa':
      return `Escorts infantry or armor. Shoots at UAVs within ${hexes(def.antiAir?.range ?? 0)}. Withdraws when no fighters are left.`;
    case 'ew':
      return `Escorts infantry or armor. Jams FPVs and hides enemies within ${hexes(def.jammer?.range ?? 0)}. Withdraws when no fighters are left.`;
    case 'scout':
      return `Flies over your base to reveal outposts within ${hexes(def.revealer?.radius ?? 0)}, then leaves. Harmless; only FPVs can stop it.`;
    case 'sapper':
      return 'Slow. Mines hexes your trucks used, then heads for the warehouse.';
  }
}

function enemyEntry(def: EnemyDef, rules: PlayerRules): GlossaryEntry<EnemyKind> {
  const facts = [
    fact('HP', def.maxHp),
    fact('Speed', def.movePoints),
    fact('', MOVES[def.movement]),
  ];
  if (def.damage > 0) facts.push(fact('Outpost dmg:', `${def.damage} (${pct(def.hitChance)})`));
  if (def.antiAir) {
    facts.push(fact('', `${pct(def.antiAir.chance)} vs UAV (${hexes(def.antiAir.range)})`));
  }
  if (def.jammer) {
    const jammed = pct(rules.units.fpv.jammedHitChance);
    facts.push(fact('Jam', `${hexes(def.jammer.range)} (FPV ${jammed})`));
  }
  if (def.revealer) facts.push(fact('Reveals outposts', `(${hexes(def.revealer.radius)})`));
  return {
    id: def.kind,
    name: enemyKindName(def.kind, rules),
    letter: def.letter,
    text: enemyText(def.kind, rules),
    facts,
  };
}

/** What each terrain means for the player, besides its numbers. */
const TERRAIN_TEXT: Readonly<Record<TerrainId, string>> = {
  field: 'Fast to cross. Nowhere to hide.',
  forest: 'Best cover for enemies. Slows vehicles and your trucks.',
  ruins: 'Some cover from UAVs. Slows vehicles and your trucks a little.',
  village: 'A little cover from UAVs. No other effect.',
  ford: 'The only way across the river on the ground. Slows everyone.',
  river: 'Blocks all ground units. Drones and UAVs fly over it.',
};

function terrainEntry(id: TerrainId, rules: PlayerRules): GlossaryEntry<TerrainId> {
  const t = rules.terrain[id];
  const liked = rules.enemies.infantry.terrainPreference?.preferred.includes(id) === true;
  const { foot, vehicle } = t.moveCost;
  const facts: Fact[] = [];
  if (foot !== null) facts.push(fact('Foot:', `${foot} move`));
  if (vehicle !== null) facts.push(fact('Vehicles:', `${vehicle} move`));
  if (t.passable) {
    facts.push(
      fact('UAV spots', pct(t.uavSpotChance)),
      fact('Outpost spots', `${pct(t.groundSpotChance)} (${hexes(rules.sensors.groundRange)})`),
    );
  } else {
    facts.push(fact('', 'No crossing'));
  }
  if (!t.buildable) facts.push(fact('', 'No building'));
  return {
    id,
    name: terrainName(id, rules),
    text: `${TERRAIN_TEXT[id]}${liked ? ' Infantry prefers it.' : ''}`,
    facts,
  };
}

/** The whole glossary; `kinds` are the enemy kinds the waves can bring. */
export function glossary(rules: PlayerRules, kinds: ReadonlySet<EnemyKind>): Glossary {
  const { sensors } = rules;
  const near =
    sensors.groundSureRange === 1 ? 'next to' : `within ${hexes(sensors.groundSureRange)} of`;
  return {
    own: ownEntries(rules),
    enemies: Object.values(rules.enemies)
      .filter((d) => kinds.has(d.kind))
      .map((d) => enemyEntry(d, rules)),
    terrain: TERRAIN_IDS.map((id) => terrainEntry(id, rules)),
    terrainNotes: [
      {
        term: 'Spotting',
        text: `Rolled every turn. Enemies ${near} an outpost/warehouse are always seen.`,
      },
      {
        term: enemyKindName('ew', rules),
        text: `Nearby, spot chances drop to ${pct(sensors.jammedDetectionMultiplier)} of normal.`,
      },
      { term: 'Your units', text: 'Terrain gives them no cover and does not change hit chances.' },
    ],
  };
}
