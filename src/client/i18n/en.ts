/**
 * English: every player-facing text of the client. Its type, {@link Texts}, is
 * what every other language must have, so a missing or misspelled entry in
 * another file is a compile error.
 *
 * A sentence with values is a function of them, so every language chooses its
 * own word order; no sentence is put together from parts outside this file.
 * Numbers in descriptions come from the rules, so they follow balance changes.
 * Texts of How to play and the glossary carry light markup (see `HelpItem`).
 *
 * @module
 */
import type {
  AttackPlan,
  EnemyKind,
  EventOfType,
  GameMode,
  MapSizeId,
  PlayerRules,
  RejectReason,
  TerrainId,
  UnitKind,
  UnitRank,
} from '../../core/index.ts';
import type { SectorId } from '../../core/index.ts';
import { article, capitalize, inSentence, pct, plural } from './format.ts';
import type {
  Briefing,
  EventTexts,
  HelpItem,
  HelpSection,
  QuestionText,
  RuleTopic,
  TextContext,
} from './types.ts';

/** Ranks of game units (DESIGN.md 6.32). */
const rankNames = {
  newbie: 'Newbie',
  trained: 'Trained',
  veteran: 'Veteran',
  elite: 'Elite',
} satisfies Readonly<Record<UnitRank, string>>;

const hexes = (n: number): string => plural(n, 'hex', 'hexes');
const turns = (n: number): string => plural(n, 'turn');
const misses = (n: number): string => plural(n, 'miss', 'misses');
const crates = (n: number): string => plural(n, 'crate');
const enemyUnits = (n: number): string => plural(n, 'enemy unit');

/** ` 2 crates lost.` after a lost truck, or nothing. */
const cargoLost = (n: number): string => (n > 0 ? ` ${crates(n)} lost.` : '');

/** Name of the enemy unit an order to follow is about (inside a sentence). */
const followed = (order: EventOfType<'uavOrderPlaced'>['order'], c: TextContext): string =>
  order.kind === 'follow' ? inSentence(c.enemy(order.enemyKind)) : '';

const events: EventTexts = {
  unitPlaced: (e, c) => `${c.unitKind(e.unitKind)} placed (−${e.cost} supply).`,
  placementCancelled: (e, c) =>
    `${c.unitKind(e.unitKind)} placement cancelled (+${e.refund} supply).`,
  unitOrdered: (e, c) =>
    e.order === 'place'
      ? `${c.unit(e.unitId)} will deploy to its new hex.`
      : e.order === 'move'
        ? `${c.unit(e.unitId)} ordered to move.`
        : `${c.unit(e.unitId)} will return to base when the wave starts.`,
  unitOrderCancelled: (e, c) => `Order of ${c.unit(e.unitId)} cancelled.`,
  deploymentBegun: (e, c) =>
    e.packing
      ? `${c.unit(e.unitId)} packing up.`
      : `${c.unit(e.unitId)} sets off from the warehouse.`,
  unitArrived: (e, c) => `${c.unit(e.unitId)} reached its hex: digging in.`,
  unitReady: (e, c) => `${c.unit(e.unitId)} ready.`,
  unitReturned: (e, c) =>
    `${c.unit(e.unitId)} back at the warehouse (+${e.refund} supply refunded).`,
  unitBlocked: (e, c) => `${c.unit(e.unitId)} has no safe route and waits.`,
  unitAmbushed: (e, c) =>
    `${c.unit(e.unitId)} ambushed on the way by a hidden ${inSentence(c.enemy(e.enemyKind))}!`,
  unitMined: (e, c) => `${c.unit(e.unitId)} hit a hidden mine on the way!`,
  waveStarted: (e) => `Wave ${e.wave} begins.`,
  strike: (e, c) => {
    const name = inSentence(c.enemy(e.enemyKind));
    const who = c.unit(e.unitId);
    if (e.outcome === 'kill') return `${who} hit the ${name}: destroyed (${pct(e.chance)}).`;
    if (e.outcome === 'hit') return `${who} hit the ${name} (${pct(e.chance)}).`;
    return e.possibleJamming
      ? `${who} lost its signal: possible jamming nearby.`
      : `${who} missed the ${name} (${pct(e.chance)}).`;
  },
  fpvScouted: (e, c) =>
    e.found === 0
      ? `${c.unit(e.unitId)} searched: nothing found.`
      : `${c.unit(e.unitId)} searched: ${plural(e.found, 'enemy unit')} found.`,
  uavOrderPlaced: (e, c) => {
    const when = c.planning ? 'when the wave starts' : 'at End turn';
    const what = {
      mission: 'will launch its UAV on the mission',
      launch: 'will launch its UAV',
      retask: 'will move its UAV',
      follow: `will follow the ${followed(e.order, c)} with its UAV`,
      recall: 'will recall its UAV',
    }[e.order.kind];
    return `${c.unit(e.unitId)} ${what} ${when} (planned).`;
  },
  uavOrderCancelled: (e, c) => `UAV order of ${c.unit(e.unitId)} cancelled.`,
  uavLaunched: (e, c) => `${c.unit(e.unitId)} launched its UAV.`,
  uavRetasked: (e, c) => `UAV of ${c.unit(e.unitId)} moved to its new spot.`,
  uavRecalled: (e, c) =>
    e.rechargeTurns > 0
      ? `UAV of ${c.unit(e.unitId)} recalled: recharging ${turns(e.rechargeTurns)}.`
      : `UAV of ${c.unit(e.unitId)} recalled.`,
  uavOrdered: (e, c) =>
    e.auto
      ? `New UAV ordered automatically for ${c.unit(e.unitId)}: a truck will bring it.`
      : `Replacement UAV ordered for ${c.unit(e.unitId)}: a truck will bring it.`,
  missionChanged: (e, c) =>
    e.points === 0
      ? `Mission of ${c.unit(e.unitId)} cleared.`
      : `Mission of ${c.unit(e.unitId)}: ${plural(e.points, 'point')}.`,
  missionHoldToggled: (e, c) =>
    e.hold
      ? `UAV of ${c.unit(e.unitId)} will stay: mission on hold.`
      : `UAV of ${c.unit(e.unitId)} will continue its route.`,
  autoLaunchSet: (e, c) =>
    e.cause === 'recall' && !e.autoLaunch
      ? `${c.unit(e.unitId)}: after the recall the UAV waits for your order.`
      : `${c.unit(e.unitId)}: a ready UAV ${e.autoLaunch ? 'launches by itself' : 'waits for your order'}.`,
  watchContactsToggled: (e, c) =>
    `UAV of ${c.unit(e.unitId)} will ${e.watchContacts ? 'follow enemy units it finds' : 'fly through on contact'}.`,
  uavFollowing: (e, c) => {
    const enemy = inSentence(c.enemy(e.enemyKind));
    return e.again
      ? `UAV of ${c.unit(e.unitId)} found the ${enemy} again.`
      : `UAV of ${c.unit(e.unitId)} follows ${article(enemy)}.`;
  },
  uavTargetLost: (e, c) =>
    `Target lost: ${inSentence(c.enemy(e.enemyKind))}. UAV of ${c.unit(e.unitId)} searches there for one more turn.`,
  uavFollowEnded: (e, c) => {
    const enemy = c.enemy(e.enemyKind);
    const why = { gone: 'is gone', lost: 'not found', outOfReach: 'out of reach' }[e.cause];
    const next = e.mission ? 'returns to its mission' : 'stays where it is';
    return `${enemy} ${why}: UAV of ${c.unit(e.unitId)} ${next}.`;
  },
  holdFireToggled: (e, c) =>
    `${c.unit(e.unitId)} ${e.holdFire ? 'holds fire' : 'is cleared to fire'}.`,
  priorityToggled: (e, c) =>
    e.priority
      ? `${c.unit(e.unitId)} now has truck priority.`
      : `${c.unit(e.unitId)} no longer has truck priority.`,
  holdConvoyToggled: (e) =>
    e.holdConvoy ? 'Convoys on hold: no new truck dispatches.' : 'Convoys resume.',
  truckBought: (e, c) =>
    e.truckId === null
      ? `Truck bought (−${e.cost} supply): it joins the fleet next turn.`
      : `${c.truck(e.truckId)} bought (−${e.cost} supply) and ready.`,
  truckRecalled: (e, c) => `${c.truck(e.truckId)} recalled.`,
  uavOrderWaiting: (e, c) =>
    `New UAV for ${c.unit(e.unitId)} waits for supply: a truck loads it at ${e.cost}.`,
  turnStarted: (e) => `Turn ${e.turn}`,
  uavDown: (e, c) => `AA fire shot down the UAV of ${c.unit(e.unitId)}.`,
  uavLanded: (e, c) =>
    `UAV of ${c.unit(e.unitId)} out of battery: recharging ${turns(e.rechargeTurns)}.`,
  uavCrashed: (e, c) => `UAV of ${c.unit(e.unitId)} lost in a landing accident.`,
  unitPromoted: (e, c) => `${c.unit(e.unitId)}: new rank, ${rankNames[e.rank]}.`,
  uavReady: (e, c) => `UAV of ${c.unit(e.unitId)} ready to launch.`,
  enemySpotted: (e, c) => `${c.enemy(e.enemyKind)} spotted.`,
  enemyKilled: (e, c) => `Outpost killed the ${inSentence(c.enemy(e.enemyKind))}.`,
  outpostBumped: (e, c) =>
    `${capitalize(article(inSentence(c.enemy(e.enemyKind))))} stumbled onto ${c.unit(e.unitId)}!`,
  outpostRevealed: (e, c) =>
    e.cause === 'scouted'
      ? `A scout drone spotted ${c.unit(e.unitId)}: its position is revealed.`
      : `${c.unit(e.unitId)} opened fire: position revealed.`,
  outpostFired: (e, c) => {
    const result = { kill: 'destroyed', hit: 'hit', miss: 'missed' }[e.outcome];
    return `${c.unit(e.unitId)}, surprise attack on the ${inSentence(c.enemy(e.enemyKind))} (${pct(e.chance)}): ${result}.`;
  },
  outpostDamaged: (e, c) =>
    `${c.unit(e.unitId)} hit by ${article(inSentence(c.enemy(e.enemyKind)))} (${pct(e.chance)}): ${e.hp} HP left.`,
  outpostMissed: (e, c) => `${c.enemy(e.enemyKind)} missed ${c.unit(e.unitId)} (${pct(e.chance)}).`,
  outpostDestroyed: (e, c) => `${c.unit(e.unitId)} destroyed.`,
  unitOverrun: (e, c) =>
    `${c.unit(e.unitId)} overrun by ${article(inSentence(c.enemy(e.enemyKind)))}.`,
  warehouseHit: (e, c) =>
    `${c.enemy(e.enemyKind)} reached the warehouse! ${plural(e.hitsLeft, 'hit')} left.`,
  truckJoined: (e, c) => `${c.truck(e.truckId)} joined the fleet.`,
  truckDispatched: (e, c) =>
    `${c.truck(e.truckId)} left for ${c.unit(e.unitId)} with ${crates(e.crates)} (−${e.cost} supply).`,
  truckDelivered: (e, c) =>
    e.cargo === 'uav'
      ? `${c.truck(e.truckId)} delivered a new UAV to ${c.unit(e.unitId)}: ready to launch.`
      : `${c.truck(e.truckId)} delivered ${plural(e.crates * c.dronesPerCrate, 'drone')} to ${c.unit(e.unitId)}.`,
  truckTurnedBack: (e, c) => `${c.truck(e.truckId)} turning back: its destination is gone.`,
  truckReturned: (e, c) =>
    e.refund > 0
      ? `${c.truck(e.truckId)} back at the warehouse (+${e.refund} supply refunded).`
      : `${c.truck(e.truckId)} back at the warehouse.`,
  truckBlocked: (e, c) => `${c.truck(e.truckId)} has no safe route and waits.`,
  truckAmbushed: (e, c) =>
    `${c.truck(e.truckId)} ambushed by a hidden ${inSentence(c.enemy(e.enemyKind))}!${cargoLost(e.cargoLost)}`,
  truckOverrun: (e, c) =>
    `${c.truck(e.truckId)} overrun by ${article(inSentence(c.enemy(e.enemyKind)))}.`,
  supportWithdrew: (e) =>
    `No fighting enemy unit is left: ${plural(e.count, 'support unit')} ${e.count === 1 ? 'withdraws' : 'withdraw'}.`,
  enemyLeft: (e, c) => `${c.enemy(e.enemyKind)} left the area.`,
  minePlanted: () => 'A sapper planted a mine on a truck route.',
  mineRevealed: () => 'Mine spotted on a truck route. Trucks will avoid it.',
  mineStrike: (e, c) =>
    e.outcome === 'cleared'
      ? `${c.unit(e.unitId)} cleared the mine (${pct(e.chance)}).`
      : e.possibleJamming
        ? `${c.unit(e.unitId)} lost its signal: possible jamming nearby.`
        : `${c.unit(e.unitId)} missed the mine (${pct(e.chance)}).`,
  truckMined: (e, c) => `${c.truck(e.truckId)} hit a hidden mine!${cargoLost(e.cargoLost)}`,
  minesSwept: (e) => `Engineers swept ${plural(e.hexes.length, 'mine')}.`,
  waveCleared: (e) =>
    e.bonus > 0 ? `Wave ${e.wave} cleared! +${e.bonus} supply.` : `Wave ${e.wave} cleared!`,
  lullRestock: (e, c) =>
    `Restocked ${c.unit(e.unitId)}: +${plural(e.drones, 'drone')} (−${e.cost} supply).`,
  restocked: (e) =>
    `Full restock: +${e.supply} supply, +${plural(e.drones, 'drone')}${e.uavs > 0 ? `, ${plural(e.uavs, 'new UAV')}` : ''}.`,
  survivalStarted: (e) =>
    `Survival: the waves go on from wave ${e.wave}. The warehouse is repaired.`,
  gameOver: (e) =>
    e.outcome === 'victory'
      ? 'All waves held. The territory is yours.'
      : 'The warehouse has fallen.',
};

const reject: Readonly<Record<RejectReason, string>> = {
  malformedAction: 'That order is not valid.',
  gameOver: 'The game is over. Start a new game.',
  cannotContinue: 'Only a game won on Hard can continue in Survival.',
  notPlanning: 'Only possible while planning between waves.',
  notInWave: 'Only possible during a wave.',
  unknownUnit: 'That unit no longer exists.',
  wrongUnitKind: 'That unit cannot do this.',
  unitNotReady: 'Not ready: the unit is packing up, on the way, digging in or has a move order.',
  destinationTaken: 'Another unit is already heading to that hex.',
  notDeployed: 'This unit is not deployed yet: cancel its placement instead.',
  noUnitOrder: 'This unit has no order to cancel.',
  orderBegun: 'This unit is already on its way: change its destination instead.',
  enemyNotVisible: 'That enemy is not in sight.',
  mineNotVisible: 'No known mine there.',
  unknownTruck: 'That truck no longer exists.',
  invalidHex: 'That hex is off the map.',
  notBuildable: 'You can’t build there. Use a highlighted hex.',
  hexOccupied: 'That hex is already occupied.',
  notEnoughSupply: 'Not enough supply.',
  outOfRange: 'Out of range.',
  notAdjacent: 'An outpost attacks only enemy units on the hexes next to it.',
  targetFlies: 'Outposts can’t attack flying enemy units.',
  outpostNotHidden: 'Only a hidden outpost can make a surprise attack.',
  noDrones: 'This FPV spot is out of drones.',
  alreadyLaunched: 'This FPV spot already launched this turn.',
  uavNotReady: 'The UAV is not ready to launch.',
  uavNotFlying: 'The UAV is not in the air.',
  uavReturning: 'Last turn of flight: the UAV returns to recharge after this turn.',
  orderUnchanged: 'That order is already planned.',
  noUavOrder: 'No UAV order to cancel.',
  sameLoiterCenter: 'The UAV is already circling there.',
  missionFull: 'The mission has all the points it can have.',
  missionPointTaken: 'That hex is already a point of the mission.',
  noMissionPoint: 'That hex is not a point of the mission.',
  noMission: 'This wing has no mission in range.',
  missionNotFlying: 'The UAV is not flying its mission now.',
  uavNotLost: 'The UAV is not lost.',
  uavAlreadyOrdered: 'A replacement UAV is already on order.',
  outpostRevealed: 'A revealed outpost can’t hold fire. Move it to hide it again.',
  fleetFull: 'The truck fleet is at its maximum size.',
  truckNotOutbound: 'Only a truck on its way out can be recalled.',
};

/** What a unit kind does, for its (i) popover; numbers from the rules. */
const unitAbout: Readonly<Record<UnitKind, (r: PlayerRules) => string>> = {
  fpv: ({ units: { fpv } }) =>
    `Launches strike drones at spotted enemies within ${hexes(fpv.range)}: ${pct(fpv.hitChance)} hit (${pct(fpv.jammedHitChance)} when jammed), one launch per turn. Holds up to ${fpv.maxStock} drones; trucks bring more.`,
  recon: ({ units: { recon } }) =>
    `Flies a UAV that watches ${hexes(recon.loiterRadius)} around a point up to ${recon.uavRange} hexes away, for ${recon.flightTurns} turns, then recharges ${turns(recon.rechargeTurns)}. AA teams can shoot it down.`,
  outpost: ({ units: { outpost } }) =>
    `Spots enemies next to it and, less surely, 2 hexes away. When firing it pins them and shoots (${pct(outpost.hitChance)}, ${pct(outpost.armoredHitChance)} against armor) but reveals itself. ${outpost.maxHp} HP, heals between waves.`,
};

/** What an enemy kind does, for its (i) popover. */
const enemyAbout: Readonly<Record<EnemyKind, (r: PlayerRules) => string>> = {
  infantry: () =>
    'Slow. Prefers forest and ruins. Heads for the warehouse, but attacks an FPV spot or recon wing within 2 hexes on its way.',
  raider: () => 'Fast. Hunts FPV spots, recon wings and trucks within 6 hexes.',
  armor: (r) => `Tough (${r.enemies.armor.maxHp} HP). Hunts revealed outposts.`,
  aa: ({ enemies: { aa } }) =>
    `Support: follows an infantry or armor unit. Shoots down UAVs circling within ${hexes(aa.antiAir?.range ?? 0)} (${pct(aa.antiAir?.chance ?? 0)} per turn).`,
  ew: ({ enemies: { ew }, units: { fpv } }) =>
    `Support: follows an infantry or armor unit. Jams FPVs aimed within ${hexes(ew.jammer?.range ?? 0)} (hit chance ${pct(fpv.jammedHitChance)}) and hides nearby enemies.`,
  scout: ({ enemies: { scout } }) =>
    `Flies over your FPV spots, recon wings and the warehouse, revealing outposts within ${hexes(scout.revealer?.radius ?? 0)}, then leaves. Harmless.`,
  sapper: () =>
    'Mines hexes your trucks used in the last 5 turns (2 mines, one per turn), then heads for the warehouse.',
};

/** Rule texts behind the (i) buttons. */
const rules: Readonly<Record<RuleTopic, (r: PlayerRules) => string>> = {
  strike: ({ units: { fpv } }) => {
    const sp = fpv.streakProtection;
    return `An FPV spot reaches targets within ${hexes(fpv.range)}. The hit chance is ${pct(fpv.hitChance)}, ${pct(fpv.jammedHitChance)} when a spotted EW team jams the target. After ${misses(sp.duds)} in a row a spot gets +${pct(sp.bonus)} until it hits. One launch per spot per turn; each strike uses one drone. Forest, villages and ruins protect the target. With **Search** a drone looks for hidden enemy units on a hex and those next to it and strikes one it finds: one roll to find, one to hit.`;
  },
  recon: ({ units: { recon } }) =>
    `A UAV watches ${hexes(recon.loiterRadius)} around a point up to ${recon.uavRange} hexes from its wing, for ${recon.flightTurns} turns, then recharges ${turns(recon.rechargeTurns)}. A mission is a route of up to ${recon.missionPoints} points: the UAV flies to the next one every turn. When ready, Auto-launch repeats it after every recharge; Wait for order, set again at every new wave, leaves the launch to you. On contact, Follow keeps the UAV over an enemy unit, wherever it moves, until it is destroyed; if the UAV loses it, it searches the last seen spot for one more turn, then returns to its mission. You can also tap any spotted enemy unit and choose a wing in reach to follow it. A lost UAV is ordered again by itself and keeps this setting; after a recall the next launch waits for your order. Orders are carried out at the start of the enemy turn, before AA fire: the new area is seen from the next turn.`,
  outpost: ({ units: { outpost } }) =>
    `Spots enemy units next to it (surely when it fires) and, less surely, 2 hexes away; forest blocks its view. On Hold fire (the default) it stays hidden, but it stops nobody. Firing, it pins adjacent enemy units and shoots (${pct(outpost.hitChance)}, ${pct(outpost.armoredHitChance)} against armor) but reveals itself. A hidden outpost can open with a surprise attack (+${pct(outpost.surpriseBonus)}). ${outpost.maxHp} HP, heals between waves.`,
  deploy: ({ units: { fpv } }) =>
    `Buy and move units in planning or during a wave. Orders begin with the wave, or on the next turn. A moved unit packs up for 1 turn, travels ${plural(fpv.travelMovePoints, 'move point')} a turn like a truck, then digs in for 1 turn. Until it is ready it does nothing, and on the road it is as exposed as a truck.`,
  planning: () =>
    'Pick a unit, then tap a marked hex. The price is paid now; changing the hex or cancelling is free until the wave starts. New units drive out from the warehouse and dig in for a turn. Units placed before wave 1 start as Trained, later ones as Newbies.',
  waveOrders: () =>
    'Pick a unit, then tap a marked hex. The price is paid now; until you end the turn you can change the hex or cancel for free. The unit then drives out from the warehouse and digs in for a turn. It starts as a Newbie.',
  trucks: ({ logistics: l }) =>
    `A truck carries ${crates(l.truckCapacity)} (one drone each, ${l.crateCost} supply when loaded). Idle trucks leave on their own at the end of the turn, priority units first, then the emptiest FPV spots. Trucks route around enemy units you can see; a hidden one on the route destroys the truck. The Trucks button is red without trucks and orange when units wait for a free one.`,
  wave: ({ intel, ai }) =>
    `Intel estimates the size of the next wave and the sides it comes from; one side may be wrong. The likely plan tells when the raiders come and is right ${pct(1 - intel.falsePlanChance)} of the time. Enemy units enter on the marked map edges and, on large maps, march ${ai.march.movePoints} hexes a turn until you spot them or they get close.`,
  mine: () =>
    'Planted by a sapper on a hex your trucks used. Trucks drive around revealed mines. An FPV strike clears one; every mine is swept when the wave ends.',
  warehouse: ({ economy: e }) =>
    `Holds the supply pool (at most ${e.supplyCap}) and the trucks. It survives ${plural(e.warehouseHits, 'hit')}: every enemy unit that reaches it costs one.`,
};

/** The briefing (the owner's copy, DESIGN.md 6.18). */
const briefing = (r: PlayerRules): Briefing => ({
  ribbon: 'New campaign',
  title: 'Defend your land!',
  subtitle: 'Spot threats. Strike from afar. Keep supply moving.',
  ownTitle: 'Your forces',
  own: [
    {
      kind: 'outpost',
      name: 'Outposts',
      text: 'Spot and pin enemies. Hidden until they fire or get revealed.',
    },
    { kind: 'recon', name: 'Recon UAVs', text: 'Reveal enemies in the fog of war.' },
    {
      kind: 'fpv',
      name: 'FPV drones',
      text: `Strike spotted targets up to ${hexes(r.units.fpv.range)} away.`,
    },
    { kind: 'truck', name: 'Trucks', text: 'Haul drones and new UAVs from the warehouse.' },
  ],
  enemyTitle: 'Main enemies',
  enemies: [
    {
      kind: 'infantry',
      name: 'Infantry',
      text: 'Slips through cover toward your base and drones.',
    },
    {
      kind: 'raider',
      name: 'Raiders',
      text: 'Fast hunters targeting trucks, FPVs, and wings.',
    },
    {
      kind: 'armor',
      name: 'Armor',
      text: `Tough (${r.enemies.armor.maxHp} HP). Hunts down revealed outposts.`,
    },
  ],
  strategyTitle: 'Strategy',
  strategy:
    'Spot with UAVs, hold choke points with outposts, strike with FPVs, and guard your truck roads.',
  start: 'Deploy forces',
});

/** The Rules tab of How to play. */
const howToPlay = (
  r: PlayerRules,
  totalWaves: number | null,
  kinds: ReadonlySet<EnemyKind>,
): HelpSection[] => {
  const e = r.economy;
  const income = e.restock
    ? `**+${e.incomePerTurn}** per turn. A cleared wave refills supply and drones and replaces lost UAVs.`
    : e.incomePerTurn === e.waveBonus
      ? `**+${e.incomePerTurn}** per turn and per wave clear.`
      : `**+${e.incomePerTurn}** per turn, **+${e.waveBonus}** per wave clear.`;
  const mines = {
    term: 'Mines',
    text: 'A hidden mine destroys the first truck on it. Sensors reveal mines; an FPV strike clears one (*Menu > Sapper risk*).',
  };
  return [
    {
      title: null,
      items: [
        {
          term: 'Goal',
          text: `${totalWaves === null ? 'Hold out as long as you can: the waves keep growing.' : `Survive ${totalWaves} waves.`} Your warehouse can take **${plural(e.warehouseHits, 'hit')}**.`,
        },
        {
          term: 'Planning',
          text: 'Pick a unit, tap a hex. Free to move, cancel, or undo until **START WAVE**.',
        },
        {
          term: 'Your turn',
          text: 'Strike with FPVs, retask UAVs, toggle outpost fire, then press **END TURN**. **Auto-strike** fires every FPV in reach and ends the turn.',
        },
        {
          term: 'Wave clear',
          text: 'Ends once all fighting enemies are gone. Support units withdraw on their own.',
        },
        {
          term: 'Deployment',
          text: `Buy and move units in planning or during a wave. New units drive from the warehouse (${r.units.fpv.travelMovePoints} move/turn) and dig in; moving units pack up first. The road is risky.`,
        },
        {
          term: 'Fog of war',
          text: `See only inside a UAV ring or within ${hexes(r.sensors.groundRange)} of an outpost/warehouse.`,
        },
        {
          term: 'Experience',
          text: 'Units learn by doing: Newbie, Trained, Veteran, Elite (chevrons on the base). Newbies miss more and are lost more easily; the first rank comes fast.',
        },
        { term: 'Supply', text: `${income} **Max ${e.supplyCap}** (extra is lost).` },
        {
          term: 'Supply routes',
          text: 'Green pips = reachable. Hollow orange + dot = blocked.',
        },
        ...(kinds.has('sapper') ? [mines] : []),
        {
          term: 'Enemy memory',
          text: 'Enemies avoid hexes where they took heavy losses and look for easy targets or breaches in your defense (*Menu > Enemy memory*).',
        },
        {
          term: 'Attack plan',
          text: 'Raid: raiders come first. Assault: all together. Breakthrough: raiders last. Intel names the likely plan, not always the right one.',
        },
        {
          term: 'March',
          text: `On large maps, unseen enemies move ${r.ai.march.movePoints} hexes a turn. They slow down for good once spotted, and ${hexes(r.ai.march.fromWarehouse)} from the warehouse, ${hexes(r.ai.march.fromUnits)} from your units or in a UAV ring.`,
        },
      ],
    },
    {
      title: 'Map key',
      items: [
        {
          term: 'Blue base',
          text: 'Your unit (grey + hourglass = deploying, dashed = ordered, dark = hold fire).',
        },
        { term: 'Red base', text: 'Enemy (dashed diamond = last seen).' },
        {
          term: 'Pips / icons',
          text: 'Health or drones · **Brass star** = priority · **!** = UAV in AA range.',
        },
      ],
    },
    {
      title: 'Controls',
      items: [
        { term: 'Map', text: 'Drag to pan · Pinch/scroll to zoom · Map icon for minimap/Fit.' },
        {
          term: 'Keys',
          text: '`Enter` End/Start · `1–9` Target · `Space` Strike · `A` Auto-strike · `Z` Undo · `T` Trucks · `U` Units · `L` Log · `M` Map · `F` Fit · `Esc` Back.',
        },
      ],
    },
  ];
};

/** Texts of the glossary (Your units, Enemies, Terrain). */
const glossary = {
  own: {
    fpv: ({ units: { fpv } }: PlayerRules): string => {
      const sp = fpv.streakProtection;
      return `Strikes any spotted target in range. Uses 1 drone per shot. After ${misses(sp.duds)} in a row, gets **+${pct(sp.bonus)} hit chance** until it hits. *Search a hex* sends a drone to find and strike hidden enemies. Destroyed if overrun.`;
    },
    recon: ({ units: { recon } }: PlayerRules): string =>
      `Launches a UAV to reveal enemies. Flies a route (up to ${plural(recon.missionPoints, 'point')}) and pauses over contacts unless set to *Fly through*. Use *Go to spot* for quick detours. Auto-reorders a lost UAV. Destroyed if overrun.`,
    outpost: ({ units: { outpost } }: PlayerRules): string =>
      `Blocks and pins adjacent enemies. Starts hidden on *Hold fire*: switch it off to shoot and pin, revealing it. Hidden outposts get one **surprise attack** (+${pct(outpost.surpriseBonus)} hit). Moving hides it again. Heals between waves.`,
    truck: (_r: PlayerRules): string =>
      'Delivers drones and replacement UAVs automatically (priority stars first, then emptiest FPVs). Routes around spotted enemies; destroyed if ambushed.',
    warehouse: ({ economy: e }: PlayerRules): string =>
      `Stores supply and dispatches trucks and new units. Sees like an outpost, does not shoot. **${plural(e.warehouseHits, 'hit')} = defeat.**`,
  },
  enemy: {
    infantry: (near: number): string =>
      `Slow. Uses forest/ruins to slip past outposts toward your warehouse or nearby FPVs/wings (within ${hexes(near)}).`,
    raider: (reach: number): string =>
      `Fast. Avoids revealed outposts and hunts FPVs, wings, and trucks within ${hexes(reach)}.`,
    armor: (): string =>
      'Tough. Hunts revealed outposts directly. Outposts rarely hit it. Never two in one hex.',
    aa: (range: number): string =>
      `Escorts infantry or armor. Shoots at UAVs within ${hexes(range)}. Withdraws when no fighters are left.`,
    ew: (range: number): string =>
      `Escorts infantry or armor. Jams FPVs and hides enemies within ${hexes(range)}. Withdraws when no fighters are left.`,
    scout: (radius: number): string =>
      `Flies over your base to reveal outposts within ${hexes(radius)}, then leaves. Harmless; only FPVs can stop it.`,
    sapper: (): string => 'Slow. Mines hexes your trucks used, then heads for the warehouse.',
  },
  terrain: {
    field: 'Fast to cross. Nowhere to hide.',
    forest: 'Hides best and protects a little. Slows vehicles and your trucks.',
    ruins: 'Protect best and hide a little. Slow vehicles and your trucks a little.',
    village: 'Protects best and hides a little.',
    ford: 'The only way across the river on the ground. Slows everyone.',
    river: 'Blocks all ground units. Drones and UAVs fly over it.',
  } satisfies Readonly<Record<TerrainId, string>>,
  /** What experience changes, under the player's units. */
  ranks: ({ ranks, thresholds: t, gain }: PlayerRules['experience']): HelpItem[] => {
    const takes = (rank: UnitRank): string =>
      `From ${plural(t.fpv[rank], 'point')} (FPV), ${t.recon[rank]} (wing), ${t.outpost[rank]} (outpost).`;
    const effect = (rank: UnitRank): string => {
      const r = ranks[rank];
      const accident = r.accident > 0 ? `, landing accident ${pct(r.accident)}` : '';
      return `Own chances ×${r.own}, chances to be hit ×${r.against}${accident}.`;
    };
    return [
      {
        term: 'Experience',
        text: `Units learn by doing and keep it until they are destroyed. FPV: ${gain.launchTurn} point for a turn with a launch, ${gain.quietTurn} for a quiet one. Wing: ${gain.airTurn} for a turn with the UAV in the air. Outpost: ${gain.watchTurn} for a turn in position, ${gain.fight} more for a turn of fighting. All chances here are a Veteran’s.`,
      },
      {
        term: rankNames.newbie,
        text: `Every unit bought after wave 1 begins. ${effect('newbie')}`,
      },
      {
        term: rankNames.trained,
        text: `Units placed before wave 1 start here. ${effect('trained')} ${takes('trained')}`,
      },
      { term: rankNames.veteran, text: `The chances shown here. ${takes('veteran')}` },
      { term: rankNames.elite, text: `${effect('elite')} ${takes('elite')}` },
    ];
  },
  infantryLikes: 'Infantry prefers it.',
  notes: (jammed: number, watched: number): HelpItem[] => [
    {
      term: 'Spotting',
      text: 'Rolled every turn. The chances are for infantry; raiders and armor are loud and easier to find. The warehouse and a firing outpost always see enemies next to them.',
    },
    {
      term: 'Cover',
      text: 'Lowers every hit chance against a unit standing there, yours and theirs. Chances of 40% or less lose only half.',
    },
    { term: 'Forest', text: 'Blocks an outpost’s view of the hex behind it.' },
    {
      term: 'In sight',
      text: `A spotted enemy is watched: the risk to lose it is ${watched} times smaller, as long as a UAV or outpost can see its hex.`,
    },
    { term: 'EW truck', text: `Nearby, spot chances drop to ${pct(jammed)} of normal.` },
  ],
  /** The number plates: a label, and values that need words. */
  fact: {
    cost: 'Cost',
    reach: 'Reach',
    hit: 'Hit',
    hitJammed: (hit: number, jammed: number): string => `${pct(hit)} (${pct(jammed)} jammed)`,
    hitArmor: (hit: number, armor: number): string => `${pct(hit)} (${pct(armor)} armor)`,
    drones: 'Drones',
    vision: 'Vision',
    flies: 'Flies',
    recharge: 'Recharge',
    turnsShort: (n: number): string => `${n}t`,
    newUav: 'New UAV:',
    crates,
    hp: 'HP',
    surprise: 'Surprise',
    cargo: 'Cargo',
    oneCrate: '1 crate =',
    supply: (n: number): string => `${n} supply`,
    speed: 'Speed',
    max: 'Max',
    hits: 'Hits',
    perTurn: (n: number | string): string => `${n}/turn`,
    perWave: (n: number | string): string => `${n}/wave`,
    moves: { foot: 'Foot', vehicle: 'Vehicle', air: 'Air' },
    outpostDamage: 'Outpost dmg:',
    againstUav: (chance: number, range: number): string =>
      `${pct(chance)} vs UAV (${hexes(range)})`,
    jam: 'Jam',
    jamValue: (range: number, chance: number): string => `${hexes(range)} (FPV ${pct(chance)})`,
    reveals: 'Reveals outposts',
    range: (n: number): string => `(${hexes(n)})`,
    foot: 'Foot:',
    vehicles: 'Vehicles:',
    move: (n: number): string => `${n} move`,
    uavSpots: 'UAV finds',
    outpostSpots: 'Outpost spots',
    nearFar: (near: number, far: number): string => `${pct(near)} (2 hexes: ${pct(far)})`,
    droneFinds: 'FPV search',
    search: (chance: number, marked: number): string =>
      `${pct(chance)} (last seen: ${pct(marked)})`,
    cover: 'Harder to hit',
    points: (cover: number): string => `−${pct(cover)}`,
    noCrossing: 'No crossing',
    noBuilding: 'No building',
  },
};

export const en = {
  /** Language tag for `<html lang>`. */
  lang: 'en' as string,
  /** The language's own name, for the switch in the Menu. */
  ownName: 'English',
  /** Font stack of the texts drawn on the map (the page's fonts are in `styles.css`). */
  mapFont: '"Barlow Condensed", "Arial Narrow", sans-serif',

  // ---- names ---------------------------------------------------------------

  names: {
    /** Unit kinds in lists and on buttons. */
    unit: {
      fpv: 'FPV spot',
      recon: 'Recon wing',
      outpost: 'Outpost',
    } satisfies Readonly<Record<UnitKind, string>>,
    /** Unit kinds in full. */
    unitFull: {
      fpv: 'FPV spot',
      recon: 'Recon wing',
      outpost: 'Hidden outpost',
    } satisfies Readonly<Record<UnitKind, string>>,
    rank: rankNames as Readonly<Record<UnitRank, string>>,
    truck: 'Truck',
    warehouse: 'Warehouse',
    mine: 'Mine',
    enemyUnit: 'Enemy unit',
    /** Before the number of a game unit or truck: `FPV 4`, `Wing 1`. */
    label: { fpv: 'FPV', recon: 'Wing', outpost: 'Outpost', truck: 'Truck' },
    unknownUnit: (id: number): string => `Unit ${id}`,
    unknownTruck: (id: number): string => `Truck ${id}`,
    enemy: {
      infantry: 'Infantry',
      raider: 'Raider',
      armor: 'Armor',
      aa: 'AA team',
      ew: 'EW truck',
      scout: 'Scout drone',
      sapper: 'Sapper',
    } satisfies Readonly<Record<EnemyKind, string>>,
    /** One letter per enemy kind on the map; all different. */
    enemyLetter: {
      infantry: 'I',
      raider: 'R',
      armor: 'T',
      aa: 'A',
      ew: 'E',
      scout: 'S',
      sapper: 'P',
    } satisfies Readonly<Record<EnemyKind, string>>,
    terrain: {
      field: 'Open field',
      forest: 'Forest',
      ruins: 'Ruins',
      river: 'River',
      ford: 'Ford (river crossing)',
      village: 'Village',
    } satisfies Readonly<Record<TerrainId, string>>,
    /** Sides of the map, in the middle of a sentence. */
    sector: {
      NW: 'north-west',
      N: 'north',
      NE: 'north-east',
      W: 'west',
      E: 'east',
    } satisfies Readonly<Record<SectorId, string>>,
    /** The same on the edge of the map, as short as they read well. */
    sectorOnMap: {
      NW: 'NORTH-WEST',
      N: 'NORTH',
      NE: 'NORTH-EAST',
      W: 'WEST',
      E: 'EAST',
    } satisfies Readonly<Record<SectorId, string>>,
    mapSize: {
      small: 'Small',
      standard: 'Standard',
      large: 'Large',
      veryLarge: 'Very large',
      huge: 'Huge',
    } satisfies Readonly<Record<MapSizeId, string>>,
    plan: {
      raid: 'Raid',
      assault: 'Assault',
      breakthrough: 'Breakthrough',
    } satisfies Readonly<Record<AttackPlan, string>>,
    mode: {
      easy: 'Easy',
      normal: 'Normal',
      hard: 'Hard',
      survival: 'Survival',
    } satisfies Readonly<Record<GameMode, string>>,
  },

  // ---- field log and messages ------------------------------------------------

  events,
  /** An event this version has no text for. */
  unknownEvent: (type: string): string => `Unrecognised report (${type}).`,
  spotted: (list: string): string => `Spotted: ${list}.`,
  lastFlight: (wing: string): string => `${wing}: UAV returns to recharge after this turn`,
  resumed: 'Game resumed.',
  loadFailed: 'The saved game could not be loaded.',
  welcome: (seed: string): string => `New game. Seed ${seed}.`,
  welcomeTip:
    'Order your first game units onto the map, then start the wave. Try an outpost and an FPV spot covering the likely approach, and a recon wing behind them.',

  reject,
  rejectOther: 'Not possible.',
  rejectWith: {
    strikeRange: (range: number): string => `Out of FPV range (${hexes(range)}).`,
    uavRange: (range: number): string =>
      `Too far: the UAV must circle within ${hexes(range)} of its wing.`,
    missionRange: (range: number): string =>
      `Too far: mission points must be within ${hexes(range)} of the wing.`,
    unitCost: (cost: number): string => `Not enough supply (needs ${cost}).`,
    truckCost: (cost: number): string => `Not enough supply (a truck costs ${cost}).`,
  },
  /** Why no FPV spot can strike an enemy unit. */
  noStrike: {
    noSpots: 'No FPV spot placed.',
    onlyInWave: 'Strikes are possible during a wave.',
    outOfRange: (range: number): string => `No FPV spot within ${hexes(range)}.`,
    all: (parts: readonly string[]): string => `No FPV spot can strike now: ${parts.join(', ')}.`,
    part: (n: number, reason: RejectReason): string => {
      const who = plural(n, 'spot');
      if (reason === 'noDrones') return `${who} out of drones`;
      if (reason === 'alreadyLaunched') return `${who} already launched this turn`;
      if (reason === 'outOfRange') return `${who} out of range`;
      return `${who}: ${inSentence(reject[reason]).replace(/\.$/, '')}`;
    },
  },
  explain: {
    chooseTarget: 'Choose a target first: tap one with a hit chance on the map.',
    nothingToUndo: 'Nothing to undo: strikes, End turn and Start wave cannot be undone.',
    noFreeHexBuild: 'No free hex to build on.',
    noFreeHexMove: 'No free hex to move to.',
    uavCantGo: 'The UAV can’t be sent now.',
  },

  // ---- notices and questions -------------------------------------------------

  alert: {
    lossesTitle: 'Losses this turn',
    losses: (list: readonly string[]): string => `${list.join(', ')}.`,
    lostUav: (wing: string): string => `UAV of ${wing} (AA fire)`,
    crashedUav: (wing: string): string => `UAV of ${wing} (landing accident)`,
    destroyed: (name: string): string => `${name} (destroyed)`,
    overrun: (name: string): string => `${name} (overrun)`,
    ambushed: (name: string): string => `${name} (ambushed)`,
    mined: (name: string): string => `${name} (mine)`,
    reorder: (wings: readonly string[]): string =>
      `A new UAV is ordered at End turn: ${wings.join(', ')}.`,
    waitsTitle: 'New UAV waits for supply',
    waits: (wing: string, cost: number): string =>
      `${wing}: the pool cannot pay ${cost} supply for it yet.`,
    waitsWhen: 'A truck loads it as soon as supply allows.',
    more: (n: number): string => plural(n, 'more notice'),
    ok: 'OK',
  },
  auto: {
    start: (targets: number): string => `Auto-strike · ${targets}`,
    short: 'AUTO',
    tip: 'FPV spots strike every spotted enemy unit in reach, then the turn ends (key: A)',
    stop: 'Striking · tap to stop',
    threat: (enemies: readonly string[]): string =>
      `${enemies.join(', ')} can reach the warehouse next. The turn is still yours.`,
  },
  install: {
    title: 'Install the game',
    sub: 'opens like an app, works offline',
    lines: [
      'Add Kill Chain to your home screen: it opens like an app and works offline.',
      'You can also do it later from the Menu.',
    ],
    later: 'Not now',
    go: 'Install',
  },
  question: {
    yes: 'Yes',
    no: 'No',
    endTurn: (spots: readonly string[]): QuestionText => ({
      title: 'Strikes left',
      lines: [
        `You still have units that can target enemies: ${spots.join(', ')}.`,
        'Are you sure you want to end your turn?',
      ],
    }),
    startWave: (supply: number): QuestionText => ({
      title: 'Unused supply',
      lines: [`You still have available resources: ${supply} supply.`, 'Start the wave anyway?'],
    }),
  },

  // ---- rules and descriptions --------------------------------------------------

  unitAbout,
  enemyAbout,
  unknownEnemy: 'Unknown enemy type.',
  enemyAttack: (chance: number, damage: number): string =>
    `Hits a firing outpost next to it ${pct(chance)} of the time for ${damage} damage.`,
  enemyTip: {
    scout:
      'Airborne: it crosses rivers and forest, outposts never fire at it and it never blocks trucks. Only an FPV strike stops it before it reveals your outposts.',
    sapper: (range: number): string =>
      `Its mines stay hidden until a sensor spots the hex (sure within 1 hex of an outpost, likely within ${hexes(range)}, or under a UAV). A truck that drives onto a hidden mine is destroyed with its cargo.`,
  },
  /** One line on what each enemy kind does (the intel sheet's NEW marks). */
  enemyRole: {
    infantry: 'walks to the warehouse',
    raider: 'hunts support units and trucks',
    armor: 'hunts revealed outposts',
    aa: 'shoots recon UAVs in range',
    ew: 'lowers FPV hit chance nearby',
    scout: 'reveals outposts',
    sapper: 'mines truck routes',
  } satisfies Readonly<Record<EnemyKind, string>>,
  mineAbout:
    'Planted by a sapper on a hex your trucks used. Trucks now drive around it. An FPV strike clears it; every mine is swept when the wave ends.',
  rules,
  briefing,
  howToPlay,
  glossary,

  // ---- status lines --------------------------------------------------------------

  streakBonus: (n: number, bonus: number): string =>
    `${misses(n)} in a row: +${pct(bonus)} until it hits`,
  streakNext: (n: number, left: number, bonus: number): string =>
    `${misses(n)} in a row: ${left > 1 ? `${left} more` : 'one more'} for +${pct(bonus)}`,
  recharge: (step: number, total: number, readyTurn: number | null): string =>
    `Turn ${step} of ${total}${readyTurn === null ? '' : ` · ready T${readyTurn}`}`,
  truckStatus: {
    idle: 'Idle at the warehouse',
    outbound: (dest: string | null, cargo: number, blocked: boolean): string =>
      `To ${dest ?? 'the front'}${cargo > 0 ? `, ${crates(cargo)}` : ''}${blocked ? ' (no safe route, waiting)' : ''}`,
    returning: (cargo: number): string => `Returning${cargo > 0 ? `, ${crates(cargo)}` : ''}`,
    unknown: 'Unknown',
  },
  supplyStatus: {
    onTheWay: (truck: string): string => `${truck} on the way`,
    reachable: 'a truck can reach it',
    cut: 'no truck route',
  },
  deployStatus: {
    placed: 'placement ordered',
    returnOrdered: 'return ordered',
    moveOrdered: 'move ordered',
    packingHome: 'packing to return',
    packing: 'packing up',
    noRoute: 'no safe route, waiting',
    goingHome: 'returning to base',
    travelling: 'on the way',
    diggingIn: 'digging in',
  },
  /** Timing tags of orders: `pack 1 · travel 4 · dig in 1`. */
  timing: {
    pack: 'pack 1',
    travel: (n: number): string => `travel ${n}`,
    travelUnknown: 'travel',
    noRoute: 'no route',
    digIn: 'dig in 1',
    refund: (n: number): string => `+${n} on arrival`,
    free: 'free',
    freeBack: (n: number): string => `free · +${n} back`,
  },
  /** Map badges of units that are not ready. */
  badge: {
    diggingIn: 'digging in',
    noRoute: 'no route',
    home: (turn: number): string => `home T${turn}`,
    ready: (turn: number): string => `ready T${turn}`,
  },

  // ---- top bar -----------------------------------------------------------------

  top: {
    wave: (n: number, total: number | null): string =>
      total === null ? `W${n}` : `W${n}/${total}`,
    plan: 'PLAN',
    over: 'OVER',
    turn: (n: number): string => `T${n}`,
    waveInfo: (n: number, total: number | null, turn: number | null, planning: boolean): string =>
      `Wave ${n}${total === null ? '' : ` of ${total}`}, ${turn !== null ? `turn ${turn}` : planning ? 'plan' : 'over'}: wave info`,
    supply: (n: number, cap: number, income: number): string =>
      `Supply ${n} of ${cap}, +${income} a turn`,
    supplyTip: (n: number, cap: number, income: number): string =>
      `Supply ${n} of ${cap}; +${income} every wave turn`,
    warehouse: (n: number, max: number): string => `Warehouse: ${n} of ${max} hits left`,
    minimap: 'Minimap',
    menu: 'Menu',
  },
  /** `Turn 4` over the map when a turn begins. */
  turnTag: {
    wave: (n: number): string => `Wave ${n}`,
    turn: (n: number): string => `Turn ${n}`,
  },
  aria: {
    map: 'Game map. Drag to pan, pinch or scroll to zoom, tap a hex to select it; details appear in the sheet.',
    feed: 'Latest events',
    minimap: 'Minimap: tap to move the view',
    details: 'Details',
    dock: 'Turn controls',
    howItWorks: (title: string): string => `${title}: how it works`,
    howItWorksTip: 'How it works',
    ofMax: (n: number, max: number): string => `${n} of ${max}`,
    key: (key: string): string => `Key: ${key}`,
    labelKey: (label: string, key: string): string => `${label} (key: ${key})`,
  },
  feed: {
    show: 'Show the event feed',
    hide: 'Hide the event feed',
    events: 'Events',
    unseen: (n: number): string => `Events · ${n} new`,
    open: 'Latest events: open the field log',
  },
  minimap: {
    fit: 'Fit',
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    close: 'Close the minimap',
  },
  common: { back: 'Back', close: 'Close', cancel: 'Cancel', details: 'Details' },

  // ---- dock and the bar for choosing hexes ----------------------------------------

  dock: {
    startWave: (n: number): string => `START WAVE ${n}`,
    orders: (n: number): string => `${plural(n, 'order')} set off`,
    noOrders: 'no orders yet',
    endTurn: 'END TURN',
    newGame: 'NEW GAME',
    trucks: 'Trucks',
    trucksTip: 'Trucks (key: T)',
    trucksNone: 'No trucks',
    trucksOrdered: 'On order',
    trucksWaiting: (n: number): string => `${n} waiting`,
    trucksInfo: (idle: number, all: number, waiting: number, cut: boolean): string =>
      `Trucks: ${idle} of ${all} idle${waiting > 0 ? `; ${plural(waiting, 'unit')} waiting for a free truck` : ''}${cut ? '; a game unit has no truck route' : ''}`,
    units: 'Units',
    unitsTip: 'Buy game units (key: U)',
    unitsInfo: 'Buy units',
    undo: 'Undo',
    undoNothing:
      'Nothing to undo. Orders and other actions with no dice roll can be undone; strikes, End turn and Start wave cannot.',
    uavWaits: (wing: string): string => `${wing}: UAV waits for launch`,
    uavNoMission: (wing: string): string => `${wing}: UAV has no mission`,
    uavsWait: (n: number): string => `${plural(n, 'UAV')} wait for you`,
  },
  mode: {
    move: (name: string): string => `Tap a hex for ${name}`,
    moveSub: (wave: boolean): string =>
      wave ? 'free to change until you end the turn' : 'free to change until the wave starts',
    spot: 'Tap the new spot',
    within: (name: string, range: number): string => `${name} · within ${hexes(range)}`,
    point: (n: number): string => `Tap point ${n}`,
    pointsFull: (max: number): string => `All ${max} points set`,
    removePoint: (name: string): string => `${name} · tap a point to remove it`,
    search: 'Tap a hex to search',
    searchSub: (name: string, range: number): string =>
      `${name} · within ${hexes(range)} · uses 1 drone`,
    searchFind: (find: string): string => `Find ${find}`,
    searchHit: (hit: string): string => `then hit ${hit}`,
    searchArea: 'this hex and all next to it',
    searchGo: 'SEARCH',
    undoNothing: 'Nothing to undo yet.',
    clear: 'Clear',
    done: 'Done',
  },

  // ---- briefing and wave cards ----------------------------------------------------

  wave: {
    /** `~4 enemies` on the briefing cards. */
    aboutEnemies: (n: number): string => `~${plural(n, 'enemy', 'enemies')}`,
    /** `~7 enemy units` in the sheets. */
    aboutUnits: (n: number): string => `~${enemyUnits(n)}`,
    likelyFrom: 'likely from',
    sides: 'Likely approach sides',
    likelyPlan: 'Likely plan:',
    /** What an attack plan means, after its name. */
    planText: {
      raid: 'raiders come first',
      assault: 'all come together',
      breakthrough: 'raiders come last',
    } satisfies Readonly<Record<AttackPlan, string>>,
    of: (n: number, total: number | null): string =>
      total === null ? `Wave ${n}` : `Wave ${n} of ${total}`,
    intro: (n: number): string => `Wave ${n}:`,
    cleared: (n: number): string => `AREA CLEARED · WAVE ${n}`,
    rewards: 'Rewards',
    reward: {
      supply: (n: number): string => `+${n} supply`,
      drones: (n: number, cost: number): string =>
        `+${plural(n, 'drone')} restocked${cost > 0 ? ` (−${cost} supply)` : ''}`,
      healed: (n: number): string => `${plural(n, 'outpost')} healed`,
      trucks: (n: number): string => `${plural(n, 'truck')} back`,
      uavs: (n: number): string => `${plural(n, 'UAV')} ready`,
      newUavs: (n: number): string => plural(n, 'new UAV'),
      repaired: 'Warehouse repaired',
    },
    stats: (stopped: number, lost: number): string =>
      `Enemy units stopped: ${stopped} · Your losses: ${lost}`,
    intel: (n: number): string => `Wave ${n} intel`,
    new: 'NEW',
    known: 'Known:',
    plan: (n: number): string => `Plan wave ${n}`,
    // The intel sheet behind the wave pill.
    planningOf: (total: number | null): string =>
      total === null ? 'planning' : `of ${total} · planning`,
    turn: (n: number): string => `turn ${n}`,
    over: 'game over',
    info: 'Wave intel',
    from: (sides: readonly string[]): string =>
      `Likely from ${sides.join(', ')} (glow on the map edge)`,
    kinds: 'Enemy kinds expected',
    toArrive: (n: number, spotted: number): string =>
      `${enemyUnits(n)} still to arrive · ${spotted} spotted now`,
    planThis: 'Plan the wave',
  },
  briefingCard: {
    settings: 'Difficulty and map',
    full: 'Full briefing',
    fullSub: 'forces and strategy',
    help: 'How to play',
    helpSub: 'rules and glossary',
  },

  // ---- menu, new game, how to play --------------------------------------------------

  menu: {
    title: 'Menu',
    seed: 'Seed',
    map: (size: string): string => `map ${size}`,
    newGame: 'New game',
    newGameSub: 'difficulty and map',
    help: 'How to play',
    helpSub: 'rules and keys',
    glossary: 'Glossary',
    glossarySub: 'units and terrain',
    briefing: 'Briefing',
    briefingSub: 'forces and strategy',
    onMap: 'On the map',
    memory: 'Enemy memory',
    memorySub: 'where enemy units lost units before',
    sapperRisk: 'Sapper risk',
    sapperRiskSub: 'hexes your trucks used recently',
    feed: 'Event feed',
    feedSub: 'latest events at the top left',
    settings: 'Settings',
    alerts: 'Pause on alerts',
    alertsSub: 'a notice for losses and for a new UAV waiting for supply',
    animations: 'Animations',
    speed: { normal: 'Normal', fast: 'Fast', off: 'Off' },
    reducedMotion: 'Off for now: your device is set to reduce motion.',
    readout: 'Speed readout',
    readoutSub: 'how smoothly the map runs on this device',
    readoutLine: (s: Readonly<Record<'fps' | 'worstMs' | 'drawMs' | 'tiles', number>>): string =>
      `${s.fps} fps · worst ${s.worstMs} ms · draw ${s.drawMs} ms · tiles ${s.tiles}`,
    saved: 'Progress is saved in this browser.',
    language: 'Language',
  },
  newGame: {
    title: 'New game',
    frag: 'Difficulty and map',
    mode: 'Difficulty',
    /** The numbers of the picked mode. */
    modeFacts: (e: PlayerRules['economy'], waves: number | null): string =>
      `Supply ${e.startSupply}, +${e.incomePerTurn}/turn · warehouse ${plural(e.warehouseHits, 'hit')} · ${waves === null ? 'endless waves' : `${waves} waves`}`,
    /** What else it changes. */
    modeText: {
      easy: 'More supply, a tougher warehouse.',
      normal: 'The standard game.',
      hard: 'Less supply, 5 more waves. From wave 5 armor brings an AA team or EW truck. After a win: on to Survival.',
      survival: 'Waves keep growing. Each cleared one refills supply, drones and lost UAVs.',
    } satisfies Readonly<Record<GameMode, string>>,
    size: 'Map size, columns × rows',
    custom: 'Custom',
    customSub: 'your own size',
    columns: 'Columns',
    rows: 'Rows',
    note: 'Tuned for Standard. On larger maps waves last longer and trucks drive further.',
    start: (mode: string, size: string): string => `START · ${mode} · ${size}`,
    endsCurrent: 'ends the current game',
  },
  help: {
    title: 'How to play',
    tabs: { rules: 'Rules', units: 'Your units', enemies: 'Enemies', terrain: 'Terrain' },
  },

  // ---- trucks ------------------------------------------------------------------------

  trucks: {
    title: 'Trucks',
    frag: (idle: number, all: number, max: number, onOrder: number): string =>
      `${idle} of ${all} idle · up to ${max}${onOrder > 0 ? ` · ${onOrder} on order` : ''}`,
    queue: 'Request queue',
    queueTip: 'tap a star for priority',
    queueEmpty: 'No game unit needs supply now.',
    none: 'No trucks: nothing gets delivered.',
    firstOrdered: 'Your truck arrives next turn.',
    /** `more`: the fleet may still grow. */
    short: (n: number, more: boolean): string =>
      `${plural(n, 'unit')} waiting, no free truck.${more ? ' One more would help.' : ''}`,
    buy: (n: number): string => `Order truck ${n}`,
    cost: (n: number, planning: boolean): string =>
      `${n} supply · ${planning ? 'ready at once' : 'arrives next turn'}`,
    full: (n: number): string => `Fleet complete: ${plural(n, 'truck')}.`,
    hold: 'Hold convoy',
    holdOn: 'no new trips',
    holdOff: 'trucks leave on their own',
    noRoute: 'no truck route',
    onHold: 'convoy on hold',
    nextFree: 'next free truck',
    leavesAt: (truck: string, planning: boolean): string =>
      `${truck} · ${planning ? 'at wave start' : 'this turn'}`,
    newUav: 'new UAV',
    priority: 'Priority supply',
    priorityFor: (name: string): string => `Priority supply for ${name}`,
    outbound: (truck: string, dest: string | null): string => `${truck} > ${dest ?? 'the front'}`,
    returning: (truck: string): string => `${truck} returning`,
    idle: (truck: string): string => `${truck} idle`,
    leavesFor: (name: string, planning: boolean): string =>
      `leaves for ${name} ${planning ? 'when the wave starts' : 'at the end of the turn'}`,
    waiting: 'waiting at the warehouse',
    cargo: crates,
    cargoOf: (n: number, max: number): string => `${n} of ${max} crates`,
    recall: 'Recall',
    all: 'All trucks',
    noSafeRoute: 'no safe route · waiting',
    route: (n: number): string => hexes(n),
    eta: (n: number, inTurns: number, outbound: boolean): string =>
      `${hexes(n)} · ${outbound ? 'arrives' : 'home'} in ${turns(inTurns)}`,
  },

  // ---- field log -----------------------------------------------------------------------

  log: {
    title: 'Field log',
    planning: (wave: number): string => `Wave ${wave} · Planning`,
    turn: (wave: number, turn: number, enemy: boolean): string =>
      `Wave ${wave} · Turn ${turn} · ${enemy ? 'Enemy turn' : 'Your turn'}`,
    fragTurn: (turn: number): string => `Turn ${turn} · newest first`,
    fragPlanning: (wave: number): string => `Wave ${wave} planning · newest first`,
    fragOver: 'Game over · newest first',
    showAll: 'Show all',
    showAllSub: 'adds trucks, moves and orders',
    empty: 'Nothing important yet. Tick Show all for every line.',
  },

  // ---- planning ---------------------------------------------------------------------------

  plan: {
    title: (wave: number): string => `Wave ${wave} orders`,
    info: 'Planning',
    orders: 'Orders',
    chip: (label: string, cost: number): string => `${label}, ${cost} supply`,
    ordered: (name: string, timing: string): string => `${name} ordered · ${timing}`,
    returns: (name: string, timing: string): string => `${name} returns to base · ${timing}`,
    moves: (name: string, timing: string): string => `${name} will move · ${timing}`,
    tapFor: (kind: UnitKind): string => {
      const name = { fpv: 'FPV spot', recon: 'recon wing', outpost: 'outpost' }[kind];
      return `Tap a marked hex for ${name} · tap the chip again to stop`;
    },
    set: (n: number): string => `${plural(n, 'order')} set · tap a game unit to change it`,
    start: 'Tap an order, then a marked hex',
    changeHex: 'Change hex',
    changeDestination: 'Change destination',
    move: 'Move',
    cancel: 'Cancel order',
    return: 'Return to base',
    ready: (terrain: string): string => `ready · ${terrain}`,
    buyTitle: 'Buy units',
    buySub: 'set off when you end the turn',
    truckBack: (truck: string): string => `${truck} turns back when this unit leaves.`,
  },

  /** What the terrain does for a game unit placed on it. */
  effect: {
    uav: (chance: number): string => `Wing detection chance (${pct(chance)})`,
    cover: (points: number): string => `Harder to hit (−${pct(points)})`,
    noCover: 'No cover',
    coverOutposts: 'Cover helps outposts only',
    blocksView: 'Blocks the view from the ground',
    viewBlocked: (n: number): string => `Forest blocks its view (${hexes(n)})`,
    trucks: (cost: number): string => `Slows trucks (×${cost})`,
    vehicles: (cost: number): string => `Slows vehicles (×${cost})`,
    everyone: (cost: number): string => `Slows everyone (×${cost})`,
    infantry: 'Preferred for infiltration',
    impassable: 'Ground units can’t cross',
    nothing: 'No terrain effects',
  },

  // ---- strikes and game units ---------------------------------------------------------------

  target: {
    clearChance: (chance: number, terrain: string): string =>
      `clear chance ${pct(chance)} · ${terrain}`,
    ew: 'EW',
    jammed: 'A spotted EW team jams strikes here',
    cover: (terrain: string, points: number): string =>
      `Cover: ${inSentence(terrain)}, hit chance −${pct(points)}`,
    rank: (rank: string, points: number): string =>
      `${rank}: hit chance ${points < 0 ? '−' : '+'}${Math.abs(points)}%`,
    inReach: 'Game units in reach',
    launched: (name: string): string => `${name} has already launched this turn.`,
    strike: (chance: number): string => `STRIKE ${pct(chance)}`,
    attack: (chance: number): string => `ATTACK ${pct(chance)}`,
    attackSub: (name: string): string => `surprise attack · reveals ${name}`,
    strikeSub: (name: string, stock: number): string =>
      `from ${name} · uses 1 of ${plural(stock, 'drone')}`,
    onlyOutpost: 'No FPV spot ready in reach. Tap the hidden outpost for a surprise attack.',
    none: 'No FPV spot left in reach this turn',
    pick: 'Tap a spot to preview its strike.',
    followWith: 'Follow with',
    used: (name: string): string => `${name} · used`,
    surprise: 'surprise',
    hitChance: (name: string, chance: string, jammed: boolean, chosen: boolean): string =>
      `${name}: ${chance} hit chance${jammed ? ', in EW cover' : ''}${chosen ? ' (chosen)' : ''}`,
  },
  fpv: {
    targets: (n: number): string => `Targets in reach · ${n}`,
    notReady: 'Not ready: it strikes once it has arrived and dug in.',
    empty: 'Out of drones: a truck is needed.',
    launched: 'Already launched this turn.',
    noTarget: 'No spotted enemy unit or revealed mine in reach.',
    search: 'Search a hex',
    searchSub: 'finds and strikes · 1 drone',
    supply: (have: number, max: number, status: string): string =>
      `${have}/${max} drones · ${status}`,
    frag: (stock: number, max: number, terrain: string): string =>
      `${stock}/${max} drones · ${terrain}`,
    queue: (place: number): string => {
      const teen = place % 100 >= 11 && place % 100 <= 13;
      const end = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[place % 10] ?? 'th');
      return `${place}${end} in the truck queue`;
    },
    queueNone: 'trucks serve it first',
  },
  recon: {
    itsArea: 'its area',
    point: (n: number, total: number): string => `point ${n} of ${total}`,
    waveStart: 'Wave start',
    nextTurn: 'Next turn',
    launchOrdered: 'Launch ordered',
    spotOrdered: 'New spot ordered',
    recallOrdered: 'Recall ordered',
    toRecharge: 'Returns to recharge',
    lastTurn: 'Last turn',
    launchesTo: (point: string): string => `Launches to ${point}`,
    ready: 'UAV ready',
    waits: 'Waits for your order',
    fliesTo: (point: string): string => `Flies to ${point}`,
    staysPoint: 'Stays at its point',
    follows: (enemy: string): string => `Follows: ${enemy}`,
    searches: (enemy: string): string => `Searches: ${enemy}`,
    targetLost: 'Target lost',
    followOrdered: (enemy: string): string => `Will follow: ${enemy}`,
    paused: 'Paused',
    staysSpot: 'Stays at this spot',
    noMission: 'No mission',
    inAir: 'UAV in the air',
    recharging: 'UAV recharging',
    down: 'UAV lost',
    waitsSupply: 'Waits for supply',
    ordered: 'New one ordered',
    hintPoints: 'Choose points on the map: the UAV flies from one to the next, one turn each.',
    hintAuto: 'Launches once the wing is ready.',
    hintWait: 'Waits for your order once the wing is ready.',
    skipped: (out: number, total: number): string =>
      `${out} of ${plural(total, 'point')} out of range: skipped`,
    dangerNow: (chance: number): string => `UAV in danger: in AA range · ${pct(chance)} a turn`,
    dangerNext: (chance: number): string => `Danger: next area in AA range · ${pct(chance)} a turn`,
    turnsLeft: (n: number, total: number): string => `${n}/${turns(total)} left`,
    recallReady: (n: number): string => `Recall: ready in ${turns(n)}`,
    launch: 'Launch mission',
    resume: 'Resume mission',
    stopFollow: 'Stop following',
    stay: 'Stay here',
    cancel: 'Cancel order',
    goTo: 'Go to spot',
    edit: 'Edit mission',
    plan: 'Plan mission',
    recall: 'Recall',
    recallSaves: (n: number): string => `saves ${turns(n)}`,
    onContact: 'On contact',
    follow: 'Follow',
    through: 'Fly through',
    whenReady: 'When ready',
    auto: 'Auto-launch',
    wait: 'Wait for order',
    ifLost: (cost: number): string =>
      `If the UAV is lost, a new one is ordered by itself · ${cost} supply`,
    newWaits: (cost: number): string =>
      `The new UAV waits until there is enough supply (${cost} supply).`,
    newOnTruck: 'A truck brings the new UAV.',
    newOrdered: (planning: boolean, cost: number): string =>
      `A new UAV is ordered at ${planning ? 'Start wave' : 'End turn'} · ${cost} supply.`,
  },
  /** A unit's rank in its panel (DESIGN.md 6.32); chances in the open. */
  rank: {
    progress: (xp: number, need: number, next: string): string => `${xp}/${need} to ${next}`,
    top: 'highest rank',
    fpv: (own: number, base: number): string =>
      `Hit chance ${pct(own)} in the open (Veteran ${pct(base)})`,
    recon: (own: number, base: number): string =>
      `Spots ${pct(own)} in the open (Veteran ${pct(base)})`,
    accident: (chance: number): string => `landing accident ${pct(chance)}`,
    /** How a unit gains experience, after its rule text. */
    gains: {
      fpv: ({ gain, thresholds: t }) =>
        `**Experience:** ${gain.launchTurn} for a turn with a launch, hit or miss, ${gain.quietTurn} for a quiet turn in position. The chances above are a Veteran’s (${t.fpv.veteran} experience).`,
      recon: ({ gain, thresholds: t }) =>
        `**Experience:** ${gain.airTurn} for every turn the UAV is in the air. A wing below Veteran (${t.recon.veteran} experience) may lose its UAV in a landing accident.`,
      outpost: ({ gain, thresholds: t }) =>
        `**Experience:** ${gain.watchTurn} for every turn in position, ${gain.fight} more for a turn of fighting. The chances above are a Veteran’s (${t.outpost.veteran} experience).`,
    } satisfies Readonly<Record<UnitKind, (e: PlayerRules['experience']) => string>>,
    outpost: (own: number, risk: number, base: number, baseRisk: number): string =>
      `In the open: hits ${pct(own)}, is hit ${pct(risk)} (Veteran ${pct(base)} and ${pct(baseRisk)})`,
  },
  outpost: {
    holdFire: 'Hold fire',
    holdRevealed: 'not while revealed · move it to hide it again',
    holdOn: 'hidden, only watches · it stops nobody',
    holdOff: 'pins and shoots adjacent enemy units · reveals itself',
    revealed: 'revealed',
    hidden: 'hidden',
    notReady: 'Not ready: it watches and fires once it has arrived and dug in.',
    isRevealed: 'Revealed to the enemy',
    surprise: 'Surprise attack · reveals it',
  },
  warehouse: {
    frag: (n: number, max: number, income: number): string =>
      `${n}/${max} hits left · +${income} a turn`,
    supply: (n: number, cap: number, bonus: number | null): string =>
      `Supply ${n}/${cap} · ${bonus === null ? 'refilled after every wave' : `+${bonus} per cleared wave`}`,
    trucks: (idle: number, all: number): string => `Trucks ${idle}/${all} idle`,
  },
  hex: {
    search: (name: string): string => `Search · ${name}`,
    seenHere: (enemy: string): string => `last seen here: ${inSentence(enemy)}`,
    byUav: 'Observed by a UAV',
    byGround: 'Observed by ground sensors',
    bySearch: 'Searched by an FPV drone this turn',
    unseen: 'Not observed',
    memory: (danger: string): string => `Enemy memory ${danger}: later waves avoid it`,
    sapperRisk: 'Sapper risk: your trucks used it recently',
    lastSeen: (enemy: string, age: number): string => `Last seen: ${enemy}, ${turns(age)} ago`,
    buildable: 'Buildable',
    notBuildable: 'Not buildable',
  },

  // ---- on the map ----------------------------------------------------------------------------

  map: {
    lastTurn: 'last turn',
    turnsLeft: (n: number): string => `${n} turns left`,
    terrainDetails: (text: string): string => `${text}: show terrain details`,
    watchers: 'UAVs watching this hex',
    offScreen: (n: number, side: 'left' | 'right' | 'top' | 'bottom'): string => {
      const to = { left: 'west', right: 'east', top: 'north', bottom: 'south' }[side];
      return `${enemyUnits(n)} off screen to the ${to}: show ${n === 1 ? 'it' : 'the nearest'}`;
    },
    warehouseOff: (side: 'left' | 'right' | 'top' | 'bottom'): string => {
      const to = { left: 'west', right: 'east', top: 'north', bottom: 'south' }[side];
      return `Warehouse off screen to the ${to}: show it`;
    },
    /** Tags drawn on the canvas. */
    tag: {
      aa: (range: number): string => `AA RANGE · ${range}`,
      ew: (range: number): string => `EW RANGE · ${range}`,
      lastTurn: 'LAST TURN',
      follows: (enemy: string): string => `FOLLOWS ${enemy.toUpperCase()}`,
      targetLost: 'TARGET LOST',
      waveStart: 'WAVE START',
      nextTurn: 'NEXT TURN',
      recall: 'RECALL · NEXT TURN',
    },
    /** Floating texts. */
    fx: {
      kill: 'KILL',
      hit: 'HIT',
      miss: 'MISS',
      lost: 'LOST',
      contact: 'CONTACT',
      uavDown: 'UAV DOWN',
      uavLost: 'UAV LOST',
      targetLost: 'TARGET LOST',
      warehouseHit: 'WAREHOUSE HIT',
      ambush: 'AMBUSH',
      cleared: 'CLEARED',
      mined: 'MINED',
      scouted: 'SCOUTED',
      found: 'FOUND',
      nothing: 'NOTHING',
      delivered: 'DELIVERED',
    },
  },

  // ---- end of the game --------------------------------------------------------------------------

  over: {
    won: 'Territory held',
    lost: 'Warehouse lost',
    wonText: (waves: number, kills: number): string =>
      `All ${waves} waves stopped. ${enemyUnits(kills)} destroyed.`,
    lostText: (wave: number, waves: number | null, kills: number): string =>
      `You held out until wave ${wave}${waves === null ? '' : ` of ${waves}`}. ${enemyUnits(kills)} destroyed.`,
    goOn: 'Continue in Survival?',
    goOnText: (wave: number): string =>
      `The waves keep growing from wave ${wave} on. The warehouse is repaired, and every cleared wave refills supply and drones and replaces lost UAVs.`,
    goOnYes: 'Continue',
    kills: 'Enemy units destroyed',
    strikes: 'FPV strikes',
    strikesValue: (n: number, missed: number): string => `${n} (${missed} misses)`,
    delivered: 'Drones delivered',
    unitsLost: 'Game units lost',
    trucksLost: 'Trucks lost',
    wasted: 'Supply wasted at the cap',
    log: 'Field log',
    newGame: 'New game',
  },
};

/** What every language file must have. */
export type Texts = typeof en;
