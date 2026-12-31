/**
 * Player-facing text of the client (src/client/text.ts): a log line (or a
 * deliberate silence) for every engine event type, a message for every reject
 * reason, and the helpers the panels use.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  newGame,
  view,
  visibleEvents,
  type EventOfType,
  type GameEvent,
  type GameEventType,
  type PlayerView,
  type RejectReason,
  type TruckView,
  type UnitView,
} from '../../src/core/index.ts';
import { ENEMY_KINDS, WAVES, kindsIn } from '../../src/data/index.ts';
import {
  EVENT_IMPORTANT,
  EVENT_TONE,
  alertTexts,
  briefing,
  isImportant,
  enemyDescription,
  enemyKindName,
  enemyLetter,
  enemyTip,
  eventLine,
  howToPlay,
  logLines,
  mineDescription,
  noStrikeText,
  outcomeSummary,
  outcomeTitle,
  rejectText,
  statLines,
  streakStatusText,
  strikeLabel,
  supplyStatusText,
  terrainName,
  textContext,
  truckStatusText,
  turnLabel,
  unitDescription,
  unitKindName,
  intelLine,
  shortIntel,
  lastFlightLines,
  lastFlightTurn,
  moveTimingText,
  rechargeProgress,
  rechargeText,
  readyBadgeText,
  returnTimingText,
  ruleText,
  waveLabel,
} from '../../src/client/text.ts';
import { en } from '../../src/client/i18n/en.ts';
import { setLanguage } from '../../src/client/i18n/index.ts';
import { uk } from '../../src/client/i18n/uk.ts';
import { inSentence, plural } from '../../src/client/i18n/format.ts';
import { Labels } from '../../src/client/labels.ts';
import { greedyPolicy, playGame, randomPolicy } from '../helpers/bots.ts';
import { scenario } from '../helpers/scenario.ts';

/** A view with an FPV spot (#1), a recon wing (#2) and an outpost (#3). */
const UNITS_VIEW: PlayerView = view(
  scenario({
    units: [
      { kind: 'fpv', at: [5, 9] },
      { kind: 'recon', at: [5, 11] },
      { kind: 'outpost', at: [5, 7] },
    ],
  }),
);
const RULES = UNITS_VIEW.rules;
const CTX = textContext([UNITS_VIEW]);

/**
 * At least one sample of every event type. The mapped type makes this table
 * fail to compile when the engine adds an event type, as `EVENT_TONE` does.
 */
const SAMPLES: { readonly [K in GameEventType]: readonly EventOfType<K>[] } = {
  unitPlaced: [{ type: 'unitPlaced', unitId: 1, unitKind: 'fpv', hex: 3, cost: 8 }],
  placementCancelled: [
    { type: 'placementCancelled', unitId: 1, unitKind: 'outpost', hex: 3, refund: 6 },
  ],
  unitOrdered: (['place', 'move', 'return'] as const).map((order) => ({
    type: 'unitOrdered' as const,
    unitId: 1,
    unitKind: 'fpv' as const,
    order,
    from: 3,
    hex: 4,
    replaced: order === 'move' ? 5 : null,
  })),
  unitOrderCancelled: [
    { type: 'unitOrderCancelled', unitId: 3, unitKind: 'outpost', hex: 3, destination: 4 },
  ],
  deploymentBegun: [true, false].map((packing) => ({
    type: 'deploymentBegun' as const,
    unitId: 1,
    unitKind: 'fpv' as const,
    hex: 3,
    destination: 4,
    packing,
  })),
  unitMoved: [{ type: 'unitMoved', unitId: 1, unitKind: 'fpv', from: 3, to: 4 }],
  unitArrived: [{ type: 'unitArrived', unitId: 1, unitKind: 'fpv', hex: 4 }],
  unitReady: [{ type: 'unitReady', unitId: 3, unitKind: 'outpost', hex: 4 }],
  unitReturned: [{ type: 'unitReturned', unitId: 2, unitKind: 'recon', refund: 10 }],
  unitBlocked: [{ type: 'unitBlocked', unitId: 1, unitKind: 'fpv', hex: 4 }],
  unitAmbushed: [
    {
      type: 'unitAmbushed',
      unitId: 3,
      unitKind: 'outpost',
      hex: 4,
      enemyId: 9,
      enemyKind: 'infantry',
    },
  ],
  unitMined: [{ type: 'unitMined', unitId: 1, unitKind: 'fpv', hex: 4 }],
  waveStarted: [{ type: 'waveStarted', wave: 2 }],
  fpvScouted: [0, 1, 2].map((found) => ({
    type: 'fpvScouted' as const,
    unitId: 1,
    from: 3,
    hex: 4,
    found,
  })),
  strike: [
    ...(['hit', 'kill', 'dud'] as const).map((outcome) => ({
      type: 'strike' as const,
      unitId: 1,
      from: 3,
      enemyId: 9,
      enemyKind: 'aa' as const,
      target: 4,
      chance: 0.75,
      streakBonus: 0,
      outcome,
      possibleJamming: false,
    })),
    {
      type: 'strike',
      unitId: 1,
      from: 3,
      enemyId: 9,
      enemyKind: 'infantry',
      target: 4,
      chance: 0.9,
      streakBonus: 0.15,
      outcome: 'dud',
      possibleJamming: true,
    },
  ],
  uavOrderPlaced: [
    {
      type: 'uavOrderPlaced',
      unitId: 2,
      order: { kind: 'launch', hex: 40 },
      replaced: null,
    },
    {
      type: 'uavOrderPlaced',
      unitId: 2,
      order: { kind: 'retask', hex: 41 },
      replaced: { kind: 'recall', hex: null },
    },
    { type: 'uavOrderPlaced', unitId: 2, order: { kind: 'recall', hex: null }, replaced: null },
  ],
  uavOrderCancelled: [{ type: 'uavOrderCancelled', unitId: 2, order: { kind: 'launch', hex: 40 } }],
  uavLaunched: [{ type: 'uavLaunched', unitId: 2, center: 40 }],
  uavRetasked: [
    { type: 'uavRetasked', unitId: 2, center: 41, mission: false },
    { type: 'uavRetasked', unitId: 2, center: 41, mission: true },
  ],
  missionChanged: [
    { type: 'missionChanged', unitId: 2, points: 3 },
    { type: 'missionChanged', unitId: 2, points: 0 },
  ],
  missionHoldToggled: [
    { type: 'missionHoldToggled', unitId: 2, hold: true },
    { type: 'missionHoldToggled', unitId: 2, hold: false },
  ],
  autoLaunchSet: [
    { type: 'autoLaunchSet', unitId: 2, autoLaunch: true, cause: 'player' },
    { type: 'autoLaunchSet', unitId: 2, autoLaunch: false, cause: 'recall' },
  ],
  watchContactsToggled: [
    { type: 'watchContactsToggled', unitId: 2, watchContacts: true },
    { type: 'watchContactsToggled', unitId: 2, watchContacts: false },
  ],
  uavFollowing: [false, true].map((again) => ({
    type: 'uavFollowing',
    unitId: 2,
    enemyId: 9,
    enemyKind: 'raider',
    hex: 40,
    again,
  })),
  uavTargetLost: [{ type: 'uavTargetLost', unitId: 2, enemyKind: 'raider', hex: 40 }],
  uavFollowEnded: (['gone', 'lost', 'outOfReach'] as const).flatMap((cause) =>
    [true, false].map((mission) => ({
      type: 'uavFollowEnded' as const,
      unitId: 2,
      enemyKind: 'raider' as const,
      cause,
      mission,
    })),
  ),
  uavRecalled: [
    { type: 'uavRecalled', unitId: 2, rechargeTurns: 2 },
    { type: 'uavRecalled', unitId: 2, rechargeTurns: 0 },
  ],
  uavOrdered: [
    { type: 'uavOrdered', unitId: 2, auto: false },
    { type: 'uavOrdered', unitId: 2, auto: true },
  ],
  uavOrderWaiting: [{ type: 'uavOrderWaiting', unitId: 2, cost: 4 }],
  holdFireToggled: [
    { type: 'holdFireToggled', unitId: 3, holdFire: true },
    { type: 'holdFireToggled', unitId: 3, holdFire: false },
  ],
  priorityToggled: [
    { type: 'priorityToggled', unitId: 1, priority: true },
    { type: 'priorityToggled', unitId: 1, priority: false },
  ],
  holdConvoyToggled: [
    { type: 'holdConvoyToggled', holdConvoy: true },
    { type: 'holdConvoyToggled', holdConvoy: false },
  ],
  truckBought: [
    { type: 'truckBought', truckId: 7, cost: 6 },
    { type: 'truckBought', truckId: null, cost: 6 },
  ],
  truckRecalled: [{ type: 'truckRecalled', truckId: 4, hex: 50 }],
  turnStarted: [{ type: 'turnStarted', wave: 1, turn: 3 }],
  uavDown: [{ type: 'uavDown', unitId: 2, center: 40, enemyId: null }],
  uavLanded: [{ type: 'uavLanded', unitId: 2, rechargeTurns: 3 }],
  uavCrashed: [{ type: 'uavCrashed', unitId: 2, hex: 30, center: 40 }],
  unitPromoted: [{ type: 'unitPromoted', unitId: 1, rank: 'trained' }],
  uavReady: [{ type: 'uavReady', unitId: 2 }],
  enemySpawned: [{ type: 'enemySpawned', enemyId: 9, enemyKind: 'raider', hex: 2, sector: 'N' }],
  enemyMoved: [
    { type: 'enemyMoved', enemyId: 9, enemyKind: 'raider', from: 2, to: 13, tracked: true },
  ],
  enemySpotted: [
    { type: 'enemySpotted', enemyId: 9, enemyKind: 'ew', hex: 13, cause: 'sensor' },
    { type: 'enemySpotted', enemyId: 9, enemyKind: 'ew', hex: 13, cause: 'ambush' },
  ],
  supportWithdrew: [{ type: 'supportWithdrew', count: 2 }],
  enemyLeft: [{ type: 'enemyLeft', enemyId: 12, enemyKind: 'scout', hex: 0, tracked: true }],
  minePlanted: [{ type: 'minePlanted', hex: 40, enemyId: null }],
  mineRevealed: [{ type: 'mineRevealed', hex: 40, cause: 'sensor' }],
  mineStrike: [
    ...(['cleared', 'dud'] as const).map((outcome) => ({
      type: 'mineStrike' as const,
      unitId: 1,
      from: 3,
      hex: 40,
      chance: 0.75,
      streakBonus: 0,
      outcome,
      possibleJamming: false,
    })),
  ],
  truckMined: [{ type: 'truckMined', truckId: 2, hex: 40, cargoLost: 2 }],
  minesSwept: [
    { type: 'minesSwept', hexes: [40, 41] },
    { type: 'minesSwept', hexes: [] },
  ],
  enemyKilled: [
    { type: 'enemyKilled', enemyId: 9, enemyKind: 'armor', hex: 13, by: 'outpost' },
    { type: 'enemyKilled', enemyId: 9, enemyKind: 'armor', hex: 13, by: 'fpv' },
  ],
  outpostBumped: [
    { type: 'outpostBumped', unitId: 3, hex: 5, enemyId: null, enemyKind: 'aa', enemyHex: 6 },
  ],
  outpostRevealed: [
    { type: 'outpostRevealed', unitId: 3, hex: 5, cause: 'fired', enemyId: null },
    { type: 'outpostRevealed', unitId: 3, hex: 5, cause: 'bumped', enemyId: 9 },
    { type: 'outpostRevealed', unitId: 3, hex: 5, cause: 'scouted', enemyId: 12 },
  ],
  outpostFired: [
    {
      type: 'outpostFired',
      unitId: 3,
      hex: 5,
      enemyId: 9,
      enemyKind: 'infantry',
      target: 6,
      chance: 0.5,
      surprise: true,
      outcome: 'miss',
    },
  ],
  outpostDamaged: [
    {
      type: 'outpostDamaged',
      unitId: 3,
      hex: 5,
      damage: 1,
      chance: 0.65,
      hp: 1,
      enemyId: null,
      enemyKind: 'infantry',
    },
  ],
  outpostMissed: [
    {
      type: 'outpostMissed',
      unitId: 3,
      hex: 5,
      chance: 0.65,
      enemyId: null,
      enemyKind: 'armor',
    },
  ],
  outpostDestroyed: [{ type: 'outpostDestroyed', unitId: 3, hex: 5 }],
  unitOverrun: [
    { type: 'unitOverrun', unitId: 1, unitKind: 'fpv', hex: 3, enemyId: 9, enemyKind: 'armor' },
  ],
  warehouseHit: [
    { type: 'warehouseHit', hex: 100, enemyId: null, enemyKind: 'raider', hitsLeft: 1 },
  ],
  income: [{ type: 'income', amount: 4, gained: 3, wasted: 1, supply: 30 }],
  truckJoined: [{ type: 'truckJoined', truckId: 7 }],
  truckDispatched: [{ type: 'truckDispatched', truckId: 4, unitId: 1, crates: 2, cost: 4 }],
  truckMoved: [{ type: 'truckMoved', truckId: 4, from: 100, to: 89 }],
  truckDelivered: [
    {
      type: 'truckDelivered',
      truckId: 4,
      unitId: 1,
      hex: 3,
      cargo: 'drones',
      crates: 2,
      surplus: 0,
    },
    { type: 'truckDelivered', truckId: 4, unitId: 2, hex: 4, cargo: 'uav', crates: 2, surplus: 0 },
  ],
  truckTurnedBack: [
    { type: 'truckTurnedBack', truckId: 4, hex: 60, reason: 'targetLost' },
    { type: 'truckTurnedBack', truckId: 4, hex: 60, reason: 'recalled' },
  ],
  truckReturned: [
    { type: 'truckReturned', truckId: 4, refund: 4 },
    { type: 'truckReturned', truckId: 4, refund: 0 },
  ],
  truckBlocked: [{ type: 'truckBlocked', truckId: 4, hex: 60 }],
  truckAmbushed: [
    { type: 'truckAmbushed', truckId: 4, hex: 60, enemyId: 9, enemyKind: 'infantry', cargoLost: 2 },
    { type: 'truckAmbushed', truckId: 4, hex: 60, enemyId: 9, enemyKind: 'aa', cargoLost: 0 },
  ],
  truckOverrun: [
    { type: 'truckOverrun', truckId: 4, hex: 60, enemyId: null, enemyKind: 'armor', cargoLost: 1 },
  ],
  waveCleared: [
    { type: 'waveCleared', wave: 1, bonus: 5 },
    { type: 'waveCleared', wave: 8, bonus: 0 },
  ],
  lullRestock: [{ type: 'lullRestock', unitId: 1, drones: 2, cost: 4 }],
  restocked: [
    { type: 'restocked', supply: 12, drones: 5, uavs: 1 },
    { type: 'restocked', supply: 0, drones: 1, uavs: 0 },
  ],
  survivalStarted: [{ type: 'survivalStarted', wave: 16 }],
  gameOver: [
    { type: 'gameOver', outcome: 'victory' },
    { type: 'gameOver', outcome: 'defeat' },
  ],
};

/** Event types that are shown on the map or in the header instead of the log. */
const SILENT: ReadonlySet<GameEventType> = new Set([
  'enemySpawned',
  'enemyMoved',
  'income',
  'truckMoved',
  'unitMoved',
]);

/** Sample `i` of a list (throws if missing). */
function sample<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`no sample ${i}`);
  return item;
}

const ALL_SAMPLES: readonly GameEvent[] = Object.values(SAMPLES).flat();

/** Text that would mean a formatter read a missing field. */
const BROKEN = /undefined|NaN|null|\[object|Unrecognised/;

describe('field log', () => {
  it('has a formatter for exactly the engine event types', () => {
    expect(Object.keys(EVENT_TONE).sort()).toEqual(Object.keys(SAMPLES).sort());
  });

  it.each(ALL_SAMPLES.map((e) => [e.type, e] as const))(
    'formats %s without missing values',
    (type, ev) => {
      const line = eventLine(ev, CTX);
      if (SILENT.has(type)) {
        expect(line).toBeNull();
        return;
      }
      if (line === null) return; // a deliberately silent variant (checked below)
      expect(line.text).not.toMatch(BROKEN);
      expect(line.text.length).toBeGreaterThan(3);
      expect(line.text).toMatch(/^[A-Z0-9]/);
    },
  );

  it('logs every event type except the silent ones', () => {
    const logged = new Set(
      ALL_SAMPLES.filter((e) => eventLine(e, CTX) !== null).map((e) => e.type),
    );
    for (const type of Object.keys(SAMPLES) as GameEventType[]) {
      expect(logged.has(type), type).toBe(!SILENT.has(type));
    }
  });

  it('keeps silent only the variants another line or the map already covers', () => {
    const silent = ALL_SAMPLES.filter((e) => !SILENT.has(e.type) && eventLine(e, CTX) === null);
    expect(silent.map((e) => JSON.stringify(e)).sort()).toEqual(
      [
        sample(SAMPLES.enemySpotted, 1),
        sample(SAMPLES.enemyKilled, 1),
        sample(SAMPLES.outpostRevealed, 1),
        sample(SAMPLES.truckTurnedBack, 1),
        sample(SAMPLES.minesSwept, 1),
        // The routine of a mission: the map shows it.
        sample(SAMPLES.uavRetasked, 1),
      ]
        .map((e) => JSON.stringify(e))
        .sort(),
    );
  });

  it('names units, enemies and trucks', () => {
    const [hit, kill, dud, jammed] = SAMPLES.strike;
    expect(hit && eventLine(hit, CTX)).toEqual({
      text: 'FPV 1 hit the AA team (75%).',
      tone: 'good',
      important: true,
    });
    expect(kill && eventLine(kill, CTX)?.text).toBe('FPV 1 hit the AA team: destroyed (75%).');
    expect(dud && eventLine(dud, CTX)?.tone).toBe('neutral');
    expect(jammed && eventLine(jammed, CTX)?.text).toMatch(/jamming/);
    expect(eventLine(SAMPLES.unitPlaced[0] ?? sample(SAMPLES.waveStarted, 0), CTX)?.text).toBe(
      'FPV spot placed (−8 supply).',
    );
    expect(eventLine(sample(SAMPLES.truckDispatched, 0), CTX)?.text).toBe(
      'Truck 1 left for FPV 1 with 2 crates (−4 supply).',
    );
    expect(eventLine(sample(SAMPLES.outpostBumped, 0), CTX)?.text).toBe(
      'An AA team stumbled onto Outpost 1!',
    );
    expect(eventLine(sample(SAMPLES.warehouseHit, 0), CTX)).toEqual({
      text: 'Raider reached the warehouse! 1 hit left.',
      tone: 'bad',
      important: true,
    });
    expect(eventLine(sample(SAMPLES.turnStarted, 0), CTX)).toEqual({
      text: 'Turn 3',
      tone: 'turn',
    });
    expect(eventLine(sample(SAMPLES.truckDelivered, 0), CTX)?.text).toBe(
      'Truck 1 delivered 2 drones to FPV 1.',
    );
  });

  it('falls back for units it does not know and for unknown event types', () => {
    const ctx = textContext([]);
    expect(eventLine({ type: 'uavReady', unitId: 42 }, ctx)?.text).toBe(
      'UAV of Unit 42 ready to launch.',
    );
    const odd = { type: 'mystery' } as unknown as GameEvent;
    expect(eventLine(odd, CTX)?.text).toBe('Unrecognised report (mystery).');
  });

  it('remembers units that the action destroyed', () => {
    const after = view(scenario({ units: [{ kind: 'recon', at: [5, 11] }] }));
    const ctx = textContext([UNITS_VIEW, after]);
    expect(ctx.unit(3)).toBe('Outpost 1');
    expect(ctx.unit(1)).toBe('FPV 1');
    // With the controller's numbers, names stay as first given.
    const labels = new Labels().with(after);
    expect(textContext([UNITS_VIEW], labels).unit(1)).toBe('Wing 1');
  });

  it('merges consecutive sightings into one line', () => {
    const spot = (kind: 'infantry' | 'raider', cause: 'sensor' | 'ambush'): GameEvent => ({
      type: 'enemySpotted',
      enemyId: 1,
      enemyKind: kind,
      hex: 1,
      cause,
    });
    const lines = logLines(
      [
        { type: 'turnStarted', wave: 1, turn: 2 },
        spot('infantry', 'sensor'),
        spot('raider', 'sensor'),
        spot('infantry', 'sensor'),
        spot('raider', 'ambush'),
        { type: 'enemyMoved', enemyId: 1, enemyKind: 'raider', from: 1, to: 2, tracked: true },
        sample(SAMPLES.truckAmbushed, 0),
        spot('raider', 'sensor'),
      ],
      CTX,
    );
    expect(lines.map((l) => l.text)).toEqual([
      'Turn 2',
      'Spotted: Infantry ×2, Raider.',
      'Truck 1 ambushed by a hidden infantry! 2 crates lost.',
      'Spotted: Raider.',
    ]);
  });

  it('classifies every event type as important or routine (event feed filter)', () => {
    expect(Object.keys(EVENT_IMPORTANT).sort()).toEqual(Object.keys(SAMPLES).sort());
    const important = new Set(
      ALL_SAMPLES.filter((e) => eventLine(e, CTX) !== null && isImportant(e)).map((e) => e.type),
    );
    expect([...important].sort()).toEqual(
      [
        // Losses of UAVs, game units and trucks.
        'uavDown',
        'uavCrashed',
        'unitAmbushed',
        'unitMined',
        'unitOverrun',
        'outpostDestroyed',
        'truckAmbushed',
        'truckOverrun',
        'truckMined',
        // Strike results and enemy units destroyed.
        'strike',
        'mineStrike',
        'fpvScouted',
        'enemyKilled',
        // Warehouse and outposts under attack, mines.
        'warehouseHit',
        'outpostDamaged',
        // Surprise attacks (DESIGN.md 6.10); the wave's last support units leaving.
        'outpostFired',
        'supportWithdrew',
        'outpostBumped',
        'outpostRevealed',
        'minePlanted',
        'mineRevealed',
        // A unit reached a new rank (DESIGN.md 6.32).
        'unitPromoted',
        // A new UAV waits for supply.
        'uavOrderWaiting',
        // A UAV watches enemy units; a new one that waits for an order (DESIGN.md 6.15).
        'uavFollowing',
        'uavTargetLost',
        'uavFollowEnded',
        // The wave starting and ending.
        'waveStarted',
        'waveCleared',
        'restocked',
        'survivalStarted',
        'gameOver',
      ].sort(),
    );
    // Every strike result is important: hit, kill, miss and jammed.
    for (const e of SAMPLES.strike) expect(eventLine(e, CTX)?.important).toBe(true);
    // Only a scout's reveal is important; opening fire is routine.
    const [fired, , scouted] = SAMPLES.outpostRevealed;
    expect(fired && eventLine(fired, CTX)?.important).toBeUndefined();
    expect(scouted && eventLine(scouted, CTX)?.important).toBe(true);
    // Routine: trucks, deployment steps, orders, toggles, restocks.
    for (const type of [
      'truckDispatched',
      'truckDelivered',
      'truckReturned',
      'unitReturned',
      'deploymentBegun',
      'unitArrived',
      'unitReady',
      'unitPlaced',
      'uavOrderPlaced',
      'priorityToggled',
      'lullRestock',
    ] as const) {
      for (const e of SAMPLES[type]) expect(isImportant(e), type).toBe(false);
    }
  });

  it('marks merged sightings as routine and keeps the importance of other lines', () => {
    const lines = logLines(
      [
        { type: 'enemySpotted', enemyId: 1, enemyKind: 'infantry', hex: 1, cause: 'sensor' },
        sample(SAMPLES.uavDown, 0),
        sample(SAMPLES.truckDelivered, 0),
      ],
      CTX,
    );
    expect(lines.map((l) => l.important === true)).toEqual([false, true, false]);
  });

  it('formats every event of real games', () => {
    const seen = new Set<GameEventType>();
    const check = (seed: string, policy: Parameters<typeof playGame>[1]): void => {
      let before = view(newGame(seed));
      playGame(newGame(seed), policy, {
        maxActions: 1500,
        onStep: (state, _action, events) => {
          const after = view(state);
          const visible = visibleEvents(events, state);
          for (const e of visible) seen.add(e.type);
          for (const line of logLines(visible, textContext([before, after]))) {
            expect(line.text).not.toMatch(BROKEN);
          }
          before = after;
        },
      });
    };
    check('text-greedy-1', greedyPolicy());
    check('text-greedy-2', greedyPolicy());
    check('text-random', randomPolicy(5, { strikeBias: 0.6, buildBias: 0.5 }));
    // The games exercise most of the event vocabulary.
    expect(seen.size).toBeGreaterThan(20);
  });
});

describe('the briefing of a new game (DESIGN.md 6.16)', () => {
  it('takes its numbers from the rules', () => {
    const line = (rules: typeof RULES, kind: string): string => {
      const b = briefing(rules);
      return [...b.own, ...b.enemies].find((e) => e.kind === kind)?.text ?? '';
    };
    expect(line(RULES, 'fpv')).toBe('Strike spotted targets up to 4 hexes away.');
    expect(line(RULES, 'armor')).toContain('Tough (3 HP)');
    expect(line(RULES, 'outpost')).toContain('Hidden until they fire or get revealed.');
    const { fpv } = RULES.units;
    const other = { ...RULES, units: { ...RULES.units, fpv: { ...fpv, range: 5 } } };
    expect(line(other, 'fpv')).toContain('up to 5 hexes away');
  });
});

describe('notice popups (DESIGN.md 6.9)', () => {
  it('merges the losses of one turn into one notice, with the UAVs to be ordered', () => {
    const events: GameEvent[] = [
      { type: 'uavDown', unitId: 2, center: 40, enemyId: null },
      {
        type: 'truckOverrun',
        truckId: 5,
        hex: 50,
        enemyId: null,
        enemyKind: 'raider',
        cargoLost: 1,
      },
      {
        type: 'unitAmbushed',
        unitId: 1,
        unitKind: 'fpv',
        hex: 60,
        enemyId: 9,
        enemyKind: 'infantry',
      },
    ];
    expect(alertTexts(events, CTX)).toEqual([
      {
        title: 'Losses this turn',
        lines: [
          `UAV of ${CTX.unit(2)} (AA fire), ${CTX.truck(5)} (overrun), ${CTX.unit(1)} (ambushed).`,
          `A new UAV is ordered at End turn: ${CTX.unit(2)}.`,
        ],
        tone: 'loss',
      },
    ]);
  });

  it('tells when a new UAV waits for supply, and stays quiet otherwise', () => {
    expect(alertTexts([{ type: 'uavOrderWaiting', unitId: 2, cost: 4 }], CTX)).toEqual([
      {
        title: 'New UAV waits for supply',
        lines: [
          `${CTX.unit(2)}: the pool cannot pay 4 supply for it yet.`,
          'A truck loads it as soon as supply allows.',
        ],
        tone: 'supply',
      },
    ]);
    expect(alertTexts([{ type: 'uavOrdered', unitId: 2, auto: false }], CTX)).toEqual([]);
  });
});

describe('reject reasons', () => {
  const reasons = Object.keys(en.reject) as RejectReason[];

  it.each(reasons)('has a sentence for %s', (reason) => {
    const text = rejectText(reason);
    expect(text).toBe(en.reject[reason]);
    expect(text).toMatch(/^[A-Z].*\.$/);
  });

  it('covers every reason the engine can return', () => {
    // Compile-time list: adding a reason to the engine breaks the type of `reject`.
    expect(reasons).toHaveLength(41);
    expect(new Set(Object.values(en.reject)).size).toBe(reasons.length);
  });

  it('adds numbers where they help', () => {
    expect(rejectText('outOfRange', { type: 'strike', unitId: 1, enemyId: 2 }, RULES)).toBe(
      'Out of FPV range (4 hexes).',
    );
    expect(rejectText('outOfRange', { type: 'launchUav', unitId: 1, hex: 2 }, RULES)).toBe(
      'Too far: the UAV must circle within 6 hexes of its wing.',
    );
    expect(rejectText('notEnoughSupply', { type: 'place', unit: 'recon', hex: 2 }, RULES)).toBe(
      'Not enough supply (needs 10).',
    );
    expect(rejectText('notEnoughSupply', { type: 'buyTruck' }, RULES)).toBe(
      'Not enough supply (a truck costs 6).',
    );
    expect(rejectText('notEnoughSupply', { type: 'orderUav', unitId: 1 }, RULES)).toBe(
      'Not enough supply.',
    );
    expect(rejectText('mystery' as RejectReason)).toBe('Not possible.');
  });

  it('summarises why no FPV spot can strike', () => {
    expect(noStrikeText([], RULES)).toBe('No FPV spot placed.');
    expect(noStrikeText(['notInWave', 'notInWave'], RULES)).toBe(
      'Strikes are possible during a wave.',
    );
    expect(noStrikeText(['outOfRange', 'outOfRange'], RULES)).toBe('No FPV spot within 4 hexes.');
    expect(noStrikeText(['noDrones', 'outOfRange', null], RULES)).toBe(
      'No FPV spot can strike now: 1 spot out of drones, 1 spot out of range.',
    );
    expect(noStrikeText(['alreadyLaunched', 'alreadyLaunched'], RULES)).toBe(
      'No FPV spot can strike now: 2 spots already launched this turn.',
    );
    expect(noStrikeText(['enemyNotVisible'], RULES)).toBe(
      'No FPV spot can strike now: 1 spot: that enemy is not in sight.',
    );
  });
});

describe('names and status texts', () => {
  it('keeps acronyms inside sentences', () => {
    expect(inSentence('AA team')).toBe('AA team');
    expect(inSentence('EW truck')).toBe('EW truck');
    expect(inSentence('Infantry')).toBe('infantry');
    expect(inSentence('')).toBe('');
    expect(plural(1, 'hex', 'hexes')).toBe('1 hex');
    expect(plural(0, 'turn')).toBe('0 turns');
  });

  it('reads names and letters from the rules, with fallbacks for unknown kinds', () => {
    expect(enemyKindName('aa')).toBe('AA team');
    expect(enemyLetter('armor')).toBe('T');
    expect(enemyLetter('drone swarm')).toBe('D');
    expect(enemyKindName('drone swarm')).toBe('Drone swarm');
    expect(enemyDescription('drone swarm', RULES)).toBe('Unknown enemy type.');
    expect(unitKindName('outpost')).toBe('Hidden outpost');
    expect(unitKindName('mortar')).toBe('Mortar');
    expect(terrainName('ford')).toBe('Ford (river crossing)');
    expect(terrainName('forest')).toBe('Forest');
    for (const kind of ['fpv', 'recon', 'outpost']) {
      expect(unitDescription(kind, RULES)).not.toMatch(BROKEN);
    }
    expect(unitDescription('mortar', RULES)).toBe('Mortar');
  });

  it('logs UAV orders as plans with their timing', () => {
    const [launch, retask, recall] = SAMPLES.uavOrderPlaced;
    expect(launch && eventLine(launch, CTX)?.text).toBe(
      'Wing 1 will launch its UAV at End turn (planned).',
    );
    expect(retask && eventLine(retask, CTX)?.text).toBe(
      'Wing 1 will move its UAV at End turn (planned).',
    );
    expect(recall && eventLine(recall, CTX)?.text).toBe(
      'Wing 1 will recall its UAV at End turn (planned).',
    );
    const planning = { ...CTX, planning: true };
    expect(launch && eventLine(launch, planning)?.text).toBe(
      'Wing 1 will launch its UAV when the wave starts (planned).',
    );
  });

  it('describes truck and supply states', () => {
    const truck = (t: Partial<TruckView>): TruckView => ({
      id: 4,
      hex: 0,
      status: 'idle',
      targetUnitId: null,
      cargo: 0,
      route: [],
      ...t,
    });
    expect(truckStatusText(truck({}), CTX)).toBe('Idle at the warehouse');
    expect(truckStatusText(truck({ status: 'outbound', targetUnitId: 1, cargo: 2 }), CTX)).toBe(
      'To FPV 1, 2 crates',
    );
    expect(truckStatusText(truck({ status: 'outbound', targetUnitId: 1, route: null }), CTX)).toBe(
      'To FPV 1 (no safe route, waiting)',
    );
    expect(truckStatusText(truck({ status: 'returning', cargo: 1 }), CTX)).toBe(
      'Returning, 1 crate',
    );

    const fpv: UnitView = sample(UNITS_VIEW.units, 0);
    expect(supplyStatusText({ ...fpv, servedBy: 4 }, CTX)).toBe('Truck 1 on the way');
    expect(supplyStatusText({ ...fpv, servedBy: null, reachable: true }, CTX)).toBe(
      'a truck can reach it',
    );
    expect(supplyStatusText({ ...fpv, servedBy: null, reachable: false }, CTX)).toBe(
      'no truck route',
    );
  });

  it('labels turns and the end of the game', () => {
    const planning = view(newGame('labels'));
    expect(turnLabel(planning)).toBe('PLAN');
    expect(turnLabel({ ...planning, phase: 'wave', turn: 4 })).toBe('T4');
    expect(turnLabel({ ...planning, phase: 'over' })).toBe('OVER');
    expect(waveLabel({ ...planning, wave: 3 })).toBe(`W3/${planning.totalWaves}`);
    expect(waveLabel({ ...planning, wave: 12, totalWaves: null })).toBe('W12');
    expect(shortIntel(planning)).toMatch(/^~\d+ enemies( · [A-Z][a-z-]+(, [A-Z][a-z-]+)*)?$/);
    expect(intelLine(planning)).toMatch(/^~\d+ enemy units( · [A-Z][a-z-]+(, [A-Z][a-z-]+)*)?$/);
    expect(outcomeTitle('victory')).toBe('Territory held');
    expect(outcomeTitle('defeat')).toBe('Warehouse lost');
    expect(outcomeSummary({ ...planning, outcome: 'defeat', wave: 3 })).toMatch(
      /^You held out until wave 3 of \d+\. 0 enemy units destroyed\.$/,
    );
    expect(outcomeSummary({ ...planning, outcome: 'defeat', wave: 12, totalWaves: null })).toBe(
      'You held out until wave 12. 0 enemy units destroyed.',
    );
    expect(outcomeSummary({ ...planning, outcome: 'victory' })).toMatch(/^All \d+ waves stopped/);
    expect(statLines(planning.stats)).toHaveLength(6);
  });

  it('explains the rules with numbers from the data', () => {
    const parts = howToPlay(RULES, 8, new Set(ENEMY_KINDS));
    expect(parts.map((p) => p.title)).toEqual([null, 'Map key', 'Controls']);
    const items = parts.flatMap((p) => p.items);
    const byTerm = new Map(items.map((i) => [i.term, i.text]));
    const text = items.map((i) => `${i.term}: ${i.text}`).join('\n');
    expect(text).not.toMatch(BROKEN);
    expect(new Set(items.map((i) => i.term)).size).toBe(items.length);
    expect(byTerm.get('Goal')).toBe('Survive 8 waves. Your warehouse can take **3 hits**.');
    expect(byTerm.get('Deployment')).toContain('(3 move/turn)');
    expect(byTerm.get('Supply')).toBe(
      '**+5** per turn, **+8** per wave clear. **Max 30** (extra is lost).',
    );
    expect(byTerm.get('Enemy memory')).toContain(
      'look for easy targets or breaches in your defense',
    );
    expect(byTerm.get('Mines')).toContain('an FPV strike clears one');
    expect(byTerm.get('Keys')).toContain('`Enter` End/Start');
    // Income and bonus are named together when they are the same.
    const economy = { ...RULES.economy, waveBonus: RULES.economy.incomePerTurn };
    const other = howToPlay({ ...RULES, economy }, 8, new Set(ENEMY_KINDS));
    const supply = other.flatMap((p) => p.items).find((i) => i.term === 'Supply');
    expect(supply?.text).toContain('**+5** per turn and per wave clear.');
    expect(ruleText('strike', RULES)).toContain('After 2 misses in a row a spot gets +15%');
  });

  it('keeps every line of How to play short', () => {
    for (const { term, text } of howToPlay(RULES, 10, kindsIn(WAVES)).flatMap((p) => p.items)) {
      expect(text.length, term).toBeLessThanOrEqual(170);
    }
  });

  it('leaves out enemy kinds that no wave has (DESIGN.md 6.12)', () => {
    const items = howToPlay(RULES, 10, kindsIn(WAVES)).flatMap((p) => p.items);
    expect(items.map((i) => i.term)).not.toContain('Mines');
    expect(items.map((i) => i.text).join(' ')).not.toMatch(/sapper/i);
  });

  it('gives an enemy unit’s attack on outposts, if it has one', () => {
    expect(enemyDescription('armor', RULES)).toContain('65% of the time for 2 damage');
    expect(enemyDescription('scout', RULES)).not.toContain('damage');
  });
});

describe('UAV state visibility', () => {
  const wing = (uav: Parameters<typeof lastFlightTurn>[0], phase: 'wave' | 'planning' = 'wave') =>
    view(scenario({ phase, turn: 16, units: [{ kind: 'recon', at: [5, 11], uav }] }));

  it('warns once when a UAV enters its last turn of flight', () => {
    const before = wing({ status: 'flying', center: 40, turnsLeft: 2 });
    const after = wing({ status: 'flying', center: 40, turnsLeft: 1 });
    const ctx = textContext([after]);
    expect(lastFlightTurn({ status: 'flying', center: 40, turnsLeft: 1 }, 'wave')).toBe(true);
    expect(lastFlightTurn({ status: 'flying', center: 40, turnsLeft: 1 }, 'planning')).toBe(false);
    expect(lastFlightTurn({ status: 'recharging', turnsLeft: 1 }, 'wave')).toBe(false);
    expect(lastFlightLines(before, after, ctx)).toEqual([
      { text: 'Wing 1: UAV returns to recharge after this turn', tone: 'neutral', important: true },
    ]);
    // Not again on the same turn (e.g. after a toggle).
    expect(lastFlightLines(after, after, ctx)).toEqual([]);
  });

  it('describes recharge progress from the timer in the view', () => {
    // Just landed: turn 1 of 3, ready 3 turns later.
    expect(rechargeProgress(3, 3)).toEqual({ step: 1, total: 3 });
    expect(rechargeProgress(1, 3)).toEqual({ step: 3, total: 3 });
    // A longer recharge stretches the whole.
    expect(rechargeProgress(4, 3)).toEqual({ step: 1, total: 4 });
    expect(rechargeText(2, 3, 2, { phase: 'wave', turn: 17 })).toBe('Turn 2 of 3 · ready T19');
    expect(rechargeText(1, 3, 3, { phase: 'planning', turn: 0 })).toBe('Turn 1 of 3');
  });
});

describe('scouts, sappers, mines and strikes', () => {
  it('labels the STRIKE button with the hit chance', () => {
    expect(strikeLabel(0.75)).toBe('STRIKE 75%');
    expect(strikeLabel(0.9)).toBe('STRIKE 90%');
  });

  it('writes timing tags of deployment orders (DESIGN.md 6.6)', () => {
    expect(moveTimingText(4, true)).toBe('pack 1 · travel 4 · dig in 1');
    expect(moveTimingText(2, false)).toBe('travel 2 · dig in 1');
    expect(moveTimingText(null, true)).toBe('pack 1 · no route · dig in 1');
    expect(returnTimingText(12, 8)).toBe('pack 1 · travel 12 · +8 on arrival');
    const unit = { deploy: 'travelling', destination: 30, route: [1, 2] } as const;
    expect(readyBadgeText(unit, 16, 1, 99)).toBe('ready T18');
    expect(readyBadgeText({ ...unit, deploy: 'packing' }, 16, 2, 99)).toBe('ready T19');
    expect(readyBadgeText({ ...unit, destination: 99 }, 16, 2, 99)).toBe('home T18');
    expect(readyBadgeText({ ...unit, deploy: 'diggingIn' }, 16, 0, 99)).toBe('digging in');
    expect(readyBadgeText(unit, 16, null, 99)).toBe('no route');
    // Orders given during a wave (6.31): from the next turn on, a move packs up first.
    expect(readyBadgeText({ ...unit, deploy: 'reserve' }, 16, 1, 99)).toBe('ready T18');
    expect(readyBadgeText({ ...unit, deploy: 'ready' }, 16, 1, 99)).toBe('ready T19');
    expect(
      readyBadgeText({ deploy: 'ready', destination: null, route: null }, 16, null, 99),
    ).toBeNull();
  });

  it('describes the streak protection status of an FPV spot', () => {
    expect(streakStatusText({ dudStreak: 0, streakBonus: 0 }, RULES)).toBeNull();
    expect(streakStatusText({ dudStreak: 1, streakBonus: 0 }, RULES)).toBe(
      '1 miss in a row: one more for +15%',
    );
    expect(streakStatusText({ dudStreak: 3, streakBonus: 0.15 }, RULES)).toBe(
      '3 misses in a row: +15% until it hits',
    );
  });

  it('gives tips for scouts and sappers only, and describes mines', () => {
    expect(enemyTip('scout', RULES)).toMatch(/^Airborne: .*outposts never fire at it/);
    expect(enemyTip('sapper', RULES)).toContain('hidden until a sensor spots the hex');
    expect(enemyTip('sapper', RULES)).toContain('within 2 hexes');
    for (const kind of ['infantry', 'raider', 'armor', 'aa', 'ew', 'drone swarm']) {
      expect(enemyTip(kind, RULES)).toBeNull();
    }
    expect(mineDescription()).toContain('An FPV strike clears it');
    expect(enemyDescription('scout', RULES)).toContain('revealing outposts');
    expect(enemyDescription('sapper', RULES)).toContain('Mines hexes your trucks used');
  });
});

describe('log lines and reject reasons in Ukrainian', () => {
  beforeAll(() => {
    setLanguage('uk');
  });
  afterAll(() => {
    setLanguage('en');
  });

  it('says every event the English log says, without missing values or English words', () => {
    const ctx = textContext([UNITS_VIEW]);
    for (const ev of ALL_SAMPLES) {
      const line = eventLine(ev, ctx);
      setLanguage('en');
      const english = eventLine(ev, ctx);
      setLanguage('uk');
      expect(line === null, ev.type).toBe(english === null);
      if (line === null) continue;
      expect(line.text, ev.type).not.toMatch(BROKEN);
      expect(line.text.replace(/\b(FPV|HP)\b/g, ''), ev.type).not.toMatch(/[A-Za-z]/);
    }
  });

  it('names units first, by the names the owner chose', () => {
    const ctx = textContext([UNITS_VIEW]);
    expect(eventLine(sample(SAMPLES.strike, 1), ctx)?.text).toBe(
      'FPV 1 · Перехоплювачі: знищено (75%).',
    );
    expect(uk.names.enemy).toMatchObject({
      infantry: 'Підри',
      raider: 'Мотопідр',
      aa: 'Перехоплювачі',
      ew: 'РЕБ прикриття',
      scout: 'Підркрило',
    });
    expect(unitKindName('recon')).toBe('Розвідкрило');
  });

  it('has its own sentence for every reject reason', () => {
    const said = (Object.keys(en.reject) as RejectReason[]).map((r) => rejectText(r));
    expect(new Set(said).size).toBe(said.length);
    for (const text of said) {
      expect(text).toMatch(/^[А-ЯІЇЄҐF].*\.$/);
      expect(text.replace(/FPV/g, '')).not.toMatch(/[A-Za-z]/);
    }
  });
});
