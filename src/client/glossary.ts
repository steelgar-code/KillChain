/**
 * The glossary under Menu (DESIGN.md 6.17): every game unit, enemy unit and
 * terrain with what it does, and its numbers as short facts. All numbers come
 * from the rules, so the glossary follows every change of them.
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
import { enemyKindName, pct, plural, terrainName, unitKindName } from './text.ts';

/** One number of an entry: `Reach` `4 hexes`. */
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
  readonly terrainNotes: readonly string[];
}

const fact = (label: string, value: string | number): Fact => ({ label, value: String(value) });
const hexes = (n: number): string => plural(n, 'hex', 'hexes');
const turns = (n: number): string => plural(n, 'turn');

function ownEntries(rules: PlayerRules): GlossaryEntry<OwnId>[] {
  const { fpv, recon, outpost } = rules.units;
  const { logistics: l, economy: e, sensors } = rules;
  const sp = fpv.streakProtection;
  const overrun = 'Destroyed when a ground enemy unit enters its hex.';
  return [
    {
      id: 'fpv',
      name: unitKindName('fpv', rules),
      text: `Strikes any spotted enemy unit in reach: select the spot, choose a target with its hit chance, then press STRIKE. Each strike uses one drone; trucks bring more. After ${plural(sp.duds, 'miss', 'misses')} in a row a spot gets +${pct(sp.bonus)} until it hits. ${overrun}`,
      facts: [
        fact('Cost', `${fpv.cost} supply`),
        fact('Reach', hexes(fpv.range)),
        fact('Hit chance', pct(fpv.hitChance)),
        fact('When jammed', pct(fpv.jammedHitChance)),
        fact('Strikes', `${fpv.launchesPerTurn} a turn`),
        fact('Drones', `${fpv.startStock} at first, up to ${fpv.maxStock}`),
      ],
    },
    {
      id: 'recon',
      name: unitKindName('recon', rules),
      text: `Its UAV spots enemy units below it. Plan mission takes up to ${recon.missionPoints} points: the UAV flies to the next one every turn and starts again after each recharge. It stays over enemy units it sees until they are gone, unless it is set to Fly through. Go to spot sends it anywhere in reach. If it is shot down, a new one is ordered by itself and waits for your order to launch. ${overrun}`,
      facts: [
        fact('Cost', `${recon.cost} supply`),
        fact('Reach', hexes(recon.uavRange)),
        fact('Watches', `${hexes(recon.loiterRadius)} around it`),
        fact('Flies', turns(recon.flightTurns)),
        fact('Recharges', turns(recon.rechargeTurns)),
        fact('New UAV', `${plural(recon.replacementCrates, 'crate')} by truck`),
      ],
    },
    {
      id: 'outpost',
      name: 'Outpost',
      text: `Always sees the hexes next to it. A new one is on Hold fire: hidden, it only watches and stops nobody. Switch Hold fire off and it pins the enemy units next to it and shoots at them, but it is revealed, and they shoot back. A hidden one can open with a surprise attack, once: select the enemy unit next to it. A revealed one hides again only by moving. It heals between waves.`,
      facts: [
        fact('Cost', `${outpost.cost} supply`),
        fact('Health', outpost.maxHp),
        fact('Hit chance', pct(outpost.hitChance)),
        fact('Against armor', pct(outpost.armoredHitChance)),
        fact('Surprise attack', `+${pct(outpost.surpriseBonus)}`),
        fact('Sees', `${hexes(sensors.groundRange)} around it`),
      ],
    },
    {
      id: 'truck',
      name: 'Truck',
      text: 'The only way drones and new UAVs reach your units. Idle trucks leave on their own: units with a priority star first, then the emptiest FPV spots. They drive around enemy units you can see; a hidden one on the road destroys the truck and its cargo.',
      facts: [
        fact('Cost', `${l.truckCost} supply`),
        fact('Carries', plural(l.truckCapacity, 'crate')),
        fact('One crate', `${plural(l.dronesPerCrate, 'drone')}, ${l.crateCost} supply`),
        fact('Speed', `${plural(l.truckMovePoints, 'move point')} a turn`),
        fact('Fleet', `up to ${l.maxFleet}`),
      ],
    },
    {
      id: 'warehouse',
      name: 'Warehouse',
      text: 'Holds your supply; trucks load here and new units set off from here. Every enemy unit that reaches it costs one hit, and without hits left the game is lost. It sees like an outpost but does not shoot.',
      facts: [
        fact('Hits', e.warehouseHits),
        fact('Supply', `up to ${e.supplyCap}`),
        fact('Income', `+${e.incomePerTurn} a turn`),
        fact('Wave cleared', `+${e.waveBonus}`),
      ],
    },
  ];
}

const MOVES: Readonly<Record<EnemyDef['movement'], string>> = {
  foot: 'on foot',
  vehicle: 'as a vehicle',
  air: 'through the air',
};

function enemyEntry(def: EnemyDef, rules: PlayerRules): GlossaryEntry<EnemyKind> {
  const text = [def.description];
  if (def.armored) {
    text.push(`Outposts hit it only ${pct(rules.units.outpost.armoredHitChance)} of the time.`);
  }
  if (def.movement === 'air') {
    text.push('Outposts never fire at it; only an FPV strike stops it.');
  } else if (def.avoidsRevealedOutposts) {
    text.push('Goes around revealed outposts.');
  }
  if (def.support) text.push('Leaves when only support units are left.');
  const facts = [
    fact('Health', def.maxHp),
    fact('Speed', `${plural(def.movePoints, 'move point')} a turn`),
    fact('Moves', MOVES[def.movement]),
  ];
  if (def.damage > 0) {
    facts.push(fact('Against outposts', `${pct(def.hitChance)} for ${def.damage} damage`));
  }
  if (def.antiAir) {
    facts.push(
      fact('Against UAVs', `${pct(def.antiAir.chance)} within ${hexes(def.antiAir.range)}`),
    );
  }
  if (def.jammer) {
    facts.push(
      fact('Jams', `within ${hexes(def.jammer.range)}`),
      fact('FPV hit chance', pct(rules.units.fpv.jammedHitChance)),
    );
  }
  if (def.revealer) facts.push(fact('Reveals', `within ${hexes(def.revealer.radius)}`));
  return {
    id: def.kind,
    name: enemyKindName(def.kind, rules),
    letter: def.letter,
    text: text.join(' '),
    facts,
  };
}

/** What each terrain means for the player, besides its numbers. */
const TERRAIN_TEXT: Readonly<Record<TerrainId, string>> = {
  field: 'Quick to cross for everyone, with nowhere to hide.',
  forest: 'Hides enemy units best and slows vehicles, your trucks too.',
  ruins: 'Hides enemy units from UAVs and slows vehicles a little.',
  village: 'Hides enemy units from UAVs a little. No other effect.',
  ford: 'The only way across the river on the ground. It slows everyone.',
  river:
    'No unit on the ground can cross it or stand on it. UAVs, FPV drones and scout drones fly over it.',
};

function terrainEntry(id: TerrainId, rules: PlayerRules): GlossaryEntry<TerrainId> {
  const t = rules.terrain[id];
  const liked = rules.enemies.infantry.terrainPreference?.preferred.includes(id) === true;
  const cost = (n: number | null): string => (n === null ? 'no way' : plural(n, 'move point'));
  return {
    id,
    name: terrainName(id, rules),
    text: `${TERRAIN_TEXT[id]}${liked ? ' Infantry prefers to walk here.' : ''}`,
    facts: t.passable
      ? [
          fact('On foot', cost(t.moveCost.foot)),
          fact('Vehicles, trucks', cost(t.moveCost.vehicle)),
          fact('UAV spots', pct(t.uavSpotChance)),
          fact(`Outpost at ${hexes(rules.sensors.groundRange)}`, pct(t.groundSpotChance)),
          fact('Your units here', t.buildable ? 'yes' : 'no'),
        ]
      : [
          fact('On foot', cost(null)),
          fact('Vehicles, trucks', cost(null)),
          fact('Your units here', 'no'),
        ],
  };
}

/** The whole glossary; `kinds` are the enemy kinds the waves can bring. */
export function glossary(rules: PlayerRules, kinds: ReadonlySet<EnemyKind>): Glossary {
  const { sensors } = rules;
  return {
    own: ownEntries(rules),
    enemies: Object.values(rules.enemies)
      .filter((d) => kinds.has(d.kind))
      .map((d) => enemyEntry(d, rules)),
    terrain: TERRAIN_IDS.map((id) => terrainEntry(id, rules)),
    terrainNotes: [
      `Spotting is rolled every turn for each UAV and outpost that covers the hex. Enemy units ${sensors.groundSureRange === 1 ? 'next to' : `within ${hexes(sensors.groundSureRange)} of`} an outpost or the warehouse are always seen.`,
      `Near an ${enemyKindName('ew', rules)} every rolled chance drops to ${pct(sensors.jammedDetectionMultiplier)} of its value.`,
      'Terrain does not change hit chances and does not protect your own game units.',
    ],
  };
}
