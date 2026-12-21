/**
 * Player-facing text of the client (src/client/text.ts): a log line (or a
 * deliberate silence) for every engine event type, a message for every reject
 * reason, and the helpers the panels use.
 */
import { describe, expect, it } from 'vitest';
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
import {
  EVENT_TEXT,
  REJECT_TEXT,
  enemyDescription,
  enemyKindName,
  enemyLetter,
  enemyTip,
  eventLine,
  howToPlay,
  inSentence,
  listOr,
  logLines,
  mineDescription,
  noStrikeText,
  outcomeSummary,
  outcomeTitle,
  plural,
  rejectText,
  statLines,
  streakStatusText,
  strikeLabel,
  supplyStatusText,
  terrainName,
  textContext,
  truckStatusText,
  turnLabel,
  uavStatusText,
  unitDescription,
  unitKindName,
  unitName,
} from '../../src/client/text.ts';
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
 * fail to compile when the engine adds an event type, as `EVENT_TEXT` does.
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
  uavRetasked: [{ type: 'uavRetasked', unitId: 2, center: 41 }],
  uavRecalled: [
    { type: 'uavRecalled', unitId: 2, rechargeTurns: 2 },
    { type: 'uavRecalled', unitId: 2, rechargeTurns: 0 },
  ],
  uavOrdered: [{ type: 'uavOrdered', unitId: 2 }],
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
  uavReady: [{ type: 'uavReady', unitId: 2 }],
  enemySpawned: [{ type: 'enemySpawned', enemyId: 9, enemyKind: 'raider', hex: 2, sector: 'N' }],
  enemyMoved: [
    { type: 'enemyMoved', enemyId: 9, enemyKind: 'raider', from: 2, to: 13, tracked: true },
  ],
  enemySpotted: [
    { type: 'enemySpotted', enemyId: 9, enemyKind: 'ew', hex: 13, cause: 'sensor' },
    { type: 'enemySpotted', enemyId: 9, enemyKind: 'ew', hex: 13, cause: 'ambush' },
  ],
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
      outcome: 'miss',
    },
  ],
  outpostDamaged: [
    {
      type: 'outpostDamaged',
      unitId: 3,
      hex: 5,
      damage: 1,
      hp: 2,
      enemyId: null,
      enemyKind: 'infantry',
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
  gameOver: [
    { type: 'gameOver', outcome: 'victory' },
    { type: 'gameOver', outcome: 'defeat' },
  ],
};

/** Event types that are shown on the map or in the header instead of the log. */
const SILENT: ReadonlySet<GameEventType> = new Set([
  'enemySpawned',
  'enemyMoved',
  'outpostFired',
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
    expect(Object.keys(EVENT_TEXT).sort()).toEqual(Object.keys(SAMPLES).sort());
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
      ]
        .map((e) => JSON.stringify(e))
        .sort(),
    );
  });

  it('names units, enemies and trucks', () => {
    const [hit, kill, dud, jammed] = SAMPLES.strike;
    expect(hit && eventLine(hit, CTX)).toEqual({
      text: 'FPV hit the AA team (75% shot).',
      tone: 'good',
    });
    expect(kill && eventLine(kill, CTX)?.text).toBe('FPV strike destroyed the AA team.');
    expect(dud && eventLine(dud, CTX)?.tone).toBe('neutral');
    expect(jammed && eventLine(jammed, CTX)?.text).toMatch(/jamming/);
    expect(eventLine(SAMPLES.unitPlaced[0] ?? sample(SAMPLES.waveStarted, 0), CTX)?.text).toBe(
      'FPV spot placed (−8 supply).',
    );
    expect(eventLine(sample(SAMPLES.truckDispatched, 0), CTX)?.text).toBe(
      'Truck #4 dispatched to FPV spot #1 with 2 crates (−4 supply).',
    );
    expect(eventLine(sample(SAMPLES.outpostBumped, 0), CTX)?.text).toBe(
      'An AA team stumbled onto Hidden outpost #3!',
    );
    expect(eventLine(sample(SAMPLES.warehouseHit, 0), CTX)).toEqual({
      text: 'Raider reached the warehouse! 1 hit left.',
      tone: 'bad',
    });
    expect(eventLine(sample(SAMPLES.turnStarted, 0), CTX)).toEqual({
      text: 'Turn 3',
      tone: 'turn',
    });
    expect(eventLine(sample(SAMPLES.truckDelivered, 0), CTX)?.text).toBe(
      'Truck #4 delivered 2 drones to FPV spot #1.',
    );
  });

  it('falls back for units it does not know and for unknown event types', () => {
    const ctx = textContext([]);
    expect(eventLine({ type: 'uavReady', unitId: 42 }, ctx)?.text).toBe(
      'UAV of Unit #42 ready to launch.',
    );
    const odd = { type: 'mystery' } as unknown as GameEvent;
    expect(eventLine(odd, CTX)?.text).toBe('Unrecognised report (mystery).');
  });

  it('remembers units that the action destroyed', () => {
    const after = view(scenario({ units: [{ kind: 'recon', at: [5, 11] }] }));
    const ctx = textContext([UNITS_VIEW, after]);
    expect(ctx.unit(3)).toBe('Hidden outpost #3');
    expect(ctx.unit(1)).toBe('Recon wing #1');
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
      'Truck #4 ambushed by a hidden infantry! 2 crates lost.',
      'Spotted: Raider.',
    ]);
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

describe('reject reasons', () => {
  const reasons = Object.keys(REJECT_TEXT) as RejectReason[];

  it.each(reasons)('has a sentence for %s', (reason) => {
    const text = rejectText(reason);
    expect(text).toBe(REJECT_TEXT[reason]);
    expect(text).toMatch(/^[A-Z].*\.$/);
  });

  it('covers every reason the engine can return', () => {
    // Compile-time list: adding a reason to the engine breaks REJECT_TEXT's type.
    expect(reasons).toHaveLength(29);
    expect(new Set(Object.values(REJECT_TEXT)).size).toBe(reasons.length);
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
    expect(enemyKindName('aa', RULES)).toBe('AA team');
    expect(enemyLetter('armor', RULES)).toBe('T');
    expect(enemyLetter('drone swarm', RULES)).toBe('D');
    expect(enemyKindName('drone swarm', RULES)).toBe('Drone swarm');
    expect(enemyDescription('drone swarm', RULES)).toBe('Unknown enemy type.');
    expect(unitKindName('outpost', RULES)).toBe('Hidden outpost');
    expect(unitKindName('mortar', RULES)).toBe('Mortar');
    expect(unitName({ id: 4, kind: 'fpv' }, RULES)).toBe('FPV spot #4');
    expect(terrainName('ford', RULES)).toBe('Ford');
    for (const kind of ['fpv', 'recon', 'outpost']) {
      expect(unitDescription(kind, RULES)).not.toMatch(BROKEN);
    }
    expect(unitDescription('mortar', RULES)).toBe('Mortar');
  });

  it('logs UAV orders as plans with their timing', () => {
    const [launch, retask, recall] = SAMPLES.uavOrderPlaced;
    expect(launch && eventLine(launch, CTX)?.text).toBe(
      'Recon wing #2 will launch its UAV at End turn (planned).',
    );
    expect(retask && eventLine(retask, CTX)?.text).toBe(
      'Recon wing #2 will move its UAV at End turn (planned).',
    );
    expect(recall && eventLine(recall, CTX)?.text).toBe(
      'Recon wing #2 will recall its UAV at End turn (planned).',
    );
    const planning = { ...CTX, planning: true };
    expect(launch && eventLine(launch, planning)?.text).toBe(
      'Recon wing #2 will launch its UAV when the wave starts (planned).',
    );
  });

  it('describes UAV, truck and supply states', () => {
    expect(uavStatusText({ status: 'ready' })).toBe('Ready to launch');
    expect(uavStatusText({ status: 'flying', center: 3, turnsLeft: 1 })).toBe(
      'Flying, 1 turn of battery',
    );
    expect(uavStatusText({ status: 'recharging', turnsLeft: 2 })).toBe('Recharging, 2 turns');
    expect(uavStatusText({ status: 'lost', ordered: true })).toBe('Shot down, replacement ordered');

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
      'To FPV spot #1, 2 crates',
    );
    expect(truckStatusText(truck({ status: 'outbound', targetUnitId: 1, route: null }), CTX)).toBe(
      'To FPV spot #1 (no safe route, waiting)',
    );
    expect(truckStatusText(truck({ status: 'returning', cargo: 1 }), CTX)).toBe(
      'Returning, 1 crate',
    );

    const fpv: UnitView = sample(UNITS_VIEW.units, 0);
    expect(supplyStatusText({ ...fpv, servedBy: 4 })).toBe('Truck #4 on the way');
    expect(supplyStatusText({ ...fpv, servedBy: null, reachable: true })).toBe(
      'Trucks can reach it',
    );
    expect(supplyStatusText({ ...fpv, servedBy: null, reachable: false })).toBe(
      'Cut off: no truck route',
    );
  });

  it('labels turns and the end of the game', () => {
    const planning = view(newGame('labels'));
    expect(turnLabel(planning)).toBe('Plan');
    expect(turnLabel({ ...planning, phase: 'wave', turn: 4 })).toBe('4');
    expect(turnLabel({ ...planning, phase: 'over' })).toBe('Over');
    expect(outcomeTitle('victory')).toBe('Territory held');
    expect(outcomeTitle('defeat')).toBe('Warehouse lost');
    expect(outcomeSummary({ ...planning, outcome: 'defeat', wave: 3 })).toMatch(
      /^You held out until wave 3 of \d+\. 0 enemies destroyed\.$/,
    );
    expect(outcomeSummary({ ...planning, outcome: 'victory' })).toMatch(/^All \d+ waves stopped/);
    expect(statLines(planning.stats)).toHaveLength(6);
  });

  it('explains the rules with numbers from the data', () => {
    const items = howToPlay(RULES, 8);
    const text = items.map((i) => `${i.term}: ${i.text}`).join('\n');
    expect(text).not.toMatch(BROKEN);
    expect(text).toContain('Hold the warehouse for 8 waves');
    expect(text).toContain('A truck carries 2 crates');
    expect(text).toContain('up to 4');
    expect(text).toContain('A AA team');
    expect(new Set(items.map((i) => i.term)).size).toBe(items.length);
  });

  it('explains scout drones, sappers, mines and streak protection', () => {
    const items = howToPlay(RULES, 10);
    const byTerm = new Map(items.map((i) => [i.term, i.text]));
    expect(byTerm.get('Goal')).toContain('for 10 waves');
    expect(byTerm.get('Scout drones')).toContain('within 2 hexes');
    expect(byTerm.get('Scout drones')).toContain('ground shadow');
    expect(byTerm.get('Sappers and mines')).toContain('in the last 5 turns');
    expect(byTerm.get('Sappers and mines')).toContain('tap the mine to clear it');
    expect(byTerm.get('FPV spot')).toContain('Select an FPV spot first');
    expect(byTerm.get('Recon wing')).toContain('until End turn');
    expect(byTerm.get('Supply')).toContain('+5 every wave turn');
    expect([...byTerm.values()].join(' ')).not.toMatch(/village|raided|raids/i);
    expect(byTerm.get('FPV spot')).toContain('After 2 duds in a row');
    expect(byTerm.get('FPV spot')).toContain('+15% hit chance');
    expect(byTerm.get('Enemy types')).toContain('S scout drone:');
    expect(byTerm.get('Enemy types')).toContain('P sapper:');
  });
});

describe('scouts, sappers, mines and strikes', () => {
  it('labels Strike buttons with odds, jamming and the streak bonus', () => {
    expect(strikeLabel(0.75, false, 0)).toBe('Strike · 75% hit');
    expect(strikeLabel(0.4, true, 0)).toBe('Strike · 40% hit (jammed)');
    expect(strikeLabel(0.9, false, 0.15)).toBe('Strike · 90% hit (+15% streak)');
    expect(strikeLabel(0.55, true, 0.15)).toBe('Strike · 55% hit (jammed, +15% streak)');
  });

  it('describes the streak protection status of an FPV spot', () => {
    expect(streakStatusText({ dudStreak: 0, streakBonus: 0 }, RULES)).toBeNull();
    expect(streakStatusText({ dudStreak: 1, streakBonus: 0 }, RULES)).toBe(
      '1 dud in a row: one more and strikes get +15%',
    );
    expect(streakStatusText({ dudStreak: 3, streakBonus: 0.15 }, RULES)).toBe(
      '+15% hit chance until a strike hits (3 duds in a row)',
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

  it('lists sectors with commas and "or"', () => {
    expect(listOr([])).toBe('');
    expect(listOr(['north'])).toBe('north');
    expect(listOr(['north', 'west'])).toBe('north or west');
    expect(listOr(['north-west', 'north', 'east'])).toBe('north-west, north or east');
  });
});
