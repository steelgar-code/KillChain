/**
 * Every player-facing string of the client: field-log lines for engine
 * events, messages for rejected actions, unit and status descriptions, the
 * end-of-game summary and the "How to play" section.
 *
 * Numbers in descriptions come from the player-visible rules in the view
 * (`PlayerView.rules`), so the texts follow balance changes automatically.
 *
 * Exhaustiveness: {@link EVENT_TEXT} and {@link REJECT_TEXT} are typed as
 * complete records over `GameEventType` and `RejectReason`, so adding an event
 * or a reject reason to the engine fails the type check until it has a text
 * (and `tests/client/text.test.ts` checks the same at run time).
 *
 * @module
 */
import type {
  Action,
  CustomMapSize,
  EnemyDef,
  EnemyKind,
  EventOfType,
  GameEvent,
  GameEventType,
  MapSizeId,
  GameStats,
  Outcome,
  PlayerRules,
  PlayerView,
  RejectReason,
  TruckView,
  UavState,
  UnitView,
} from '../core/index.ts';
import { SECTOR_NAMES, type SectorId } from '../core/index.ts';
import { Labels } from './labels.ts';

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

/** Names the formatters need; build one with {@link textContext}. */
export interface TextContext {
  /** Display name of a unit by id, e.g. "FPV 4". */
  unit(id: number): string;
  /** Display name of a truck by id, e.g. "Truck 2". */
  truck(id: number): string;
  /** Display name of an enemy kind, e.g. "Infantry"; unknown kinds fall back to the id. */
  enemy(kind: string): string;
  /** Display name of a unit kind, e.g. "Recon wing". */
  unitKind(kind: string): string;
  /** Drones per crate, to turn delivered crates into drones. */
  readonly dronesPerCrate: number;
  /** The game is in planning (UAV orders then fly when the wave starts). */
  readonly planning: boolean;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** `"1 turn"`, `"3 turns"`. */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/** A probability as a whole percentage, e.g. `0.75` -> `"75%"`. */
export function pct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/**
 * Lower-cases a display name for use inside a sentence, keeping acronyms:
 * "Infantry" -> "infantry", "AA team" -> "AA team".
 */
export function inSentence(name: string): string {
  const second = name.charAt(1);
  if (second !== '' && second === second.toUpperCase() && second !== second.toLowerCase()) {
    return name;
  }
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** Capitalises the first letter. */
export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** `"a"`, `"a or b"`, `"a, b or c"`. */
export function listOr(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1] ?? ''}`;
}

/** Player-facing name of a spawn sector, e.g. "north-west". */
export function sectorName(id: SectorId): string {
  return (SECTOR_NAMES as Readonly<Partial<Record<string, string>>>)[id] ?? id;
}

/** Short build-button labels; unknown kinds fall back to the rules name. */
const SHORT_UNIT_NAMES: Readonly<Partial<Record<string, string>>> = {
  fpv: 'FPV spot',
  recon: 'Recon wing',
  outpost: 'Outpost',
};

/** Short label of a unit kind for buttons. */
export function shortUnitName(kind: string, rules: PlayerRules): string {
  return SHORT_UNIT_NAMES[kind] ?? unitKindName(kind, rules);
}

/** Display name of a unit kind from the rules, e.g. "Hidden outpost". */
export function unitKindName(kind: string, rules: PlayerRules): string {
  const defs = rules.units as unknown as Readonly<Partial<Record<string, { name: string }>>>;
  return defs[kind]?.name ?? capitalize(kind);
}

/** Display name of an enemy kind from the rules, e.g. "AA team". */
export function enemyKindName(kind: string, rules: PlayerRules): string {
  const defs = rules.enemies as Readonly<Partial<Record<string, { name: string }>>>;
  return defs[kind]?.name ?? capitalize(kind);
}

/**
 * One line on what each enemy kind does, for the intel brief's NEW marks
 * (DESIGN.md 6.8). Exhaustive: a new kind needs a line here.
 */
export const ENEMY_ROLE: Readonly<Record<EnemyKind, string>> = {
  infantry: 'walks to the warehouse',
  raider: 'hunts support units and trucks',
  armor: 'hunts revealed outposts',
  aa: 'shoots recon UAVs in range',
  ew: 'lowers FPV hit chance nearby',
  scout: 'reveals outposts',
  sapper: 'mines truck routes',
};

/** What an enemy kind does (one line), or `null` for a kind without one. */
export function enemyRole(kind: string): string | null {
  return (ENEMY_ROLE as Readonly<Partial<Record<string, string>>>)[kind] ?? null;
}

/** Map letter of an enemy kind (data letter, else the first letter of the kind). */
export function enemyLetter(kind: string, rules: PlayerRules): string {
  const defs = rules.enemies as Readonly<Partial<Record<string, { letter: string }>>>;
  return defs[kind]?.letter ?? (kind.charAt(0).toUpperCase() || '?');
}

/** Client labels that say more than the rules name (e.g. what a ford is). */
const TERRAIN_LABELS: Readonly<Partial<Record<string, string>>> = {
  ford: 'Ford (river crossing)',
};

/** Display name of a terrain id, e.g. "Open field" or "Ford (river crossing)". */
export function terrainName(id: string, rules: PlayerRules): string {
  const defs = rules.terrain as Readonly<Partial<Record<string, { name: string }>>>;
  return TERRAIN_LABELS[id] ?? defs[id]?.name ?? capitalize(id);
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
  const rules = last?.rules;
  let names = labels ?? new Labels();
  for (const v of views) names = names.with(v);
  return {
    unit: (id) => names.name(id, `Unit ${id}`),
    truck: (id) => names.name(id, `Truck ${id}`),
    enemy: (kind) => (rules ? enemyKindName(kind, rules) : capitalize(kind)),
    unitKind: (kind) => (rules ? unitKindName(kind, rules) : capitalize(kind)),
    dronesPerCrate: rules?.logistics.dronesPerCrate ?? 1,
    planning: last?.phase === 'planning',
  };
}

// ---------------------------------------------------------------------------
// Field log
// ---------------------------------------------------------------------------

const good = (text: string): LogLine => ({ text, tone: 'good' });
const bad = (text: string): LogLine => ({ text, tone: 'bad' });
const neutral = (text: string): LogLine => ({ text, tone: 'neutral' });

/** Formats one event of type `K`; `null` means "not logged" (shown on the map instead). */
export type EventFormatter<K extends GameEventType> = (
  ev: EventOfType<K>,
  ctx: TextContext,
) => LogLine | null;

/**
 * Field-log text for every engine event type. Silent events return `null`:
 * movement (animated on the map), income (shown in the header), outpost shots
 * (floating text) and events another line already covers.
 */
export const EVENT_TEXT: { readonly [K in GameEventType]: EventFormatter<K> } = {
  unitPlaced: (e, c) => neutral(`${c.unitKind(e.unitKind)} placed (−${e.cost} supply).`),
  placementCancelled: (e, c) =>
    neutral(`${c.unitKind(e.unitKind)} placement cancelled (+${e.refund} supply).`),
  unitOrdered: (e, c) =>
    neutral(
      e.order === 'place'
        ? `${c.unit(e.unitId)} will deploy to its new hex when the wave starts.`
        : e.order === 'move'
          ? `${c.unit(e.unitId)} will move when the wave starts (planned).`
          : `${c.unit(e.unitId)} will return to base when the wave starts (planned).`,
    ),
  unitOrderCancelled: (e, c) => neutral(`Order of ${c.unit(e.unitId)} cancelled.`),
  deploymentBegun: (e, c) =>
    neutral(
      e.packing
        ? `${c.unit(e.unitId)} packing up.`
        : `${c.unit(e.unitId)} sets off from the warehouse.`,
    ),
  unitMoved: () => null,
  unitArrived: (e, c) => neutral(`${c.unit(e.unitId)} reached its hex: digging in.`),
  unitReady: (e, c) => good(`${c.unit(e.unitId)} ready.`),
  unitReturned: (e, c) =>
    good(`${c.unit(e.unitId)} back at the warehouse (+${e.refund} supply refunded).`),
  unitBlocked: (e, c) => neutral(`${c.unit(e.unitId)} has no safe route and waits.`),
  unitAmbushed: (e, c) =>
    bad(`${c.unit(e.unitId)} ambushed on the way by a hidden ${inSentence(c.enemy(e.enemyKind))}!`),
  unitMined: (e, c) => bad(`${c.unit(e.unitId)} hit a hidden mine on the way!`),
  waveStarted: (e) => neutral(`Wave ${e.wave} begins.`),
  strike: (e, c) => {
    const name = inSentence(c.enemy(e.enemyKind));
    const who = c.unit(e.unitId);
    if (e.outcome === 'kill') return good(`${who} hit the ${name}: destroyed (${pct(e.chance)}).`);
    if (e.outcome === 'hit') return good(`${who} hit the ${name} (${pct(e.chance)}).`);
    return e.possibleJamming
      ? neutral(`${who} lost its signal: possible jamming nearby.`)
      : neutral(`${who} missed the ${name} (${pct(e.chance)}).`);
  },
  uavOrderPlaced: (e, c) => {
    const when = c.planning ? 'when the wave starts' : 'at End turn';
    const what =
      e.order.kind === 'mission'
        ? 'will launch its UAV on the mission'
        : e.order.kind === 'launch'
          ? 'will launch its UAV'
          : e.order.kind === 'retask'
            ? 'will move its UAV'
            : 'will recall its UAV';
    return neutral(`${c.unit(e.unitId)} ${what} ${when} (planned).`);
  },
  uavOrderCancelled: (e, c) => neutral(`UAV order of ${c.unit(e.unitId)} cancelled.`),
  uavLaunched: (e, c) => neutral(`${c.unit(e.unitId)} launched its UAV.`),
  // Flying from point to point is the routine of a mission: the map shows it.
  uavRetasked: (e, c) =>
    e.mission ? null : neutral(`UAV of ${c.unit(e.unitId)} moved to its new spot.`),
  uavRecalled: (e, c) =>
    neutral(
      e.rechargeTurns > 0
        ? `UAV of ${c.unit(e.unitId)} recalled: recharging ${plural(e.rechargeTurns, 'turn')}.`
        : `UAV of ${c.unit(e.unitId)} recalled.`,
    ),
  uavOrdered: (e, c) =>
    neutral(
      e.auto
        ? `New UAV ordered automatically for ${c.unit(e.unitId)}: a truck will bring it.`
        : `Replacement UAV ordered for ${c.unit(e.unitId)}: a truck will bring it.`,
    ),
  missionChanged: (e, c) =>
    neutral(
      e.points === 0
        ? `Mission of ${c.unit(e.unitId)} cleared.`
        : `Mission of ${c.unit(e.unitId)}: ${plural(e.points, 'point')}.`,
    ),
  missionHoldToggled: (e, c) =>
    neutral(
      e.hold
        ? `UAV of ${c.unit(e.unitId)} will stay: mission on hold.`
        : `UAV of ${c.unit(e.unitId)} will continue its route.`,
    ),
  autoLaunchSet: (e, c) =>
    neutral(
      e.cause === 'uavDown'
        ? `${c.unit(e.unitId)}: after the loss the new UAV waits for your order.`
        : e.cause === 'recall' && !e.autoLaunch
          ? `${c.unit(e.unitId)}: after the recall the UAV waits for your order.`
          : `${c.unit(e.unitId)}: a ready UAV ${e.autoLaunch ? 'launches by itself' : 'waits for your order'}.`,
    ),
  watchContactsToggled: (e, c) =>
    neutral(
      `UAV of ${c.unit(e.unitId)} will ${e.watchContacts ? 'hold and spot enemy units it finds' : 'fly through on contact'}.`,
    ),
  uavWatching: (e, c) =>
    neutral(
      `UAV of ${c.unit(e.unitId)} is watching ${plural(e.enemies, 'enemy unit')}: mission on hold.`,
    ),
  holdFireToggled: (e, c) =>
    neutral(`${c.unit(e.unitId)} ${e.holdFire ? 'holds fire' : 'is cleared to fire'}.`),
  priorityToggled: (e, c) =>
    neutral(
      e.priority
        ? `${c.unit(e.unitId)} now has truck priority.`
        : `${c.unit(e.unitId)} no longer has truck priority.`,
    ),
  holdConvoyToggled: (e) =>
    neutral(e.holdConvoy ? 'Convoys on hold: no new truck dispatches.' : 'Convoys resume.'),
  truckBought: (e, c) =>
    e.truckId === null
      ? good(`Truck bought (−${e.cost} supply): it joins the fleet next turn.`)
      : good(`${c.truck(e.truckId)} bought (−${e.cost} supply) and ready.`),
  truckRecalled: (e, c) => neutral(`${c.truck(e.truckId)} recalled.`),
  uavOrderWaiting: (e, c) =>
    bad(`New UAV for ${c.unit(e.unitId)} waits for supply: a truck loads it at ${e.cost}.`),
  turnStarted: (e) => ({ text: `Turn ${e.turn}`, tone: 'turn' }),
  uavDown: (e, c) => bad(`AA fire shot down the UAV of ${c.unit(e.unitId)}.`),
  uavLanded: (e, c) =>
    neutral(
      `UAV of ${c.unit(e.unitId)} out of battery: recharging ${plural(e.rechargeTurns, 'turn')}.`,
    ),
  uavReady: (e, c) => good(`UAV of ${c.unit(e.unitId)} ready to launch.`),
  enemySpawned: () => null,
  enemyMoved: () => null,
  enemySpotted: (e, c) =>
    e.cause === 'ambush' ? null : neutral(`${c.enemy(e.enemyKind)} spotted.`),
  enemyKilled: (e, c) =>
    e.by === 'outpost' ? good(`Outpost killed the ${inSentence(c.enemy(e.enemyKind))}.`) : null,
  outpostBumped: (e, c) =>
    bad(
      `${capitalize(article(inSentence(c.enemy(e.enemyKind))))} stumbled onto ${c.unit(e.unitId)}!`,
    ),
  outpostRevealed: (e, c) =>
    e.cause === 'fired'
      ? neutral(`${c.unit(e.unitId)} opened fire: position revealed.`)
      : e.cause === 'scouted'
        ? bad(`A scout drone spotted ${c.unit(e.unitId)}: its position is revealed.`)
        : null,
  outpostFired: (e, c) => {
    if (!e.surprise) return null; // floating text shows the exchange of fire
    const text = `${c.unit(e.unitId)}, surprise attack on the ${inSentence(c.enemy(e.enemyKind))} (${pct(e.chance)}): `;
    if (e.outcome === 'miss') return neutral(`${text}missed.`);
    return good(`${text}${e.outcome === 'kill' ? 'destroyed' : 'hit'}.`);
  },
  outpostDamaged: (e, c) =>
    bad(
      `${c.unit(e.unitId)} hit by ${article(inSentence(c.enemy(e.enemyKind)))} (${pct(e.chance)}): ${e.hp} HP left.`,
    ),
  outpostMissed: (e, c) =>
    neutral(`${c.enemy(e.enemyKind)} missed ${c.unit(e.unitId)} (${pct(e.chance)}).`),
  outpostDestroyed: (e, c) => bad(`${c.unit(e.unitId)} destroyed.`),
  unitOverrun: (e, c) =>
    bad(`${c.unit(e.unitId)} overrun by ${article(inSentence(c.enemy(e.enemyKind)))}.`),
  warehouseHit: (e, c) =>
    bad(`${c.enemy(e.enemyKind)} reached the warehouse! ${plural(e.hitsLeft, 'hit')} left.`),
  income: () => null,
  truckJoined: (e, c) => good(`${c.truck(e.truckId)} joined the fleet.`),
  truckDispatched: (e, c) =>
    neutral(
      `${c.truck(e.truckId)} left for ${c.unit(e.unitId)} with ${plural(e.crates, 'crate')} (−${e.cost} supply).`,
    ),
  truckMoved: () => null,
  truckDelivered: (e, c) =>
    good(
      e.cargo === 'uav'
        ? `${c.truck(e.truckId)} delivered a new UAV to ${c.unit(e.unitId)}: ready to launch.`
        : `${c.truck(e.truckId)} delivered ${plural(e.crates * c.dronesPerCrate, 'drone')} to ${c.unit(e.unitId)}.`,
    ),
  truckTurnedBack: (e, c) =>
    e.reason === 'targetLost'
      ? neutral(`${c.truck(e.truckId)} turning back: its destination is gone.`)
      : null,
  truckReturned: (e, c) =>
    neutral(
      e.refund > 0
        ? `${c.truck(e.truckId)} back at the warehouse (+${e.refund} supply refunded).`
        : `${c.truck(e.truckId)} back at the warehouse.`,
    ),
  truckBlocked: (e, c) => neutral(`${c.truck(e.truckId)} has no safe route and waits.`),
  truckAmbushed: (e, c) =>
    bad(
      `${c.truck(e.truckId)} ambushed by a hidden ${inSentence(c.enemy(e.enemyKind))}!` +
        (e.cargoLost > 0 ? ` ${plural(e.cargoLost, 'crate')} lost.` : ''),
    ),
  truckOverrun: (e, c) =>
    bad(`${c.truck(e.truckId)} overrun by ${article(inSentence(c.enemy(e.enemyKind)))}.`),
  supportWithdrew: (e) =>
    neutral(
      `No fighting enemy unit is left: ${plural(e.count, 'support unit')} ${e.count === 1 ? 'withdraws' : 'withdraw'}.`,
    ),
  enemyLeft: (e, c) => neutral(`${c.enemy(e.enemyKind)} left the area.`),
  minePlanted: () => bad('A sapper planted a mine on a truck route.'),
  mineRevealed: () => neutral('Mine spotted on a truck route. Trucks will avoid it.'),
  mineStrike: (e, c) =>
    e.outcome === 'cleared'
      ? good(`${c.unit(e.unitId)} cleared the mine (${pct(e.chance)}).`)
      : e.possibleJamming
        ? neutral(`${c.unit(e.unitId)} lost its signal: possible jamming nearby.`)
        : neutral(`${c.unit(e.unitId)} missed the mine (${pct(e.chance)}).`),
  truckMined: (e, c) =>
    bad(
      `${c.truck(e.truckId)} hit a hidden mine!` +
        (e.cargoLost > 0 ? ` ${plural(e.cargoLost, 'crate')} lost.` : ''),
    ),
  minesSwept: (e) =>
    e.hexes.length > 0 ? neutral(`Engineers swept ${plural(e.hexes.length, 'mine')}.`) : null,
  waveCleared: (e) =>
    good(e.bonus > 0 ? `Wave ${e.wave} cleared! +${e.bonus} supply.` : `Wave ${e.wave} cleared!`),
  lullRestock: (e, c) =>
    good(`Restocked ${c.unit(e.unitId)}: +${plural(e.drones, 'drone')} (−${e.cost} supply).`),
  gameOver: (e) =>
    e.outcome === 'victory'
      ? good('All waves held. The territory is yours.')
      : bad('The warehouse has fallen.'),
};

/** Classifies one event of type `K`: `true` is important, `false` routine. */
export type EventImportance<K extends GameEventType> = boolean | ((ev: EventOfType<K>) => boolean);

/**
 * Which logged events are important (event feed and the default field log)
 * and which are routine (field log with "Show all" only). Important: losses
 * of UAVs, game units and trucks, strike results, enemy units destroyed,
 * warehouse and outpost hits, mines, and the wave starting and ending.
 * Routine: orders, toggles, truck trips, deployment steps, UAV launches and
 * timers, restocks and sightings. Exhaustive like {@link EVENT_TEXT}.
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
  uavOrderPlaced: false,
  uavOrderCancelled: false,
  uavLaunched: false,
  uavRetasked: false,
  uavRecalled: false,
  uavOrdered: false,
  missionChanged: false,
  missionHoldToggled: false,
  autoLaunchSet: (e) => e.cause === 'uavDown',
  watchContactsToggled: false,
  uavWatching: true,
  holdFireToggled: false,
  priorityToggled: false,
  holdConvoyToggled: false,
  truckBought: false,
  truckRecalled: false,
  uavOrderWaiting: true,
  turnStarted: false,
  uavDown: true,
  uavLanded: false,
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

/** "a raider", "an AA team", "an infantry squad"-style article. */
function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}

/** Log line of one event, or `null` if the event is not logged. */
export function eventLine(ev: GameEvent, ctx: TextContext): LogLine | null {
  const table = EVENT_TEXT as Readonly<
    Partial<Record<string, (e: GameEvent, c: TextContext) => LogLine | null>>
  >;
  const fmt = table[ev.type];
  const line = fmt ? fmt(ev, ctx) : neutral(`Unrecognised report (${ev.type}).`);
  return line && isImportant(ev) ? { ...line, important: true } : line;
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
      return `UAV of ${ctx.unit(ev.unitId)} (AA fire)`;
    case 'outpostDestroyed':
      return `${ctx.unit(ev.unitId)} (destroyed)`;
    case 'unitOverrun':
      return `${ctx.unit(ev.unitId)} (overrun)`;
    case 'unitAmbushed':
      return `${ctx.unit(ev.unitId)} (ambushed)`;
    case 'unitMined':
      return `${ctx.unit(ev.unitId)} (mine)`;
    case 'truckOverrun':
      return `${ctx.truck(ev.truckId)} (overrun)`;
    case 'truckAmbushed':
      return `${ctx.truck(ev.truckId)} (ambushed)`;
    case 'truckMined':
      return `${ctx.truck(ev.truckId)} (mine)`;
    default:
      return null;
  }
}

/**
 * Notice popups for the visible events of one action (DESIGN.md 6.9): every
 * UAV shot down and every game unit or truck destroyed, merged into one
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
    if (ev.type === 'uavDown') reorders.push(ctx.unit(ev.unitId));
  }
  if (losses.length > 0) {
    out.push({
      title: 'Losses this turn',
      lines: [
        `${losses.join(', ')}.`,
        ...(reorders.length > 0
          ? [`A new UAV is ordered at End turn: ${reorders.join(', ')}.`]
          : []),
      ],
      tone: 'loss',
    });
  }
  for (const ev of events) {
    if (ev.type !== 'uavOrderWaiting') continue;
    out.push({
      title: 'New UAV waits for supply',
      lines: [
        `${ctx.unit(ev.unitId)}: the pool cannot pay ${ev.cost} supply for it yet.`,
        'A truck loads it as soon as supply allows.',
      ],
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
    out.push(neutral(`Spotted: ${parts.join(', ')}.`));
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

/** Message for every reject reason (generic; {@link rejectText} adds context). */
export const REJECT_TEXT: Readonly<Record<RejectReason, string>> = {
  malformedAction: 'That order is not valid.',
  gameOver: 'The game is over. Start a new game.',
  notPlanning: 'Only possible while planning between waves.',
  notInWave: 'Only possible during a wave.',
  unknownUnit: 'That unit no longer exists.',
  wrongUnitKind: 'That unit cannot do this.',
  unitNotReady: 'Not ready: the unit is packing up, on the way, digging in or has a move order.',
  destinationTaken: 'Another unit is already heading to that hex.',
  notDeployed: 'This unit is not deployed yet: cancel its placement instead.',
  noUnitOrder: 'This unit has no order to cancel.',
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

/** Message for a rejected action, with action-specific detail where it helps. */
export function rejectText(reason: RejectReason, action?: Action, rules?: PlayerRules): string {
  if (reason === 'outOfRange' && action && rules) {
    if (action.type === 'strike' || action.type === 'strikeMine') {
      return `Out of FPV range (${plural(rules.units.fpv.range, 'hex', 'hexes')}).`;
    }
    if (action.type === 'launchUav' || action.type === 'retaskUav') {
      return `Too far: the UAV must circle within ${plural(rules.units.recon.uavRange, 'hex', 'hexes')} of its wing.`;
    }
    if (action.type === 'addMissionPoint') {
      return `Too far: mission points must be within ${plural(rules.units.recon.uavRange, 'hex', 'hexes')} of the wing.`;
    }
  }
  if (reason === 'notEnoughSupply' && action && rules) {
    if (action.type === 'place') {
      const cost = (rules.units as unknown as Readonly<Partial<Record<string, { cost: number }>>>)[
        action.unit
      ]?.cost;
      if (cost !== undefined) return `Not enough supply (needs ${cost}).`;
    }
    if (action.type === 'buyTruck') {
      return `Not enough supply (a truck costs ${rules.logistics.truckCost}).`;
    }
  }
  return (REJECT_TEXT as Readonly<Partial<Record<string, string>>>)[reason] ?? 'Not possible.';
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
  if (reasons.length === 0) {
    return 'No FPV spot placed.';
  }
  if (reasons.includes('notInWave')) {
    return 'Strikes are possible during a wave.';
  }
  const counts = new Map<RejectReason, number>();
  for (const r of reasons) {
    if (r !== null) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  const range = plural(rules.units.fpv.range, 'hex', 'hexes');
  if (counts.size === 1 && counts.has('outOfRange')) {
    return `No FPV spot within ${range}.`;
  }
  const parts: string[] = [];
  for (const [r, n] of counts) {
    const who = n === 1 ? '1 spot' : `${n} spots`;
    if (r === 'noDrones') parts.push(`${who} out of drones`);
    else if (r === 'alreadyLaunched') parts.push(`${who} already launched this turn`);
    else if (r === 'outOfRange') parts.push(`${who} out of range`);
    else parts.push(`${who}: ${inSentence(rejectText(r, undefined, rules)).replace(/\.$/, '')}`);
  }
  return `No FPV spot can strike now: ${parts.join(', ')}.`;
}

// ---------------------------------------------------------------------------
// Units, trucks and status
// ---------------------------------------------------------------------------

/** One-paragraph description of a unit kind, with numbers from the rules. */
export function unitDescription(kind: string, rules: PlayerRules): string {
  const { fpv, recon, outpost } = rules.units;
  switch (kind) {
    case 'fpv':
      return `Launches strike drones at spotted enemies within ${plural(fpv.range, 'hex', 'hexes')}: ${pct(fpv.hitChance)} hit (${pct(fpv.jammedHitChance)} when jammed), one launch per turn. Holds up to ${fpv.maxStock} drones; trucks bring more.`;
    case 'recon':
      return `Flies a UAV that watches ${plural(recon.loiterRadius, 'hex', 'hexes')} around a point up to ${recon.uavRange} hexes away, for ${recon.flightTurns} turns, then recharges ${plural(recon.rechargeTurns, 'turn')}. AA teams can shoot it down.`;
    case 'outpost':
      return `Always spots adjacent enemies. When firing it pins them and shoots (${pct(outpost.hitChance)}, ${pct(outpost.armoredHitChance)} against armor) but reveals itself. ${outpost.maxHp} HP, heals between waves.`;
    default:
      return unitKindName(kind, rules);
  }
}

/** One entry of the briefing: the kind it describes, its heading and what it does. */
export interface BriefingEntry {
  readonly kind: 'outpost' | 'recon' | 'fpv' | 'truck' | 'infantry' | 'raider' | 'armor';
  readonly name: string;
  readonly text: string;
}

/** The texts of the briefing a new game opens with (DESIGN.md 6.16). */
export interface Briefing {
  readonly ribbon: string;
  readonly title: string;
  readonly subtitle: string;
  readonly lead: string;
  readonly ownTitle: string;
  readonly own: readonly BriefingEntry[];
  readonly enemyTitle: string;
  readonly enemies: readonly BriefingEntry[];
  readonly strategyTitle: string;
  readonly strategy: string;
  readonly start: string;
  readonly footer: string;
}

/** The briefing, with the numbers of the rules. */
export function briefing(rules: PlayerRules): Briefing {
  const { fpv } = rules.units;
  const hits = Math.ceil(rules.enemies.armor.maxHp / fpv.damage);
  return {
    ribbon: 'New campaign',
    title: 'Defend your land!',
    subtitle: 'Command briefing · Operation Kill Chain',
    lead: 'Three links hold the chain: spotting sensors, striking units, and truck-delivered supply.',
    ownTitle: 'Your defensive forces',
    own: [
      {
        kind: 'outpost',
        name: 'Outposts',
        text: 'Observe, pin, and hold ground. They are your only tough obstacle, but become visible once they open fire.',
      },
      {
        kind: 'recon',
        name: 'Recon UAVs',
        text: 'Reveal enemy units in the fog of war. Circle areas you choose to spot them before they reach your lines.',
      },
      {
        kind: 'fpv',
        name: 'FPV drones',
        text: `Destroy spotted targets up to ${plural(fpv.range, 'hex', 'hexes')} away. Trucks bring them new drones from the warehouse.`,
      },
      {
        kind: 'truck',
        name: 'Trucks',
        text: 'Carry drones and new UAVs. Protect their routes: they are fragile and can be ambushed on the road.',
      },
    ],
    enemyTitle: 'Main enemy forces',
    enemies: [
      {
        kind: 'infantry',
        name: 'Infantry',
        text: 'Slips past outposts through forests and ruins to your warehouse and FPV spots.',
      },
      {
        kind: 'raider',
        name: 'Raiders',
        text: 'Fast hunters that bypass your lines to destroy trucks, FPV spots and recon wings.',
      },
      {
        kind: 'armor',
        name: 'Armor',
        text: `Heavy, hunts down and crushes revealed outposts. Takes ${plural(hits, 'FPV hit')} to destroy.`,
      },
    ],
    strategyTitle: 'The strategy',
    strategy:
      'Spot targets with UAVs, hold choke points with outposts, strike with FPV drones, and keep your trucks moving. Defend your warehouse!',
    start: 'Deploy forces',
    footer: 'Full rules at any time: Menu, How to play',
  };
}

/** Description of an enemy kind (from the rules data), with its attack on outposts. */
export function enemyDescription(kind: string, rules: PlayerRules): string {
  const def = (rules.enemies as Readonly<Partial<Record<string, EnemyDef>>>)[kind];
  if (!def) return 'Unknown enemy type.';
  return def.damage > 0
    ? `${def.description} Hits a firing outpost next to it ${pct(def.hitChance)} of the time for ${def.damage} damage.`
    : def.description;
}

/**
 * A tactical tip for the enemy card, for kinds that play differently from
 * the rest (scout drone, sapper; DESIGN.md 5.27-5.28), or `null`.
 */
export function enemyTip(kind: string, rules: PlayerRules): string | null {
  switch (kind) {
    case 'scout':
      return 'Airborne: it crosses rivers and forest, outposts never fire at it and it never blocks trucks. Only an FPV strike stops it before it reveals your outposts.';
    case 'sapper': {
      const range = plural(rules.sensors.groundRange, 'hex', 'hexes');
      return `Its mines stay hidden until a sensor spots the hex (sure within 1 hex of an outpost, likely within ${range}, or under a UAV). A truck that drives onto a hidden mine is destroyed with its cargo.`;
    }
    default:
      return null;
  }
}

/** Description of a revealed mine for the selection card (DESIGN.md 5.28). */
export function mineDescription(): string {
  return 'Planted by a sapper on a hex your trucks used. Trucks now drive around it. An FPV strike clears it; every mine is swept when the wave ends.';
}

/** Label of the STRIKE button: `STRIKE 75%`. */
export function strikeLabel(chance: number): string {
  return `STRIKE ${pct(chance)}`;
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
  if (spot.streakBonus > 0) {
    return `${plural(spot.dudStreak, 'miss', 'misses')} in a row: +${pct(spot.streakBonus)} until it hits`;
  }
  if (spot.dudStreak > 0) {
    const left = sp.duds - spot.dudStreak;
    return `${plural(spot.dudStreak, 'miss', 'misses')} in a row: ${left > 1 ? `${left} more` : 'one more'} for +${pct(sp.bonus)}`;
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
      text: `${ctx.unit(u.id)}: UAV returns to recharge after this turn`,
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
  const ready = view.phase === 'wave' ? ` · ready T${view.turn + turnsLeft}` : '';
  return `Turn ${step} of ${total}${ready}`;
}

/** Status of a truck, e.g. "To FPV 4, 2 crates". */
export function truckStatusText(truck: TruckView, ctx: TextContext): string {
  const cargo = truck.cargo > 0 ? `, ${plural(truck.cargo, 'crate')}` : '';
  switch (truck.status) {
    case 'idle':
      return 'Idle at the warehouse';
    case 'outbound': {
      const dest = truck.targetUnitId === null ? 'the front' : ctx.unit(truck.targetUnitId);
      const blocked = truck.route === null ? ' (no safe route, waiting)' : '';
      return `To ${dest}${cargo}${blocked}`;
    }
    case 'returning':
      return `Returning${cargo}`;
    default:
      return 'Unknown';
  }
}

/** Short label of a unit's supply status (DESIGN.md 2.7: "a truck can reach it"). */
export function supplyStatusText(unit: UnitView, ctx: TextContext): string {
  if (unit.servedBy !== null) {
    return `${ctx.truck(unit.servedBy)} on the way`;
  }
  return unit.reachable ? 'a truck can reach it' : 'no truck route';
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
  switch (unit.deploy) {
    case 'reserve':
      return 'placement ordered';
    case 'ready':
      if (unit.destination === null) return null;
      return home ? 'return ordered' : 'move ordered';
    case 'packing':
      return home ? 'packing to return' : 'packing up';
    case 'travelling':
      if (unit.route === null) return 'no safe route, waiting';
      return home ? 'returning to base' : 'on the way';
    case 'diggingIn':
      return 'digging in';
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Timing tags (DESIGN.md 6.6, 5.35)
// ---------------------------------------------------------------------------

/** A travel duration for a tag: `travel 3`, or `no route`. */
export function travelText(turns: number | null): string {
  return turns === null || !Number.isFinite(turns) ? 'no route' : `travel ${turns}`;
}

/** Planning tag of a move or placement order: `pack 1 · travel 4 · dig in 1`. */
export function moveTimingText(turns: number | null, packs: boolean): string {
  return [packs ? 'pack 1' : null, travelText(turns), 'dig in 1']
    .filter((p) => p !== null)
    .join(' · ');
}

/** Planning tag of a return order: `pack 1 · travel 12 · +8 on arrival`. */
export function returnTimingText(turns: number | null, refund: number): string {
  return `pack 1 · ${travelText(turns)} · +${refund} on arrival`;
}

/**
 * Map badge of a unit that is not ready during a wave: `ready T18`,
 * `digging in`, `home T9` for a return, `no route`; `null` for a ready unit.
 */
export function readyBadgeText(
  unit: Pick<UnitView, 'deploy' | 'destination' | 'route'>,
  turn: number,
  turns: number | null,
  warehouse: number,
): string | null {
  switch (unit.deploy) {
    case 'diggingIn':
      return 'digging in';
    case 'packing':
    case 'travelling': {
      if (turns === null || !Number.isFinite(turns)) return 'no route';
      if (unit.destination === warehouse) return `home T${turn + turns}`;
      return `ready T${turn + turns + 1}`;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

/** `W3/10` (the wave counter of the top bar). */
export function waveLabel(view: PlayerView): string {
  return `W${Math.min(view.wave, view.totalWaves)}/${view.totalWaves}`;
}

/** Top bar label of the turn: `PLAN`, `T16` or `OVER`. */
export function turnLabel(view: PlayerView): string {
  if (view.phase === 'planning') return 'PLAN';
  if (view.phase === 'over') return 'OVER';
  return `T${view.turn}`;
}

/** Wave summary: `~7 enemy units · North, East`. */
export function intelLine(view: PlayerView): string {
  const it = view.intel;
  const sides = it.sectors.map((id) => capitalize(sectorName(id))).join(', ');
  return `~${plural(it.estimatedCount, 'enemy unit')}${sides ? ` · ${sides}` : ''}`;
}

// ---------------------------------------------------------------------------
// Game over
// ---------------------------------------------------------------------------

/** Title of the end screen. */
export function outcomeTitle(outcome: Outcome | null): string {
  return outcome === 'victory' ? 'Territory held' : 'Warehouse lost';
}

/** One-sentence summary of the end screen. */
export function outcomeSummary(view: PlayerView): string {
  const kills = plural(view.stats.kills, 'enemy unit');
  return view.outcome === 'victory'
    ? `All ${view.totalWaves} waves stopped. ${capitalize(kills)} destroyed.`
    : `You held out until wave ${view.wave} of ${view.totalWaves}. ${capitalize(kills)} destroyed.`;
}

/** Labelled statistics for the end screen. */
export function statLines(stats: Readonly<GameStats>): [string, string][] {
  return [
    ['Enemy units destroyed', String(stats.kills)],
    ['FPV strikes', `${stats.strikes} (${stats.duds} misses)`],
    ['Drones delivered', String(stats.dronesDelivered)],
    ['Game units lost', String(stats.unitsLost)],
    ['Trucks lost', String(stats.trucksLost)],
    ['Supply wasted at the cap', String(stats.supplyWasted)],
  ];
}

// ---------------------------------------------------------------------------
// Rule popovers (the (i) buttons)
// ---------------------------------------------------------------------------

/** Topics of the (i) popovers. */
export type RuleTopic =
  'strike' | 'recon' | 'outpost' | 'deploy' | 'planning' | 'trucks' | 'wave' | 'mine' | 'warehouse';

/** Rule text behind an (i) button, with numbers from the rules. */
export function ruleText(topic: RuleTopic, rules: PlayerRules): string {
  const { fpv, recon, outpost } = rules.units;
  const sp = fpv.streakProtection;
  switch (topic) {
    case 'strike':
      return `An FPV spot reaches targets within ${plural(fpv.range, 'hex', 'hexes')}. The hit chance is ${pct(fpv.hitChance)}, ${pct(fpv.jammedHitChance)} when a spotted EW team jams the target. After ${plural(sp.duds, 'miss', 'misses')} in a row a spot gets +${pct(sp.bonus)} until it hits. One launch per spot per turn; each strike uses one drone.`;
    case 'recon':
      return `A UAV watches ${plural(recon.loiterRadius, 'hex', 'hexes')} around a point up to ${recon.uavRange} hexes from its wing, for ${recon.flightTurns} turns, then recharges ${plural(recon.rechargeTurns, 'turn')}. A mission is a route of up to ${recon.missionPoints} points: the UAV flies to the next one every turn. When ready, Auto-launch repeats it after every recharge; Wait for order leaves the launch to you. On contact, Hold & spot keeps the UAV over enemy units it sees until they are gone. A lost UAV is ordered again by itself. After a loss or a recall, the next launch waits for your order. Orders are carried out at the start of the enemy turn, before AA fire: the new area is seen from the next turn.`;
    case 'outpost':
      return `Always spots adjacent enemy units. On Hold fire (the default) it stays hidden, but it stops nobody. Firing, it pins adjacent enemy units and shoots (${pct(outpost.hitChance)}, ${pct(outpost.armoredHitChance)} against armor) but reveals itself. A hidden outpost can open with a surprise attack (+${pct(outpost.surpriseBonus)}). ${outpost.maxHp} HP, heals between waves.`;
    case 'deploy':
      return `Orders are given in planning and carried out when the wave starts. A moved unit packs up for 1 turn, travels ${plural(fpv.travelMovePoints, 'move point')} a turn like a truck, then digs in for 1 turn. Until it is ready it does nothing, and on the road it is as exposed as a truck.`;
    case 'planning':
      return 'Pick a unit, then tap a marked hex. The price is paid now; changing the hex or cancelling is free until the wave starts. New units drive out from the warehouse and dig in for a turn.';
    case 'trucks':
      return `A truck carries ${plural(rules.logistics.truckCapacity, 'crate')} (one drone each, ${rules.logistics.crateCost} supply when loaded). Idle trucks leave on their own at the end of the turn, priority units first, then the emptiest FPV spots. Trucks route around enemy units you can see; a hidden one on the route destroys the truck.`;
    case 'wave':
      return 'Intel estimates the size of the next wave and the sides it comes from; one side may be wrong. Enemy units enter on the marked map edges.';
    case 'mine':
      return 'Planted by a sapper on a hex your trucks used. Trucks drive around revealed mines. An FPV strike clears one; every mine is swept when the wave ends.';
    case 'warehouse':
      return `Holds the supply pool (at most ${rules.economy.supplyCap}) and the trucks. It survives ${plural(rules.economy.warehouseHits, 'hit')}: every enemy unit that reaches it costs one.`;
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------
// Map sizes
// ---------------------------------------------------------------------------

/** Display names of the map size presets (DESIGN.md 6.14). */
export const MAP_SIZE_NAME: Readonly<Record<MapSizeId, string>> = {
  small: 'Small',
  standard: 'Standard',
  large: 'Large',
  veryLarge: 'Very large',
  huge: 'Huge',
};

/** A map size in hexes, e.g. `11 × 15`. */
export function sizeText(size: CustomMapSize): string {
  return `${size.width} × ${size.height}`;
}

// ---------------------------------------------------------------------------
// How to play
// ---------------------------------------------------------------------------

/** One entry of the "How to play" list: a bold term and its explanation. */
export interface HelpItem {
  readonly term: string;
  readonly text: string;
}

/** The "How to play" section, with numbers from the rules. */
export function howToPlay(
  rules: PlayerRules,
  totalWaves: number,
  kinds: ReadonlySet<EnemyKind>,
): HelpItem[] {
  const { fpv, recon, outpost } = rules.units;
  const l = rules.logistics;
  const e = rules.economy;
  const enemies = Object.values(rules.enemies)
    .filter((d) => kinds.has(d.kind))
    .map((d) => `${d.letter} ${inSentence(d.name)}: ${inSentence(d.description)}`)
    .join(' ');
  const supports = capitalize(
    Object.values(rules.enemies)
      .filter((d) => d.support && kinds.has(d.kind))
      .map((d) => `${inSentence(d.name)}s`)
      .join(', '),
  );
  const scoutRadius = rules.enemies.scout.revealer?.radius ?? 2;
  const sapperGoal = rules.enemies.sapper.goal;
  const sapperTurns = sapperGoal.kind === 'truckRoutes' ? sapperGoal.recentTurns : 5;
  return [
    {
      term: 'Goal',
      text: `Hold the warehouse for ${totalWaves} waves. It survives ${plural(e.warehouseHits, 'hit')}: every enemy unit that reaches it costs one.`,
    },
    {
      term: 'End of a wave',
      text: `A wave is over when no fighting enemy unit is left. ${supports} only support the others: on their own they withdraw.`,
    },
    {
      term: 'The map',
      text: 'Drag to pan, pinch or use the mouse wheel to zoom. Map in the top bar opens the minimap with Fit. Arrows at the screen edge point to spotted enemy units out of view.',
    },
    {
      term: 'Planning',
      text: 'With nothing selected, the sheet shows the build bar: pick a unit, then tap a marked hex. You pay now and can change the hex or cancel for free until the wave starts. Select a placed unit to Move it or send it back to base (full refund when it arrives). Undo takes back any order. Press START WAVE when ready.',
    },
    {
      term: 'Deployment',
      text: `New units drive out from the warehouse when the wave starts, ${plural(fpv.travelMovePoints, 'move point')} a turn like trucks, then dig in for a turn. Units that move or return pack up for a turn first. Until it is ready a unit does nothing (grey tile with an hourglass). On the road it is as exposed as a truck.`,
    },
    {
      term: 'Fog of war',
      text: `You only see enemy units under a flying UAV or within ${rules.sensors.groundRange} hexes of an outpost or the warehouse. Hatched hexes are unobserved. A dashed diamond marks where an enemy unit was last seen.`,
    },
    {
      term: 'FPV spot',
      text: `Select an FPV spot first: its reach is outlined and every target it can reach shows its hit chance. Choose a target, then press STRIKE. "Also in reach" switches to another spot that can reach the same target. Range ${fpv.range}, one launch per spot per turn, ${pct(fpv.hitChance)} hit (${pct(fpv.jammedHitChance)} when jammed). Selecting an enemy unit shows which spots can reach it.`,
    },
    {
      term: 'Recon wing',
      text: `Select it, press Plan mission and tap up to ${recon.missionPoints} points (within ${recon.uavRange} hexes). The UAV flies from one to the next, one turn each, for ${recon.flightTurns} turns, recharges ${recon.rechargeTurns} and starts again; the mission is kept for the next waves. When it sees enemy units it stays to watch them until they are gone, or until you press Resume mission. Go to spot sends it anywhere in range; you can change or cancel an order until End turn. A ! marks a UAV in range of a spotted AA team: move it, or take the risk. If AA fire downs it, a new one is ordered by itself at End turn, a truck brings it, and it waits for your order to launch; so does a UAV you recall.`,
    },
    {
      term: 'Outpost',
      text: `Always spots adjacent enemy units. A new outpost is on Hold fire: hidden (dark tile), it only watches and stops nobody. Switch Hold fire off and it pins adjacent enemy units (easy FPV targets) and shoots, but reveals itself. A hidden outpost can open with a surprise attack: select the enemy unit next to it (+${pct(outpost.surpriseBonus)}, once). Revealed, it can’t hold fire until it moves to a new hex. ${outpost.maxHp} HP, heals between waves. Enemy units next to a firing outpost shoot back: each hits ${pct(rules.enemies.infantry.hitChance)} of the time for ${rules.enemies.infantry.damage} damage, armor for ${rules.enemies.armor.damage}.`,
    },
    {
      term: 'Trucks',
      text: `Drones reach the front only by truck. A truck carries ${plural(l.truckCapacity, 'crate')}; a crate is one drone and costs ${l.crateCost} supply when loaded (a new UAV takes ${recon.replacementCrates}). Idle trucks leave on their own, priority units first (stars in the Trucks sheet), then the emptiest FPV spots. Buy more trucks (${l.truckCost} supply, up to ${l.maxFleet}).`,
    },
    {
      term: 'No truck route',
      text: 'Trucks route around enemy units you can see. Green pips: a truck can reach the unit. Hollow orange pips and an orange rim: no route; the Trucks button shows an orange dot. Hold convoy stops new trips; Recall turns a truck back.',
    },
    {
      term: 'Supply',
      text: `+${e.incomePerTurn} every wave turn and +${e.waveBonus} for each cleared wave. The warehouse stores at most ${e.supplyCap}; anything above is lost, so spend it.`,
    },
    {
      term: 'Scout drones',
      text: `Later waves bring scout drones (S, drawn lifted over a shadow). They reveal every outpost within ${plural(scoutRadius, 'hex', 'hexes')} and then leave; outposts never fire at them, so strike them with FPV spots.`,
    },
    ...(kinds.has('sapper')
      ? [
          {
            term: 'Sappers and mines',
            text: `Sappers (P) plant mines on hexes your trucks used in the last ${plural(sapperTurns, 'turn')}. A hidden mine destroys the first truck that drives onto it. Sensors reveal mines; trucks drive around revealed ones. An FPV strike clears a mine. Menu > Sapper risk shows the hexes they can target.`,
          },
        ]
      : []),
    {
      term: 'Enemies adapt',
      text: 'Where they lose units, later waves avoid going. Menu > Enemy memory shows it.',
    },
    {
      term: 'Keys',
      text: 'Enter: End turn or Start wave. 1 to 9: choose a target. Space: strike. Z: undo. T: trucks. L: field log. M: minimap. F: fit. Escape: close or deselect.',
    },
    { term: 'Enemy types', text: enemies },
  ];
}
