/**
 * What the client says and when: which engine events become field-log lines
 * and how they read (good, bad, neutral), notices, the status of units and
 * trucks, and the labels of the top bar. The words themselves are in the
 * language files (`i18n/en.ts`, `i18n/uk.ts`); this module only chooses among
 * them, so its logic is the same in every language.
 *
 * Exhaustiveness: {@link EVENT_TONE} and {@link EVENT_IMPORTANT} are complete
 * records over `GameEventType`, and every language file must have a text for
 * every logged event and every `RejectReason`, so adding one to the engine
 * fails the type check until it has a text.
 *
 * @module
 */
import { UNIT_RANKS } from '../core/index.ts';
import type {
  Action,
  EnemyKind,
  EventOfType,
  GameEvent,
  GameEventType,
  GameStats,
  Outcome,
  PlayerRules,
  PlayerView,
  RejectReason,
  SectorId,
  TruckView,
  UavState,
  UnitRank,
  UnitView,
} from '../core/index.ts';
import {
  capitalize,
  txt,
  type Briefing,
  type HelpSection,
  type QuestionText,
  type RuleTopic,
  type SilentEvent,
  type TextContext,
} from './i18n/index.ts';
import { Labels } from './labels.ts';

export { capitalize, pct, sizeText } from './i18n/index.ts';
export type {
  Briefing,
  BriefingEntry,
  HelpItem,
  HelpSection,
  QuestionText,
  RuleTopic,
  TextContext,
} from './i18n/index.ts';

/** How a log line or notice reads: good news, bad news, neutral, or a turn divider. */
export type Tone = 'good' | 'bad' | 'neutral' | 'turn';

/** One line of the field log. */
export interface LogLine {
  readonly text: string;
  readonly tone: Tone;
  /**
   * Shown in the event feed and in the field log by default; routine lines
   * (deliveries, moves, order confirmations) only with the log's "Show all"
   * (docs/UI.md section 3). Missing means routine.
   */
  readonly important?: boolean;
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** An entry of a text table by a key the table may not know. */
function entry<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Player-facing name of a spawn sector, e.g. "north-west". */
export function sectorName(id: SectorId): string {
  return entry(txt.names.sector, id) ?? id;
}

/** Short label of a unit kind for buttons. */
export function shortUnitName(kind: string): string {
  return entry(txt.names.unit, kind) ?? capitalize(kind);
}

/** Display name of a unit kind, e.g. "Hidden outpost". */
export function unitKindName(kind: string): string {
  return entry(txt.names.unitFull, kind) ?? capitalize(kind);
}

/** Number of chevrons of a rank: none for a Newbie, three for Elite (DESIGN.md 6.32). */
export function chevrons(rank: UnitRank): number {
  return UNIT_RANKS.indexOf(rank);
}

/** Display name of an enemy kind, e.g. "AA team". */
export function enemyKindName(kind: string): string {
  return entry(txt.names.enemy, kind) ?? capitalize(kind);
}

/** What an enemy kind does (one line), or `null` for a kind without one (DESIGN.md 6.8). */
export function enemyRole(kind: string): string | null {
  return entry(txt.enemyRole, kind) ?? null;
}

/** Map letter of an enemy kind (else the first letter of the kind). */
export function enemyLetter(kind: string): string {
  return entry(txt.names.enemyLetter, kind) ?? (kind.charAt(0).toUpperCase() || '?');
}

/** Display name of a terrain id, e.g. "Open field" or "Ford (river crossing)". */
export function terrainName(id: string): string {
  return entry(txt.names.terrain, id) ?? capitalize(id);
}

/**
 * A {@link TextContext} that knows every unit and truck of the given views.
 * Pass the views before and after an action so units destroyed by it still
 * have names. Names come from `labels` (the controller's per-kind numbers,
 * e.g. `FPV 4`); without them, units and trucks are numbered per kind in id
 * order.
 */
export function textContext(views: readonly PlayerView[], labels?: Labels): TextContext {
  const last = views[views.length - 1];
  let names = labels ?? new Labels();
  for (const v of views) names = names.with(v);
  return {
    unit: (id) => names.name(id, txt.names.unknownUnit(id)),
    truck: (id) => names.name(id, txt.names.unknownTruck(id)),
    enemy: enemyKindName,
    unitKind: unitKindName,
    dronesPerCrate: last?.rules.logistics.dronesPerCrate ?? 1,
    planning: last?.phase === 'planning',
  };
}

// ---------------------------------------------------------------------------
// Field log
// ---------------------------------------------------------------------------

/** The tone of the log line of an event, or `null` for an event that is not logged. */
export type EventTone<K extends GameEventType> = Tone | ((ev: EventOfType<K>) => Tone | null);

/**
 * How every engine event reads in the field log. `null`, and every
 * {@link SilentEvent}, is not logged: movement (animated on the map), income
 * (in the header), outpost shots (floating text) and events another line
 * already covers.
 */
export const EVENT_TONE: {
  readonly [K in GameEventType]: K extends SilentEvent ? null : EventTone<K>;
} = {
  unitPlaced: 'neutral',
  placementCancelled: 'neutral',
  unitOrdered: 'neutral',
  unitOrderCancelled: 'neutral',
  deploymentBegun: 'neutral',
  unitMoved: null,
  unitArrived: 'neutral',
  unitReady: 'good',
  unitReturned: 'good',
  unitBlocked: 'neutral',
  unitAmbushed: 'bad',
  unitMined: 'bad',
  waveStarted: 'neutral',
  strike: (e) => (e.outcome === 'dud' ? 'neutral' : 'good'),
  // What it found follows as sightings and the strike.
  fpvScouted: (e) => (e.found > 0 ? 'good' : 'neutral'),
  uavOrderPlaced: 'neutral',
  uavOrderCancelled: 'neutral',
  uavLaunched: 'neutral',
  // Flying from point to point is the routine of a mission: the map shows it.
  uavRetasked: (e) => (e.mission ? null : 'neutral'),
  uavRecalled: 'neutral',
  uavOrdered: 'neutral',
  missionChanged: 'neutral',
  missionHoldToggled: 'neutral',
  autoLaunchSet: 'neutral',
  watchContactsToggled: 'neutral',
  uavFollowing: 'neutral',
  uavTargetLost: 'bad',
  // A destroyed target has its own line.
  uavFollowEnded: (e) => (e.cause === 'gone' ? 'neutral' : 'bad'),
  holdFireToggled: 'neutral',
  priorityToggled: 'neutral',
  holdConvoyToggled: 'neutral',
  truckBought: 'good',
  truckRecalled: 'neutral',
  uavOrderWaiting: 'bad',
  turnStarted: 'turn',
  uavDown: 'bad',
  uavLanded: 'neutral',
  uavCrashed: 'bad',
  unitPromoted: 'good',
  uavReady: 'good',
  enemySpawned: null,
  enemyMoved: null,
  enemySpotted: (e) => (e.cause === 'ambush' ? null : 'neutral'),
  enemyKilled: (e) => (e.by === 'outpost' ? 'good' : null),
  outpostBumped: 'bad',
  outpostRevealed: (e) => (e.cause === 'fired' ? 'neutral' : e.cause === 'scouted' ? 'bad' : null),
  // Without a surprise attack, floating texts show the exchange of fire.
  outpostFired: (e) => (!e.surprise ? null : e.outcome === 'miss' ? 'neutral' : 'good'),
  outpostDamaged: 'bad',
  outpostMissed: 'neutral',
  outpostDestroyed: 'bad',
  unitOverrun: 'bad',
  warehouseHit: 'bad',
  income: null,
  truckJoined: 'good',
  truckDispatched: 'neutral',
  truckMoved: null,
  truckDelivered: 'good',
  truckTurnedBack: (e) => (e.reason === 'targetLost' ? 'neutral' : null),
  truckReturned: 'neutral',
  truckBlocked: 'neutral',
  truckAmbushed: 'bad',
  truckOverrun: 'bad',
  supportWithdrew: 'neutral',
  enemyLeft: 'neutral',
  minePlanted: 'bad',
  mineRevealed: 'neutral',
  mineStrike: (e) => (e.outcome === 'cleared' ? 'good' : 'neutral'),
  truckMined: 'bad',
  minesSwept: (e) => (e.hexes.length > 0 ? 'neutral' : null),
  waveCleared: 'good',
  lullRestock: 'good',
  restocked: 'good',
  survivalStarted: 'good',
  gameOver: (e) => (e.outcome === 'victory' ? 'good' : 'bad'),
};

/** Classifies one event of type `K`: `true` is important, `false` routine. */
export type EventImportance<K extends GameEventType> = boolean | ((ev: EventOfType<K>) => boolean);

/**
 * Which logged events are important (event feed and the default field log)
 * and which are routine (field log with "Show all" only). Important: losses
 * of UAVs, game units and trucks, strike results, enemy units destroyed,
 * warehouse and outpost hits, mines, and the wave starting and ending.
 * Routine: orders, toggles, truck trips, deployment steps, UAV launches and
 * timers, restocks and sightings. Exhaustive like {@link EVENT_TONE}.
 */
export const EVENT_IMPORTANT: { readonly [K in GameEventType]: EventImportance<K> } = {
  unitPlaced: false,
  placementCancelled: false,
  unitOrdered: false,
  unitOrderCancelled: false,
  deploymentBegun: false,
  unitMoved: false,
  unitArrived: false,
  unitReady: false,
  unitReturned: false,
  unitBlocked: false,
  unitAmbushed: true,
  unitMined: true,
  waveStarted: true,
  strike: true,
  fpvScouted: true,
  uavOrderPlaced: false,
  uavOrderCancelled: false,
  uavLaunched: false,
  uavRetasked: false,
  uavRecalled: false,
  uavOrdered: false,
  missionChanged: false,
  missionHoldToggled: false,
  autoLaunchSet: false,
  watchContactsToggled: false,
  uavFollowing: true,
  uavTargetLost: true,
  uavFollowEnded: (e) => e.cause !== 'gone',
  holdFireToggled: false,
  priorityToggled: false,
  holdConvoyToggled: false,
  truckBought: false,
  truckRecalled: false,
  uavOrderWaiting: true,
  turnStarted: false,
  uavDown: true,
  uavLanded: false,
  uavCrashed: true,
  unitPromoted: true,
  uavReady: false,
  enemySpawned: false,
  enemyMoved: false,
  enemySpotted: false,
  enemyKilled: true,
  outpostBumped: true,
  outpostRevealed: (e) => e.cause === 'scouted',
  outpostFired: (e) => e.surprise,
  outpostDamaged: true,
  outpostMissed: false,
  outpostDestroyed: true,
  unitOverrun: true,
  warehouseHit: true,
  income: false,
  truckJoined: false,
  truckDispatched: false,
  truckMoved: false,
  truckDelivered: false,
  truckTurnedBack: false,
  truckReturned: false,
  truckBlocked: false,
  truckAmbushed: true,
  truckOverrun: true,
  supportWithdrew: true,
  enemyLeft: false,
  minePlanted: true,
  mineRevealed: true,
  mineStrike: true,
  truckMined: true,
  minesSwept: false,
  waveCleared: true,
  lullRestock: false,
  restocked: true,
  survivalStarted: true,
  gameOver: true,
};

/** True if an event's log line is important (see {@link EVENT_IMPORTANT}). */
export function isImportant(ev: GameEvent): boolean {
  const table = EVENT_IMPORTANT as Readonly<
    Partial<Record<string, boolean | ((e: GameEvent) => boolean)>>
  >;
  const rule = table[ev.type];
  return typeof rule === 'function' ? rule(ev) : rule === true;
}

/** Log line of one event, or `null` if the event is not logged. */
export function eventLine(ev: GameEvent, ctx: TextContext): LogLine | null {
  const rule = entry(
    EVENT_TONE as Readonly<Record<string, Tone | null | ((e: GameEvent) => Tone | null)>>,
    ev.type,
  );
  if (rule === undefined) return { text: txt.unknownEvent(ev.type), tone: 'neutral' };
  const tone = typeof rule === 'function' ? rule(ev) : rule;
  if (tone === null) return null;
  const write = entry(txt.events as Readonly<Record<string, unknown>>, ev.type) as (
    e: GameEvent,
    c: TextContext,
  ) => string;
  const line = { text: write(ev, ctx), tone };
  return isImportant(ev) ? { ...line, important: true } : line;
}

/** The text of a notice popup: a title and one or two lines (docs/UI.md section 3). */
export interface AlertText {
  readonly title: string;
  readonly lines: readonly string[];
  /** `loss`: UAVs, game units or trucks lost; `supply`: a new UAV waits for supply. */
  readonly tone: 'loss' | 'supply';
}

/** What a loss event lost, for the merged losses notice, or `null` for other events. */
function lossText(ev: GameEvent, ctx: TextContext): string | null {
  switch (ev.type) {
    case 'uavDown':
      return txt.alert.lostUav(ctx.unit(ev.unitId));
    case 'uavCrashed':
      return txt.alert.crashedUav(ctx.unit(ev.unitId));
    case 'outpostDestroyed':
      return txt.alert.destroyed(ctx.unit(ev.unitId));
    case 'unitOverrun':
      return txt.alert.overrun(ctx.unit(ev.unitId));
    case 'unitAmbushed':
      return txt.alert.ambushed(ctx.unit(ev.unitId));
    case 'unitMined':
      return txt.alert.mined(ctx.unit(ev.unitId));
    case 'truckOverrun':
      return txt.alert.overrun(ctx.truck(ev.truckId));
    case 'truckAmbushed':
      return txt.alert.ambushed(ctx.truck(ev.truckId));
    case 'truckMined':
      return txt.alert.mined(ctx.truck(ev.truckId));
    default:
      return null;
  }
}

/** Asked at End turn while `spots` (names of FPV spots) can still strike an enemy unit. */
export function endTurnQuestion(spots: readonly string[]): QuestionText {
  return txt.question.endTurn(spots);
}

/** Asked at Start wave while the supply still pays for a game unit or a truck. */
export function startWaveQuestion(supply: number): QuestionText {
  return txt.question.startWave(supply);
}

/**
 * Notice popups for the visible events of one action (DESIGN.md 6.9): every
 * UAV lost and every game unit or truck destroyed, merged into one
 * `Losses this turn` notice (with the wings a new UAV is ordered for), then
 * one notice per new UAV that starts waiting for supply.
 */
export function alertTexts(events: readonly GameEvent[], ctx: TextContext): AlertText[] {
  const losses: string[] = [];
  const reorders: string[] = [];
  const out: AlertText[] = [];
  for (const ev of events) {
    const loss = lossText(ev, ctx);
    if (loss !== null) losses.push(loss);
    if (ev.type === 'uavDown' || ev.type === 'uavCrashed') reorders.push(ctx.unit(ev.unitId));
  }
  if (losses.length > 0) {
    out.push({
      title: txt.alert.lossesTitle,
      lines: [
        txt.alert.losses(losses),
        ...(reorders.length > 0 ? [txt.alert.reorder(reorders)] : []),
      ],
      tone: 'loss',
    });
  }
  for (const ev of events) {
    if (ev.type !== 'uavOrderWaiting') continue;
    out.push({
      title: txt.alert.waitsTitle,
      lines: [txt.alert.waits(ctx.unit(ev.unitId), ev.cost), txt.alert.waitsWhen],
      tone: 'supply',
    });
  }
  return out;
}

/**
 * Log lines for the visible events of one action, in order, each marked
 * important or routine ({@link EVENT_IMPORTANT}). Consecutive sightings are
 * merged into one routine line ("Spotted: Infantry ×2, Raider.").
 */
export function logLines(events: readonly GameEvent[], ctx: TextContext): LogLine[] {
  const out: LogLine[] = [];
  let spotted: string[] = [];
  const flush = (): void => {
    if (spotted.length === 0) return;
    const counts = new Map<string, number>();
    for (const name of spotted) counts.set(name, (counts.get(name) ?? 0) + 1);
    const parts = [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
    out.push({ text: txt.spotted(parts.join(', ')), tone: 'neutral' });
    spotted = [];
  };
  for (const ev of events) {
    if (ev.type === 'enemySpotted' && ev.cause !== 'ambush') {
      spotted.push(ctx.enemy(ev.enemyKind));
      continue;
    }
    const line = eventLine(ev, ctx);
    if (line) {
      flush();
      out.push(line);
    }
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Rejected actions
// ---------------------------------------------------------------------------

/** Message for a rejected action, with action-specific detail where it helps. */
export function rejectText(reason: RejectReason, action?: Action, rules?: PlayerRules): string {
  if (reason === 'outOfRange' && action && rules) {
    if (action.type === 'strike' || action.type === 'strikeMine') {
      return txt.rejectWith.strikeRange(rules.units.fpv.range);
    }
    if (action.type === 'launchUav' || action.type === 'retaskUav') {
      return txt.rejectWith.uavRange(rules.units.recon.uavRange);
    }
    if (action.type === 'addMissionPoint') {
      return txt.rejectWith.missionRange(rules.units.recon.uavRange);
    }
  }
  if (reason === 'notEnoughSupply' && action && rules) {
    if (action.type === 'place') {
      const cost = (rules.units as unknown as Readonly<Partial<Record<string, { cost: number }>>>)[
        action.unit
      ]?.cost;
      if (cost !== undefined) return txt.rejectWith.unitCost(cost);
    }
    if (action.type === 'buyTruck') return txt.rejectWith.truckCost(rules.logistics.truckCost);
  }
  return entry(txt.reject, reason) ?? txt.rejectOther;
}

/**
 * Why no FPV spot can strike an enemy, summarised from the engine's reject
 * reasons for each spot (one entry per FPV spot; `null` entries, spots that
 * could strike, are ignored). Use it when the enemy has no strikers.
 */
export function noStrikeText(
  reasons: readonly (RejectReason | null)[],
  rules: PlayerRules,
): string {
  if (reasons.length === 0) return txt.noStrike.noSpots;
  if (reasons.includes('notInWave')) return txt.noStrike.onlyInWave;
  const counts = new Map<RejectReason, number>();
  for (const r of reasons) {
    if (r !== null) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  if (counts.size === 1 && counts.has('outOfRange')) {
    return txt.noStrike.outOfRange(rules.units.fpv.range);
  }
  return txt.noStrike.all([...counts].map(([reason, n]) => txt.noStrike.part(n, reason)));
}

// ---------------------------------------------------------------------------
// Units, trucks and status
// ---------------------------------------------------------------------------

/** One-paragraph description of a unit kind, with numbers from the rules. */
export function unitDescription(kind: string, rules: PlayerRules): string {
  return entry(txt.unitAbout, kind)?.(rules) ?? unitKindName(kind);
}

/** The briefing, with the numbers of the rules (the owner's copy, DESIGN.md 6.18). */
export function briefing(rules: PlayerRules): Briefing {
  return txt.briefing(rules);
}

/** The sides the next wave likely comes from, capitalised: `North-west, North`. */
function sides(view: PlayerView): string {
  return view.intel.sectors.map((id) => capitalize(sectorName(id))).join(', ');
}

/** `~4 enemies · North-west`: the first wave's intel in the briefing's short style. */
export function shortIntel(view: PlayerView): string {
  const from = sides(view);
  return `${txt.wave.aboutEnemies(view.intel.estimatedCount)}${from ? ` · ${from}` : ''}`;
}

/** Description of an enemy kind, with its attack on outposts. */
export function enemyDescription(kind: string, rules: PlayerRules): string {
  const about = entry(txt.enemyAbout, kind);
  if (!about) return txt.unknownEnemy;
  const def = rules.enemies[kind as EnemyKind];
  return def.damage > 0
    ? `${about(rules)} ${txt.enemyAttack(def.hitChance, def.damage)}`
    : about(rules);
}

/**
 * A tactical tip for the enemy card, for kinds that play differently from
 * the rest (scout drone, sapper; DESIGN.md 5.27-5.28), or `null`.
 */
export function enemyTip(kind: string, rules: PlayerRules): string | null {
  if (kind === 'scout') return txt.enemyTip.scout;
  if (kind === 'sapper') return txt.enemyTip.sapper(rules.sensors.groundRange);
  return null;
}

/** Description of a revealed mine for the selection card (DESIGN.md 5.28). */
export function mineDescription(): string {
  return txt.mineAbout;
}

/** Label of the STRIKE button: `STRIKE 75%`. */
export function strikeLabel(chance: number): string {
  return txt.target.strike(chance);
}

/**
 * Streak protection status of an FPV spot for its sheet (DESIGN.md 5.23), or
 * `null` while it has no misses in a row.
 */
export function streakStatusText(
  spot: { readonly dudStreak: number; readonly streakBonus: number },
  rules: PlayerRules,
): string | null {
  const sp = rules.units.fpv.streakProtection;
  if (spot.streakBonus > 0) return txt.streakBonus(spot.dudStreak, spot.streakBonus);
  if (spot.dudStreak > 0) {
    return txt.streakNext(spot.dudStreak, sp.duds - spot.dudStreak, sp.bonus);
  }
  return null;
}

/**
 * True on a flying UAV's last turn of flight: it returns to recharge after
 * this turn (presentation only; the battery count is in the view).
 */
export function lastFlightTurn(uav: UavState, phase: PlayerView['phase']): boolean {
  return phase === 'wave' && uav.status === 'flying' && uav.turnsLeft === 1;
}

/**
 * Important feed lines for UAVs that have just entered their last turn of
 * flight (`Wing 2: UAV returns to recharge after this turn`), comparing the
 * views before and after an action so each warning is given once.
 */
export function lastFlightLines(
  before: PlayerView,
  after: PlayerView,
  ctx: TextContext,
): LogLine[] {
  const out: LogLine[] = [];
  for (const u of after.units) {
    if (u.kind !== 'recon' || !lastFlightTurn(u.uav, after.phase)) continue;
    const prev = before.units.find((x) => x.id === u.id);
    if (prev?.kind === 'recon' && lastFlightTurn(prev.uav, before.phase)) continue;
    out.push({
      text: txt.lastFlight(ctx.unit(u.id)),
      tone: 'neutral',
      // On Auto it launches again by itself: routine (DESIGN.md 6.15).
      important: !(u.autoLaunch && u.mission.length > 0),
    });
  }
  return out;
}

/**
 * Where a recharging UAV is: in recharge turn `step` of `total` (1-based, so
 * the first turn reads `1 of 3`). `total` covers longer recharges too.
 */
export function rechargeProgress(
  turnsLeft: number,
  rechargeTurns: number,
): { readonly step: number; readonly total: number } {
  const total = Math.max(rechargeTurns, turnsLeft, 1);
  return { step: Math.min(total, total - turnsLeft + 1), total };
}

/**
 * The recharge bar of a recon wing's sheet: `Turn 1 of 3 · ready T19` (step 1
 * is the first recharge turn; `ready` only during a wave).
 */
export function rechargeText(
  step: number,
  total: number,
  turnsLeft: number,
  view: Pick<PlayerView, 'phase' | 'turn'>,
): string {
  return txt.recharge(step, total, view.phase === 'wave' ? view.turn + turnsLeft : null);
}

/** Status of a truck, e.g. "To FPV 4, 2 crates". */
export function truckStatusText(truck: TruckView, ctx: TextContext): string {
  switch (truck.status) {
    case 'idle':
      return txt.truckStatus.idle;
    case 'outbound':
      return txt.truckStatus.outbound(
        truck.targetUnitId === null ? null : ctx.unit(truck.targetUnitId),
        truck.cargo,
        truck.route === null,
      );
    case 'returning':
      return txt.truckStatus.returning(truck.cargo);
    default:
      return txt.truckStatus.unknown;
  }
}

/** Short label of a unit's supply status (DESIGN.md 2.7: "a truck can reach it"). */
export function supplyStatusText(unit: UnitView, ctx: TextContext): string {
  if (unit.servedBy !== null) return txt.supplyStatus.onTheWay(ctx.truck(unit.servedBy));
  return unit.reachable ? txt.supplyStatus.reachable : txt.supplyStatus.cut;
}

/** True if a unit's order sends it back to the warehouse (DESIGN.md 6.6). */
function returning(unit: UnitView, warehouse: number): boolean {
  return unit.destination === warehouse;
}

/**
 * Deployment status of a unit for its sheet (DESIGN.md 6.6), or `null` for a
 * ready unit without an order.
 */
export function deployStatusText(unit: UnitView, warehouse: number): string | null {
  const home = returning(unit, warehouse);
  const s = txt.deployStatus;
  switch (unit.deploy) {
    case 'reserve':
      return s.placed;
    case 'ready':
      if (unit.destination === null) return null;
      return home ? s.returnOrdered : s.moveOrdered;
    case 'packing':
      return home ? s.packingHome : s.packing;
    case 'travelling':
      if (unit.route === null) return s.noRoute;
      return home ? s.goingHome : s.travelling;
    case 'diggingIn':
      return s.diggingIn;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Timing tags (DESIGN.md 6.6, 5.35)
// ---------------------------------------------------------------------------

/** A travel duration for a tag: `travel 3`, or `no route`. */
export function travelText(turns: number | null): string {
  return turns === null || !Number.isFinite(turns) ? txt.timing.noRoute : txt.timing.travel(turns);
}

/** Planning tag of a move or placement order: `pack 1 · travel 4 · dig in 1`. */
export function moveTimingText(turns: number | null, packs: boolean): string {
  return [packs ? txt.timing.pack : null, travelText(turns), txt.timing.digIn]
    .filter((p) => p !== null)
    .join(' · ');
}

/** Planning tag of a return order: `pack 1 · travel 12 · +8 on arrival`. */
export function returnTimingText(turns: number | null, refund: number): string {
  return [txt.timing.pack, travelText(turns), txt.timing.refund(refund)].join(' · ');
}

/**
 * Map badge of a unit that is not ready during a wave, or that has an order
 * for the next turn: `ready T18`, `digging in`, `home T9` for a return, `no
 * route`; `null` for a ready unit without an order. A new unit travels from
 * the next turn on, one that moves packs up for a turn first (DESIGN.md 6.31).
 */
export function readyBadgeText(
  unit: Pick<UnitView, 'deploy' | 'destination' | 'route'>,
  turn: number,
  turns: number | null,
  warehouse: number,
): string | null {
  switch (unit.deploy) {
    case 'diggingIn':
      return txt.badge.diggingIn;
    case 'reserve':
    case 'ready':
    case 'packing':
    case 'travelling': {
      if (unit.destination === null) return null;
      if (turns === null || !Number.isFinite(turns)) return txt.badge.noRoute;
      const arrives = turn + turns + (unit.deploy === 'ready' ? 1 : 0);
      if (unit.destination === warehouse) return txt.badge.home(arrives);
      return txt.badge.ready(arrives + 1);
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

/** `W3/10`, or `W3` when the waves never end (the wave counter of the top bar). */
export function waveLabel(view: PlayerView): string {
  return txt.top.wave(view.wave, view.totalWaves);
}

/** Top bar label of the turn: `PLAN`, `T16` or `OVER`. */
export function turnLabel(view: PlayerView): string {
  if (view.phase === 'planning') return txt.top.plan;
  if (view.phase === 'over') return txt.top.over;
  return txt.top.turn(view.turn);
}

/** Wave summary: `~7 enemy units · North, East`. */
export function intelLine(view: PlayerView): string {
  const from = sides(view);
  return `${txt.wave.aboutUnits(view.intel.estimatedCount)}${from ? ` · ${from}` : ''}`;
}

// ---------------------------------------------------------------------------
// Game over
// ---------------------------------------------------------------------------

/** Title of the end screen. */
export function outcomeTitle(outcome: Outcome | null): string {
  return outcome === 'victory' ? txt.over.won : txt.over.lost;
}

/** One-sentence summary of the end screen. */
export function outcomeSummary(view: PlayerView): string {
  return view.outcome === 'victory'
    ? txt.over.wonText(view.wave, view.stats.kills)
    : txt.over.lostText(view.wave, view.totalWaves, view.stats.kills);
}

/** Labelled statistics for the end screen. */
export function statLines(stats: Readonly<GameStats>): [string, string][] {
  const o = txt.over;
  return [
    [o.kills, String(stats.kills)],
    [o.strikes, o.strikesValue(stats.strikes, stats.duds)],
    [o.delivered, String(stats.dronesDelivered)],
    [o.unitsLost, String(stats.unitsLost)],
    [o.trucksLost, String(stats.trucksLost)],
    [o.wasted, String(stats.supplyWasted)],
  ];
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** Rule text behind an (i) button, with numbers from the rules. */
export function ruleText(topic: RuleTopic, rules: PlayerRules): string {
  return txt.rules[topic](rules);
}

/**
 * The Rules tab of How to play, with numbers from the rules. What each unit,
 * enemy unit and terrain does is in the glossary (`glossary.ts`).
 */
export function howToPlay(
  rules: PlayerRules,
  totalWaves: number | null,
  kinds: ReadonlySet<EnemyKind>,
): HelpSection[] {
  return txt.howToPlay(rules, totalWaves, kinds);
}
