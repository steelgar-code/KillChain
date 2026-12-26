/**
 * The game controller: the client's single owner of the engine state.
 *
 * It holds the `GameState` in a private field and exposes only what the
 * player may know: the engine's `view(state)`, the *visible* events of each
 * action (`visibleEvents`), legality checks and the UI state (mode,
 * selection, overlay toggles, field log, notices). The UI and the renderer
 * never see the `GameState`, so hidden information cannot leak into the DOM
 * or the canvas (DESIGN.md section 4; ESLint forbids importing `GameState`
 * anywhere else in `src/client`).
 *
 * Every rule decision goes through the engine: `apply` changes the game,
 * `checkAction` / `legalActions` decide which buttons and hexes are enabled,
 * and reject reasons become messages via `text.ts`.
 *
 * Striking goes through one target panel (DESIGN.md 6.9): with an FPV spot
 * selected, tapping a target it can reach *chooses* it (brackets and an
 * action line on the map); selecting an enemy unit or mine first chooses it
 * for the best spot. The STRIKE button then confirms (`confirmStrike`); a
 * target that survives stays chosen for the next best spot. UAV buttons
 * place orders that fly at End turn (6.3).
 *
 * The controller also owns the client-only state around the game: the
 * per-kind unit numbers (`labels.ts`), which single panel is open (trucks,
 * field log, wave info, menu; docs/UI.md: one panel at a time), the event
 * feed's hidden flag, and an undo stack for actions with no dice roll.
 *
 * After every successful action the game is autosaved (`save.ts`), with the
 * field log (grouped by wave, turn and side) and the unit numbers.
 *
 * @module
 */
import {
  apply,
  checkAction,
  firstMetKinds,
  getGrid,
  hexDistance,
  firstWaves,
  kindsInPlay,
  legalActions,
  newGame,
  rulesFor,
  view,
  visibleEvents,
  type Action,
  type EnemyKind,
  type GameEvent,
  type GameMode,
  type GameState,
  type HexIndex,
  type MapSize,
  type PlayerView,
  type RejectReason,
  type UnitKind,
  type UnitView,
} from '../core/index.ts';
import { autoTargets, nextAutoStrike, warehouseThreats } from './auto-strike.ts';
import type { AnimationSpeed } from './effects.ts';
import { txt } from './i18n/index.ts';
import { Labels } from './labels.ts';
import { reconWing } from './missions.ts';
import { orderText } from './orders.ts';
import { SaveSlot, type KeyValueStore, type LogSide } from './save.ts';
import { randomSeed } from './seed.ts';
import {
  bestSpot,
  spotOptions,
  strikeTargets,
  targetOdds,
  type StrikeTarget,
  type TargetRef,
} from './targets.ts';
import {
  alertTexts,
  lastFlightLines,
  logLines,
  rejectText,
  textContext,
  type AlertText,
  type LogLine,
  type Tone,
} from './text.ts';

export type { LogSide } from './save.ts';

/** What a map tap does right now. */
export type UiMode =
  | { readonly kind: 'none' }
  /** Tapping a hex places a unit of this kind. */
  | { readonly kind: 'build'; readonly unit: UnitKind }
  /** Go to spot: tapping a hex sends this recon wing's flying UAV there. */
  | { readonly kind: 'aim'; readonly unitId: number }
  /** Tapping hexes adds and removes points of this wing's mission (DESIGN.md 6.15). */
  | { readonly kind: 'plan'; readonly unitId: number }
  /**
   * FPV scouting (DESIGN.md 6.24): tapping a hex chooses what this FPV spot
   * searches; `confirmScout` launches the drone.
   */
  | { readonly kind: 'scout'; readonly unitId: number; readonly hex: HexIndex | null }
  /** Tapping a hex orders this unit there (DESIGN.md 6.6, 6.31). */
  | { readonly kind: 'move'; readonly unitId: number };

/**
 * The hex where a unit is shown on the map: a unit still in reserve at the
 * warehouse is shown on its planned hex (DESIGN.md 6.6).
 */
export function unitMapHex(unit: Pick<UnitView, 'hex' | 'deploy' | 'destination'>): HexIndex {
  return unit.deploy === 'reserve' && unit.destination !== null ? unit.destination : unit.hex;
}

/** What the selection card shows. */
export type Selection =
  | { readonly kind: 'unit'; readonly id: number }
  | { readonly kind: 'enemy'; readonly id: number }
  /** A revealed mine (mines have no id; the hex holds at most one). */
  | { readonly kind: 'mine'; readonly hex: HexIndex }
  | { readonly kind: 'truck'; readonly id: number }
  | { readonly kind: 'warehouse' }
  | { readonly kind: 'hex'; readonly hex: HexIndex };

/**
 * One field-log entry; `id` increases, so the UI can key and animate
 * entries. `wave`, `turn` (0 in planning) and `side` group the field log.
 */
export interface LogEntry extends LogLine {
  readonly id: number;
  /** Shown in the event feed and the default field log (else routine). */
  readonly important: boolean;
  readonly wave: number;
  readonly turn: number;
  readonly side: LogSide;
}

/**
 * The one panel opened from the chrome (docs/UI.md section 3): the trucks
 * overview (dock), the field log (event feed), wave info (top bar) or the
 * menu (and How to play, opened from it). `brief` is the centred card that
 * opens on its own at the start of a planning phase: `Area cleared` with
 * the next wave's intel, or the briefing of a new game. `none` lets the
 * selection decide the bottom sheet.
 *
 * `menu`, `help`, `newGame` and `intro` (the briefing, reopened) are modal
 * cards: nothing under them can be used until they are closed.
 */
export type Panel =
  'none' | 'trucks' | 'units' | 'log' | 'wave' | 'brief' | 'menu' | 'help' | 'newGame' | 'intro';

/** The panels that open as a modal card. */
const MODAL_PANELS: ReadonlySet<Panel> = new Set<Panel>(['menu', 'help', 'newGame', 'intro']);

/**
 * What the `Area cleared` card reports about the wave just cleared: its
 * rewards (from the wave-clear events) and, when the client saw the wave
 * start, the enemy units stopped and the player's losses in it.
 */
export interface WaveReport {
  readonly wave: number;
  /** Supply added: the wave bonus, or the full restock of survival. */
  readonly bonus: number;
  /** Drones restocked. */
  readonly drones: number;
  /** Supply the restock took from the pool (free in survival). */
  readonly restockCost: number;
  /** Outposts healed back to full. */
  readonly healed: number;
  /** Trucks called back to the warehouse. */
  readonly trucksBack: number;
  /** UAVs that were up or recharging and are ready again. */
  readonly uavsReady: number;
  /** Lost UAVs replaced by the full restock of survival (DESIGN.md 6.29). */
  readonly newUavs: number;
  /** The warehouse was repaired: a won Hard game went on in survival. */
  readonly repaired: boolean;
  /** Enemy units destroyed during the wave (`null`: the wave began before a reload). */
  readonly stopped: number | null;
  /** Game units and trucks lost during the wave (`null` as above). */
  readonly losses: number | null;
}

/** Stats at the start of a wave, for the wave report. */
interface WaveStart {
  readonly kills: number;
  readonly lost: number;
}

/** The report of a cleared wave from the action that cleared it. */
export function waveReport(
  events: readonly GameEvent[],
  before: PlayerView,
  after: PlayerView,
  start: WaveStart | null,
): WaveReport {
  let wave = before.wave;
  let bonus = 0;
  let drones = 0;
  let restockCost = 0;
  let trucksBack = 0;
  let newUavs = 0;
  let repaired = false;
  let cleared = false;
  for (const e of events) {
    if (e.type === 'waveCleared') {
      cleared = true;
      wave = e.wave;
      bonus = e.bonus;
    } else if (e.type === 'survivalStarted') {
      cleared = true;
      repaired = true;
    } else if (e.type === 'restocked') {
      bonus += e.supply;
      drones += e.drones;
      newUavs += e.uavs;
    } else if (cleared && e.type === 'lullRestock') {
      drones += e.drones;
      restockCost += e.cost;
    } else if (cleared && e.type === 'truckReturned') {
      trucksBack++;
    }
  }
  const maxHp = before.rules.units.outpost.maxHp;
  const alive = new Set(after.units.map((u) => u.id));
  const healed = before.units.filter(
    (u) => u.kind === 'outpost' && u.hp < maxHp && alive.has(u.id),
  ).length;
  const uavsReady = before.units.filter(
    (u) =>
      u.kind === 'recon' &&
      alive.has(u.id) &&
      (u.uav.status === 'flying' || u.uav.status === 'recharging'),
  ).length;
  const lost = after.stats.unitsLost + after.stats.trucksLost;
  return {
    wave,
    bonus,
    drones,
    restockCost,
    healed,
    trucksBack,
    uavsReady,
    newUavs,
    repaired,
    stopped: start ? after.stats.kills - start.kills : null,
    losses: start ? lost - start.lost : null,
  };
}

/** The target chosen for the selected FPV spot (confirmed with STRIKE). */
export type ChosenTarget = TargetRef;

/**
 * Actions that can be undone: orders and toggles with no dice roll that
 * reveal nothing (docs/UI.md section 6). Strikes, End turn and Start wave
 * cannot be undone.
 */
const UNDOABLE: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'place',
  'moveUnit',
  'returnUnit',
  'cancelUnitOrder',
  'launchUav',
  'retaskUav',
  'recallUav',
  'cancelUavOrder',
  'addMissionPoint',
  'removeMissionPoint',
  'clearMission',
  'launchMission',
  'toggleMissionHold',
  'toggleAutoLaunch',
  'toggleWatchContacts',
  'orderUav',
  'toggleHold',
  'togglePriority',
  'buyTruck',
  'recallTruck',
  'toggleHoldConvoy',
]);

/** Everything an undo restores. */
interface UndoStep {
  readonly state: GameState;
  readonly labels: Labels;
  readonly log: readonly LogEntry[];
  readonly selection: Selection | null;
  readonly target: ChosenTarget | null;
}

/**
 * The confirmation of the last planning order for the Orders rail's status
 * line (docs/UI.md section 3): the unit it concerns (the rail reads its
 * current timing from the view) and the log line as a fallback.
 */
export interface RailNote {
  readonly id: number;
  readonly action: Action['type'];
  readonly unitId: number | null;
  readonly text: string;
}

/** Planning actions whose confirmation shows in the Orders rail. */
const RAIL_ACTIONS: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'place',
  'moveUnit',
  'returnUnit',
  'cancelUnitOrder',
  'buyTruck',
  'launchMission',
  'cancelUavOrder',
]);

/** Orders the rail confirms during a wave, where the Units button opens it (DESIGN.md 6.31). */
const WAVE_RAIL_ACTIONS: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'place',
  'moveUnit',
  'cancelUnitOrder',
  'buyTruck',
]);

/** Planning actions after which the unit sheet gives way to the Orders rail. */
const BACK_TO_RAIL: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'moveUnit',
  'returnUnit',
  'cancelUnitOrder',
  'launchMission',
  'cancelUavOrder',
]);

/** A short message for the player (a rejected action, a load problem). */
export interface Notice {
  readonly id: number;
  readonly text: string;
  readonly tone: Tone;
}

/**
 * A notice popup (docs/UI.md section 3): title, one or two lines and OK. At
 * most one is shown at a time; the rest wait in a queue.
 */
export interface Alert extends AlertText {
  readonly id: number;
}

/**
 * A question before the turn or the planning ends (DESIGN.md 6.19): FPV spots
 * that can still strike an enemy unit, or supply left for a game unit or truck.
 */
export type Question =
  | { readonly kind: 'endTurn'; readonly spots: readonly number[] }
  | { readonly kind: 'startWave'; readonly supply: number };

/** Called after anything the UI shows has changed. */
export type ChangeListener = () => void;

/**
 * Called after a successful action with its visible events and the views
 * before and after it (effects use them to place floating texts).
 */
export type EventsListener = (
  events: readonly GameEvent[],
  before: PlayerView,
  after: PlayerView,
) => void;

/** Options of {@link GameController}. */
export interface ControllerOptions {
  /** Storage for the autosave; `null` or omitted disables saving. */
  readonly store?: KeyValueStore | null;
  /**
   * Seed requested by the page (the `?seed=` URL parameter). A saved game
   * with a different seed is replaced by a new game with this one.
   */
  readonly seed?: string | null;
  /** Generator of seeds for new games (default: {@link randomSeed}). */
  readonly makeSeed?: () => string;
  /** Start from this state instead of loading or creating one (tests). */
  readonly initialState?: GameState;
  /** Log entries kept (the field log shows them all; default 200). */
  readonly maxLog?: number;
  /** Undo steps kept (default 30). */
  readonly maxUndo?: number;
}

const NO_MODE: UiMode = { kind: 'none' };

/** Id of the unit a placement created, if any. */
function placedId(events: readonly GameEvent[]): number | undefined {
  for (const e of events) if (e.type === 'unitPlaced') return e.unitId;
  return undefined;
}

/** True if two selections point at the same thing. */
export function sameSelection(a: Selection | null, b: Selection | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'unit':
    case 'enemy':
    case 'truck':
      return a.id === (b as typeof a).id;
    case 'hex':
    case 'mine':
      return a.hex === (b as typeof a).hex;
    case 'warehouse':
      return true;
    default:
      return false;
  }
}

/** True if a strike target is the chosen one. */
function sameTarget(t: StrikeTarget, c: ChosenTarget): boolean {
  return c.kind === 'enemy'
    ? t.kind === 'enemy' && t.id === c.id
    : t.kind === 'mine' && t.hex === c.hex;
}

/**
 * The field-log group of the lines an action produced, from the view before
 * it: planning orders and the wave start are `plan`; End turn resolves the
 * enemy turn that follows the player's turn; anything else is the player's
 * turn.
 */
export function logGroup(
  before: Pick<PlayerView, 'wave' | 'turn' | 'phase'>,
  action: Action | null,
): Pick<LogEntry, 'wave' | 'turn' | 'side'> {
  if (before.phase === 'planning' || action?.type === 'startWave') {
    return { wave: before.wave, turn: 0, side: 'plan' };
  }
  return {
    wave: before.wave,
    turn: before.turn,
    side: action?.type === 'endTurn' ? 'enemy' : 'you',
  };
}

/** Owns the game state and the UI state; see the module comment. */
export class GameController {
  #state: GameState;
  #view!: PlayerView;
  #legal: readonly Action[] | null = null;
  #targets: { mode: UiMode; state: GameState; set: ReadonlySet<HexIndex> } | null = null;
  #mode: UiMode = NO_MODE;
  #selection: Selection | null = null;
  #showMemory = false;
  #showSapperRisk = false;
  #log: LogEntry[] = [];
  #notice: Notice | null = null;
  #nextId = 1;
  #labels = new Labels();
  #panel: Panel = 'none';
  #target: ChosenTarget | null = null;
  /** Hex of the one-line terrain pill (a plain terrain tap), or `null`. */
  #pill: HexIndex | null = null;
  #railNote: RailNote | null = null;
  /** The enemy unit a search struck: its panel opens once the search has played. */
  #followUp: TargetRef | null = null;
  #report: WaveReport | null = null;
  #waveStart: WaveStart | null = null;
  #newKinds: { readonly view: PlayerView; readonly kinds: readonly EnemyKind[] } | null = null;
  #undo: UndoStep[] = [];
  #feedHidden = false;
  /** Id of the newest log entry when the player last looked at the feed or the field log. */
  #feedSeen = 0;
  /** The field log lists routine lines too ("Show all"; a saved preference). */
  #logShowAll = false;
  /** Notice popups waiting to be shown, the open one first. */
  #alerts: Alert[] = [];
  #question: Question | null = null;
  /** Auto-strike is on (DESIGN.md 6.22), with the enemy unit it struck last. */
  #auto: { lastEnemy: number | null } | null = null;
  /** Mission changes made since plan mode began (what its Undo can take back). */
  #planSteps = 0;
  /** "Pause on alerts": losses and supply waits open notice popups (a saved preference). */
  #pauseOnAlerts = true;
  #animation: AnimationSpeed = 'normal';
  /** The full briefing has been closed once (saved): later games open on the short one. */
  #briefed = false;
  /** The panels Back returns to from the open modal card, the last one first. */
  #trail: Panel[] = [];
  readonly #slot: SaveSlot;
  readonly #makeSeed: () => string;
  readonly #maxLog: number;
  readonly #maxUndo: number;
  readonly #changeListeners = new Set<ChangeListener>();
  readonly #eventListeners = new Set<EventsListener>();

  constructor(options: ControllerOptions = {}) {
    this.#slot = new SaveSlot(options.store ?? null);
    this.#makeSeed = options.makeSeed ?? (() => randomSeed());
    this.#maxLog = options.maxLog ?? 200;
    this.#maxUndo = options.maxUndo ?? 30;
    if (options.initialState) {
      this.#state = options.initialState;
      this.#setView(view(this.#state));
      return;
    }
    const loaded = this.#slot.load();
    const wanted = options.seed ?? null;
    if (loaded.kind === 'ok' && (wanted === null || String(loaded.data.state.seed) === wanted)) {
      this.#state = loaded.data.state;
      this.#labels = Labels.fromSaved(loaded.data.labels);
      this.#setView(view(this.#state));
      this.#showMemory = loaded.data.prefs.showMemory;
      this.#feedHidden = loaded.data.prefs.feedHidden === true;
      this.#logShowAll = loaded.data.prefs.logShowAll === true;
      this.#pauseOnAlerts = loaded.data.prefs.pauseOnAlerts !== false;
      this.#animation = loaded.data.prefs.animation ?? 'normal';
      this.#briefed = loaded.data.prefs.briefed === true;
      for (const l of loaded.data.log) {
        this.#log.push({
          id: this.#nextId++,
          text: l.text,
          tone: l.tone,
          // Older saves did not mark lines: keep them visible.
          important: l.important ?? true,
          wave: l.wave ?? this.#view.wave,
          turn: l.turn ?? this.#view.turn,
          side: l.side ?? 'plan',
        });
      }
      this.#feedSeen = this.#nextId - 1;
      this.#pushLog([{ text: txt.resumed, tone: 'neutral' }]);
      return;
    }
    const seed = wanted ?? this.#makeSeed();
    this.#state = newGame(seed);
    this.#setView(view(this.#state));
    // The intel brief opens at the start of every planning phase (DESIGN.md 6.8).
    this.#panel = 'brief';
    if (loaded.kind === 'error') {
      this.#pushLog([{ text: txt.loadFailed, tone: 'bad', important: true }]);
    }
    this.#pushLog(this.#welcome());
    this.#save();
  }

  // ---- read access -------------------------------------------------------

  /** The player's view of the game (a fresh object per state; do not mutate). */
  get view(): PlayerView {
    return this.#view;
  }

  /** The seed of the current game, as shown to the player. */
  get seed(): string {
    return String(this.#view.seed);
  }

  /** Current map-tap mode. */
  get mode(): UiMode {
    return this.#mode;
  }

  /** Current selection, or `null`. */
  get selection(): Selection | null {
    return this.#selection;
  }

  /** The "Enemy memory" overlay is on. */
  get showMemory(): boolean {
    return this.#showMemory;
  }

  /**
   * The "Sapper risk" overlay is on (hexes sappers may mine: the view's
   * `recentTruckHexes`). A display preference of this session; not saved.
   */
  get showSapperRisk(): boolean {
    return this.#showSapperRisk;
  }

  /** Field log, oldest first. */
  get log(): readonly LogEntry[] {
    return this.#log;
  }

  /** The latest notice, or `null`. */
  get notice(): Notice | null {
    return this.#notice;
  }

  /** Per-kind numbers of units and trucks (docs/UI.md section 4). */
  get labels(): Labels {
    return this.#labels;
  }

  /** Display name of a unit or truck by id, e.g. `FPV 4` or `Truck 1`. */
  name(id: number): string {
    return this.#labels.name(id);
  }

  /** The open panel (`none`: the selection decides the sheet). */
  get panel(): Panel {
    return this.#panel;
  }

  /**
   * Enemy kinds of the current wave's intel that the player meets for the
   * first time in the campaign (the NEW marks of the intel brief; DESIGN.md
   * 6.8). Only waves before the current one are read.
   */
  get newKinds(): readonly EnemyKind[] {
    const v = this.#view;
    if (this.#newKinds?.view !== v) {
      const kinds = firstMetKinds(
        firstWaves(rulesFor(this.#state), v.intel.wave - 1),
        v.intel.wave,
        v.intel.kinds,
      );
      this.#newKinds = { view: v, kinds };
    }
    return this.#newKinds.kinds;
  }

  /** The map size this game was started with (DESIGN.md 6.14). */
  get mapSize(): MapSize {
    return this.#state.options.mapSize;
  }

  /**
   * The enemy kinds the campaign uses at all: kinds in no wave (sappers for
   * now; DESIGN.md 6.12) are left out of the menu and How to play.
   */
  get kindsInPlay(): ReadonlySet<EnemyKind> {
    return kindsInPlay(rulesFor(this.#state));
  }

  /** The target chosen for the selected FPV spot, or `null`. */
  get target(): ChosenTarget | null {
    return this.#target;
  }

  /**
   * Hex of the terrain pill: a plain terrain tap shows a one-line pill there
   * instead of a sheet (docs/UI.md section 3); `null` when none.
   */
  get pill(): HexIndex | null {
    return this.#pill;
  }

  /**
   * The report of the wave just cleared for the `Area cleared` card, or
   * `null` before the first wave (the card is then the briefing of a new game).
   */
  get report(): WaveReport | null {
    return this.#report;
  }

  /** The confirmation of the last planning order (Orders rail), or `null`. */
  get railNote(): RailNote | null {
    return this.#railNote;
  }

  /**
   * The game unit just placed or moved, on the hex it was ordered to, until something else is done: the map shows what it reaches from there
   * and the Orders rail what the terrain does (DESIGN.md 6.25).
   */
  get placed(): { readonly id: number; readonly kind: UnitKind; readonly hex: HexIndex } | null {
    const note = this.#railNote;
    if (note === null || (note.action !== 'place' && note.action !== 'moveUnit')) return null;
    if (this.#view.phase === 'over' || this.#selection !== null || this.#pill !== null) {
      return null;
    }
    const unit = this.#view.units.find((u) => u.id === note.unitId);
    if (!unit) return null;
    return { id: unit.id, kind: unit.kind, hex: unit.destination ?? unit.hex };
  }

  /**
   * The chosen target with the selected spot's odds on it, or `null` when no
   * target is chosen (or the spot can no longer strike it).
   */
  chosenStrike(): { readonly unitId: number; readonly target: StrikeTarget } | null {
    const sel = this.#selection;
    const t = this.#target;
    if (sel?.kind !== 'unit' || t === null) return null;
    const found = strikeTargets(this.#view, sel.id).find((s) => sameTarget(s, t));
    return found ? { unitId: sel.id, target: found } : null;
  }

  /** True if the last undoable action can be undone now (while planning a mission: its points). */
  get canUndo(): boolean {
    if (this.#mode.kind === 'plan' && this.#planSteps === 0) return false;
    return this.#undo.length > 0;
  }

  /** The event feed is hidden (the field log still records everything). */
  get feedHidden(): boolean {
    return this.#feedHidden;
  }

  /**
   * Important log entries added since the player last looked at the feed or
   * the field log (the hidden feed's `NEW` counter; 0 while the feed is shown).
   */
  get feedUnseen(): number {
    if (!this.#feedHidden) return 0;
    let n = 0;
    for (const e of this.#log) {
      if (e.id > this.#feedSeen && e.important && e.tone !== 'turn') n++;
    }
    return n;
  }

  /** The field log lists routine lines too ("Show all"). */
  get logShowAll(): boolean {
    return this.#logShowAll;
  }

  /** The open notice popup, or `null` (the rest wait in a queue). */
  get alert(): Alert | null {
    return this.#alerts[0] ?? null;
  }

  /** The open question before End turn or Start wave, or `null`. */
  get question(): Question | null {
    return this.#question;
  }

  /** Auto-strike is on: the shell calls {@link autoStep} until it is off. */
  get autoStriking(): boolean {
    return this.#auto !== null;
  }

  /** How many enemy units auto-strike could strike now. */
  get autoTargets(): number {
    return autoTargets(this.#view).length;
  }

  /** Notice popups still waiting behind the open one. */
  get alertsQueued(): number {
    return Math.max(0, this.#alerts.length - 1);
  }

  /** "Pause on alerts" is on: losses and supply waits open notice popups. */
  get pauseOnAlerts(): boolean {
    return this.#pauseOnAlerts;
  }

  /** How fast turns and strikes play on the map. */
  get animation(): AnimationSpeed {
    return this.#animation;
  }

  /** True once the player has closed the full briefing: later games open on the short one. */
  get briefed(): boolean {
    return this.#briefed;
  }

  /** The open panel is a modal card: nothing under it can be used. */
  get modal(): boolean {
    return MODAL_PANELS.has(this.#panel);
  }

  /** The open modal card was opened from another card, which {@link backPanel} shows again. */
  get canGoBack(): boolean {
    return this.modal && this.#trail.length > 0;
  }

  /** True if a tap on the hex would select something other than the terrain. */
  occupied(hex: HexIndex): boolean {
    return this.#selectablesAt(hex).some((x) => x.kind !== 'hex');
  }

  /** The engine's verdict on an action: `null` if legal, else why not. */
  check(action: Action): RejectReason | null {
    return checkAction(this.#state, action);
  }

  /** Every legal action now (cached per state). */
  legalActions(): readonly Action[] {
    this.#legal ??= legalActions(this.#state);
    return this.#legal;
  }

  /**
   * The player's view as it would be after an action, without taking it
   * (`null` if the engine rejects it). The sheets use it for timing tags,
   * e.g. the route a Return to base order would take.
   */
  preview(action: Action): PlayerView | null {
    const result = apply(this.#state, action);
    return result.ok ? view(result.state) : null;
  }

  /** Message for an action that is not legal now, or `null` if it is. */
  reasonText(action: Action): string | null {
    const reason = this.check(action);
    return reason === null ? null : rejectText(reason, action, this.#view.rules);
  }

  /** Hexes a tap would act on in the current mode (legal placements or UAV targets). */
  targets(): ReadonlySet<HexIndex> {
    const cached = this.#targets;
    if (cached?.mode === this.#mode && cached.state === this.#state) {
      return cached.set;
    }
    const mode = this.#mode;
    const set = new Set<HexIndex>();
    for (const a of this.legalActions()) {
      if (mode.kind === 'build' && a.type === 'place' && a.unit === mode.unit) {
        set.add(a.hex);
      } else if (mode.kind === 'aim' && a.type === 'retaskUav' && a.unitId === mode.unitId) {
        set.add(a.hex);
      } else if (mode.kind === 'plan' && a.type === 'addMissionPoint' && a.unitId === mode.unitId) {
        set.add(a.hex);
      } else if (mode.kind === 'scout' && a.type === 'scout' && a.unitId === mode.unitId) {
        set.add(a.hex);
      } else if (mode.kind === 'move' && a.type === 'moveUnit' && a.unitId === mode.unitId) {
        set.add(a.hex);
      }
    }
    this.#targets = { mode, state: this.#state, set };
    return set;
  }

  /**
   * What the FPV spot `unitId` can strike now, with its odds (enemies, then
   * mines; empty for other units and outside a wave).
   */
  strikeTargets(unitId: number): StrikeTarget[] {
    return strikeTargets(this.#view, unitId);
  }

  /**
   * The engine's reject reason for a strike on an enemy from each FPV spot
   * (`null` where the strike is legal), in unit order.
   */
  strikeReasons(enemyId: number): (RejectReason | null)[] {
    return this.#view.units
      .filter((u) => u.kind === 'fpv')
      .map((u) => this.check({ type: 'strike', unitId: u.id, enemyId }));
  }

  /**
   * The engine's reject reason for a strike on the mine at `hex` from each
   * FPV spot (`null` where the strike is legal), in unit order.
   */
  mineStrikeReasons(hex: HexIndex): (RejectReason | null)[] {
    return this.#view.units
      .filter((u) => u.kind === 'fpv')
      .map((u) => this.check({ type: 'strikeMine', unitId: u.id, hex }));
  }

  // ---- subscriptions -----------------------------------------------------

  /** Subscribes to UI changes; returns an unsubscribe function. */
  onChange(fn: ChangeListener): () => void {
    this.#changeListeners.add(fn);
    return () => this.#changeListeners.delete(fn);
  }

  /** Subscribes to the visible events of each action; returns an unsubscribe function. */
  onEvents(fn: EventsListener): () => void {
    this.#eventListeners.add(fn);
    return () => this.#eventListeners.delete(fn);
  }

  // ---- commands ----------------------------------------------------------

  /**
   * Applies a player action through the engine.
   *
   * @returns true if the engine accepted it; otherwise a notice explains why.
   */
  dispatch(action: Action): boolean {
    const before = this.#view;
    const prior = this.#state;
    const result = apply(prior, action);
    if (!result.ok) {
      this.#setNotice(rejectText(result.reason, action, before.rules), 'bad');
      this.#emitChange();
      return false;
    }
    // Undo only what rolled no dice and changed no phase or turn (a guard
    // on top of the list of undoable action types).
    const undoable =
      UNDOABLE.has(action.type) &&
      result.state.rng === prior.rng &&
      result.state.phase === prior.phase &&
      result.state.turn === prior.turn;
    if (undoable) {
      this.#undo.push({
        state: prior,
        labels: this.#labels,
        log: [...this.#log],
        selection: this.#selection,
        target: this.#target,
      });
      if (this.#undo.length > this.#maxUndo) this.#undo.shift();
    } else {
      this.#undo = [];
    }
    this.#question = null;
    this.#followUp = null;
    if (action.type !== 'strike') this.#auto = null;
    this.#state = result.state;
    this.#legal = null;
    this.#setView(view(result.state));
    const events = visibleEvents(result.events, result.state);
    const ctx = textContext([before, this.#view], this.#labels);
    this.#pushLog(logLines(events, ctx), logGroup(before, action));
    // A UAV on its last turn of flight: an important feed line, once.
    this.#pushLog(lastFlightLines(before, this.#view, ctx), {
      wave: this.#view.wave,
      turn: this.#view.turn,
      side: 'you',
    });
    if (this.#pauseOnAlerts) {
      for (const a of alertTexts(events, ctx)) this.#alerts.push({ id: this.#nextId++, ...a });
    }
    // A popup or the end of the wave stops auto-strike.
    if (this.#alerts.length > 0 || this.#view.phase !== 'wave') this.#auto = null;
    this.#notice = null;
    this.#pill = null;
    const inWave = before.phase === 'wave' && this.#view.phase === 'wave';
    if (
      (before.phase === 'planning' && RAIL_ACTIONS.has(action.type)) ||
      (inWave && WAVE_RAIL_ACTIONS.has(action.type))
    ) {
      // The Orders rail confirms the order; a placement keeps its type armed.
      const lines = this.#log.slice(-1);
      this.#railNote = {
        id: this.#nextId++,
        action: action.type,
        unitId: 'unitId' in action ? action.unitId : (placedId(events) ?? null),
        text: lines[0]?.text ?? '',
      };
    }
    if (this.#mode.kind === 'plan') {
      this.#planSteps++;
    } else if (action.type === 'retaskUav' || action.type === 'moveUnit') {
      this.#mode = NO_MODE;
    }
    if (before.phase === 'planning' && BACK_TO_RAIL.has(action.type)) {
      this.#selection = null;
    }
    if (inWave && action.type === 'moveUnit') {
      // The unit's sheet closes, like the wing's after Go to spot: a short
      // message says when the unit is ready.
      this.#selection = null;
      const unit = this.#view.units.find((u) => u.id === action.unitId);
      const text = unit ? orderText(this.#view, unit, this.name(unit.id)) : null;
      if (text !== null) this.#setNotice(text, 'neutral');
    }
    // A launched mission or a new spot for the UAV needs nothing more: the
    // wing's sheet closes, at once for Launch mission and Go to spot, and when
    // the UAV takes off for Launch on Auto.
    const selected = this.#selection;
    if (
      action.type === 'launchMission' ||
      action.type === 'retaskUav' ||
      (selected?.kind === 'unit' &&
        events.some((e) => e.type === 'uavLaunched' && e.unitId === selected.id))
    ) {
      this.#selection = null;
    }
    if (
      this.#view.phase === 'wave' &&
      this.#auto === null &&
      (action.type === 'strike' || action.type === 'strikeMine' || action.type === 'attack')
    ) {
      this.#afterStrike(
        action.type === 'strikeMine'
          ? { kind: 'mine', hex: action.hex }
          : { kind: 'enemy', id: action.enemyId },
      );
    }
    if (action.type === 'scout') {
      // The map shows the search first: what it found, then the strike. The
      // panel of that target opens after it ({@link showFollowUp}).
      this.#mode = NO_MODE;
      this.#selection = null;
      this.#target = null;
      const struck = events.find((e) => e.type === 'strike');
      if (struck && this.#view.phase === 'wave') {
        this.#followUp = { kind: 'enemy', id: struck.enemyId };
      }
    }
    if (action.type === 'endTurn' || action.type === 'startWave') {
      this.#target = null;
    }
    if (action.type === 'endTurn' || action.type === 'startWave') {
      // Nothing stays armed for the next turn: a tap must not buy by accident.
      if (this.#mode.kind === 'build' || this.#mode.kind === 'move') this.#mode = NO_MODE;
      if (this.#panel === 'units') this.#panel = 'none';
      this.#railNote = null;
    }
    if (action.type === 'startWave') {
      const st = before.stats;
      this.#waveStart = { kills: st.kills, lost: st.unitsLost + st.trucksLost };
    }
    if (before.phase !== 'planning' && this.#view.phase === 'planning') {
      // A wave ended (or the game goes on in survival): the Area cleared card with the next wave's intel opens
      // (DESIGN.md 6.8).
      this.#report = waveReport(events, before, this.#view, this.#waveStart);
      this.#waveStart = null;
      this.#mode = NO_MODE;
      this.#selection = null;
      this.#target = null;
      this.#panel = 'brief';
    }
    this.#reconcile();
    this.#save();
    for (const fn of this.#eventListeners) {
      fn(events, before, this.#view);
    }
    this.#emitChange();
    return true;
  }

  /** A search still plays on the map and may have a target to go on with. */
  get followUp(): boolean {
    return this.#followUp !== null;
  }

  /**
   * The search has played: goes on with the enemy unit it found, if that is
   * still there and the player has not turned to something else.
   */
  showFollowUp(): void {
    const ref = this.#followUp;
    if (ref === null) return;
    this.#followUp = null;
    const free = this.#selection === null && this.#pill === null && this.#panel === 'none';
    if (free && this.#mode.kind === 'none') this.#afterStrike(ref);
    this.#emitChange();
  }

  /**
   * The main button: starts the wave or ends the turn. When something useful
   * would be left undone it opens a {@link Question} first (DESIGN.md 6.19).
   */
  proceed(): void {
    const { phase } = this.#view;
    if (phase === 'over') return;
    const action: Action = { type: phase === 'planning' ? 'startWave' : 'endTurn' };
    const question = this.reasonText(action) === null ? this.#leftUndone() : null;
    if (question === null) {
      this.dispatch(action);
      return;
    }
    this.#question = question;
    this.#emitChange();
  }

  /**
   * Starts auto-strike (DESIGN.md 6.22): from now on every {@link autoStep}
   * does one strike, and the last one ends the turn.
   */
  startAutoStrike(): void {
    if (this.#auto !== null || this.autoTargets === 0) return;
    this.#auto = { lastEnemy: null };
    this.#mode = NO_MODE;
    this.#selection = null;
    this.#target = null;
    this.#pill = null;
    this.#panel = 'none';
    this.#emitChange();
  }

  /** Stops auto-strike before its next strike; the turn stays open. */
  stopAutoStrike(): void {
    if (this.#auto === null) return;
    this.#auto = null;
    this.#emitChange();
  }

  /** The enemy unit auto-strike strikes next, or `null` when it is done. */
  get autoNext(): number | null {
    return this.#auto && (nextAutoStrike(this.#view, this.#auto.lastEnemy)?.enemyId ?? null);
  }

  /**
   * One step of auto-strike: the next strike, or, when nothing is left to
   * strike, the end of the turn. The turn stays open, with a notice, if a
   * spotted enemy unit could hit the warehouse on its next move.
   */
  autoStep(): void {
    if (this.#auto === null) return;
    const next = nextAutoStrike(this.#view, this.#auto.lastEnemy);
    if (next !== null) {
      this.#auto.lastEnemy = next.enemyId;
      if (!this.dispatch({ type: 'strike', ...next })) this.stopAutoStrike();
      return;
    }
    this.#auto = null;
    const threats = warehouseThreats(this.#view);
    if (threats.length === 0) {
      this.dispatch({ type: 'endTurn' });
      return;
    }
    const names = [...new Set(threats.map((e) => txt.names.enemy[e.kind]))];
    this.#setNotice(txt.auto.threat(names), 'bad');
    this.#emitChange();
  }

  /** Answers the open question: Yes goes on, No goes back to the game. */
  answer(yes: boolean): void {
    const q = this.#question;
    if (q === null) return;
    this.#question = null;
    if (!yes || !this.dispatch({ type: q.kind })) this.#emitChange();
  }

  /**
   * What the player could still do now, worth a question: supply for a game
   * unit or a truck while planning; during a wave, FPV strikes on enemy units.
   * Mines and the surprise attacks of hidden outposts do not count: a hidden
   * outpost holds its fire because the player wants it to.
   */
  #leftUndone(): Question | null {
    const v = this.#view;
    if (v.phase === 'planning') {
      const buys = this.legalActions().some((a) => a.type === 'place' || a.type === 'buyTruck');
      return buys ? { kind: 'startWave', supply: v.supply } : null;
    }
    const spots = v.units
      .filter((u) => u.kind === 'fpv')
      .filter((u) => strikeTargets(v, u.id).some((t) => t.kind === 'enemy'))
      .map((u) => u.id);
    return spots.length > 0 ? { kind: 'endTurn', spots } : null;
  }

  /**
   * Handles a tap on a map hex: acts in build / aim / plan / move mode; with an FPV
   * spot selected, chooses a target it can reach there (DESIGN.md 6.2; the
   * STRIKE button confirms); else selects (cycling stacks).
   */
  tapHex(hex: HexIndex): void {
    const mode = this.#mode;
    if (mode.kind === 'build') {
      // A tap on a game unit or another selectable thing that is not a valid
      // hex leaves build mode and selects it; elsewhere the engine explains.
      const hit = this.#selectablesAt(hex);
      if (!this.targets().has(hex) && hit[0]?.kind !== 'hex') {
        this.#mode = NO_MODE;
        this.select(hit[0] ?? null);
        return;
      }
      this.dispatch({ type: 'place', unit: mode.unit, hex });
      return;
    }
    if (mode.kind === 'aim') {
      this.dispatch({ type: 'retaskUav', unitId: mode.unitId, hex });
      return;
    }
    if (mode.kind === 'plan') {
      const { unitId } = mode;
      const placed = reconWing(this.#view, unitId)?.mission.includes(hex) === true;
      this.dispatch({ type: placed ? 'removeMissionPoint' : 'addMissionPoint', unitId, hex });
      return;
    }
    if (mode.kind === 'move') {
      this.dispatch({ type: 'moveUnit', unitId: mode.unitId, hex });
      return;
    }
    if (mode.kind === 'scout') {
      const why = this.reasonText({ type: 'scout', unitId: mode.unitId, hex });
      if (why === null) {
        this.#mode = { ...mode, hex };
        this.#notice = null;
      } else {
        this.#setNotice(why, 'bad');
      }
      this.#emitChange();
      return;
    }
    const sel = this.#selection;
    if (sel?.kind === 'unit') {
      // The spot's targets on this hex; tapping the chosen one again moves on
      // to the next (an enemy unit standing on a revealed mine).
      const here = strikeTargets(this.#view, sel.id).filter((t) => t.hex === hex);
      if (here.length > 0) {
        const chosen = this.#target;
        const i = chosen === null ? -1 : here.findIndex((t) => sameTarget(t, chosen));
        const target = here[(i + 1) % here.length] ?? here[0];
        if (target) {
          this.#target =
            target.kind === 'enemy' ? { kind: 'enemy', id: target.id } : { kind: 'mine', hex };
          this.#panel = 'none';
          this.#notice = null;
          this.#emitChange();
          return;
        }
      }
    }
    const options = this.#selectablesAt(hex);
    if (options.length === 1 && options[0]?.kind === 'hex') {
      // Plain terrain: a one-line pill at the hex, no sheet (tap again to hide it).
      const again = this.#pill === hex;
      this.select(null);
      this.#panel = 'none';
      this.#pill = again ? null : hex;
      this.#emitChange();
      return;
    }
    const current = options.findIndex((s) => sameSelection(s, this.#selection));
    const next = options[(current + 1) % options.length] ?? { kind: 'hex', hex };
    this.select(next);
  }

  /**
   * Recon wings whose flying UAV watches `hex` (its loiter area covers it),
   * in unit order, with the UAV's turns of battery left (the terrain pill's
   * observer chips; docs/UI.md section 3).
   */
  observersAt(hex: HexIndex): { readonly unitId: number; readonly turnsLeft: number }[] {
    const v = this.#view;
    const grid = getGrid(v.width, v.height);
    const radius = v.rules.units.recon.loiterRadius;
    const out: { unitId: number; turnsLeft: number }[] = [];
    for (const u of v.units) {
      if (u.kind !== 'recon' || u.uav.status !== 'flying') continue;
      if (hexDistance(grid, u.uav.center, hex) <= radius) {
        out.push({ unitId: u.id, turnsLeft: u.uav.turnsLeft });
      }
    }
    return out;
  }

  /** Opens the full terrain sheet of the pill's hex (its Details chevron). */
  pillDetails(): void {
    const hex = this.#pill;
    if (hex !== null) this.select({ kind: 'hex', hex });
  }

  /** Hides the terrain pill. @returns true if it was shown. */
  closePill(): boolean {
    if (this.#pill === null) return false;
    this.#pill = null;
    this.#emitChange();
    return true;
  }

  /**
   * Selects something (or clears the selection with `null`). Selecting
   * closes an open panel (one sheet at a time) and drops a chosen target.
   * Selecting an enemy unit or a revealed mine during a wave opens the
   * target panel with the best FPV spot preselected (DESIGN.md 6.9): the
   * selection becomes that spot with the target chosen. With no spot able
   * to strike it, the target alone is selected.
   */
  select(selection: Selection | null): void {
    const ref: TargetRef | null =
      selection?.kind === 'enemy'
        ? { kind: 'enemy', id: selection.id }
        : selection?.kind === 'mine'
          ? { kind: 'mine', hex: selection.hex }
          : null;
    const spot = ref === null ? null : bestSpot(spotOptions(this.#view, ref));
    if (ref !== null && spot !== null) {
      this.#pill = null;
      this.chooseStrike(spot, ref);
      return;
    }
    if (!sameSelection(selection, this.#selection)) this.#target = null;
    this.#selection = selection;
    this.#followUp = null;
    this.#pill = null;
    if (selection !== null) this.#panel = 'none';
    this.#emitChange();
  }

  /**
   * Selects an FPV spot and chooses a target for it in one step (a spot chip
   * of the target panel, or a target in the spot's list). Does nothing if
   * the spot cannot strike that target now.
   */
  chooseStrike(unitId: number, target: ChosenTarget): void {
    const ok = strikeTargets(this.#view, unitId).some((s) => sameTarget(s, target));
    if (!ok) return;
    this.#mode = NO_MODE;
    this.#selection = { kind: 'unit', id: unitId };
    this.#target = target;
    this.#panel = 'none';
    this.#notice = null;
    this.#emitChange();
  }

  /** Drops the chosen target (the spot stays selected). @returns true if one was chosen. */
  clearTarget(): boolean {
    if (this.#target === null) return false;
    this.#target = null;
    this.#emitChange();
    return true;
  }

  /**
   * Strikes the chosen target from the selected FPV spot (the STRIKE
   * button). The target stays chosen while the spot can still strike it.
   */
  confirmStrike(): boolean {
    const chosen = this.chosenStrike();
    if (chosen === null) {
      this.#setNotice(txt.explain.chooseTarget, 'neutral');
      this.#emitChange();
      return false;
    }
    const t = chosen.target;
    const unit = this.#view.units.find((u) => u.id === chosen.unitId);
    if (unit?.kind === 'outpost' && t.kind === 'enemy') {
      return this.dispatch({ type: 'attack', unitId: unit.id, enemyId: t.id });
    }
    return t.kind === 'enemy'
      ? this.strike(chosen.unitId, t.id)
      : this.strikeMine(chosen.unitId, t.hex);
  }

  /** Opens a panel, or closes it if it is already open. Clears the selection and mode. */
  togglePanel(panel: Exclude<Panel, 'none'>): void {
    if (this.#panel === panel) {
      this.closePanel();
      return;
    }
    const from = this.#panel;
    if (!MODAL_PANELS.has(panel)) this.#trail = [];
    else if (from === 'brief' || MODAL_PANELS.has(from)) this.#trail.unshift(from);
    else this.#trail = [];
    this.#panel = panel;
    if (panel === 'units') this.#railNote = null;
    if (panel === 'log') this.#feedSeen = this.#nextId - 1;
    this.#pill = null;
    this.#mode = NO_MODE;
    this.#selection = null;
    this.#target = null;
    this.#emitChange();
  }

  /** Closes the open panel. @returns true if one was open. */
  closePanel(): boolean {
    if (this.#panel === 'none') return false;
    if (this.#panel === 'brief' && this.#report === null && !this.#briefed) {
      this.#briefed = true;
      this.#save();
    }
    this.#panel = 'none';
    this.#trail = [];
    this.#emitChange();
    return true;
  }

  /** Returns to the card the open modal card was opened from, or closes it. */
  backPanel(): boolean {
    const back = this.modal ? this.#trail.shift() : undefined;
    if (back === undefined) return this.closePanel();
    this.#panel = back;
    this.#emitChange();
    return true;
  }

  /** Hides or shows the event feed (saved with the game). */
  toggleFeed(): void {
    this.#feedHidden = !this.#feedHidden;
    this.#feedSeen = this.#nextId - 1;
    this.#save();
    this.#emitChange();
  }

  /** Closes the open notice popup; the next one in the queue opens. */
  dismissAlert(): boolean {
    if (this.#alerts.length === 0) return false;
    this.#alerts.shift();
    this.#emitChange();
    return true;
  }

  /** Turns "Pause on alerts" on or off (saved); off also drops the queued popups. */
  togglePauseOnAlerts(): void {
    this.#pauseOnAlerts = !this.#pauseOnAlerts;
    if (!this.#pauseOnAlerts) this.#alerts = [];
    this.#save();
    this.#emitChange();
  }

  /** Sets how fast turns and strikes play on the map (saved with the game). */
  setAnimation(speed: AnimationSpeed): void {
    this.#animation = speed;
    this.#save();
    this.#emitChange();
  }

  /** Shows or hides routine lines in the field log (saved with the game). */
  toggleLogShowAll(): void {
    this.#logShowAll = !this.#logShowAll;
    this.#save();
    this.#emitChange();
  }

  /**
   * Reverts the last undoable action (orders and toggles with no dice roll;
   * docs/UI.md section 6): the game state, unit numbers, field log and
   * selection go back to how they were, and the autosave follows.
   *
   * @returns true if something was undone.
   */
  undo(): boolean {
    const plan = this.#mode.kind === 'plan' ? this.#mode : null;
    if (plan && !this.canUndo) return false;
    const step = this.#undo.pop();
    if (!step) {
      this.#setNotice(txt.explain.nothingToUndo, 'neutral');
      this.#emitChange();
      return false;
    }
    const before = this.#view;
    this.#state = step.state;
    this.#legal = null;
    this.#labels = step.labels;
    this.#view = view(step.state);
    this.#log = [...step.log];
    this.#selection = step.selection;
    this.#target = step.target;
    if (plan) this.#planSteps--;
    this.#mode = plan ?? NO_MODE;
    this.#notice = null;
    this.#pill = null;
    this.#railNote = null;
    this.#reconcile();
    this.#save();
    for (const fn of this.#eventListeners) {
      fn([], before, this.#view);
    }
    this.#emitChange();
    return true;
  }

  /**
   * Enters build mode for a unit kind (pressing the same button again leaves
   * it). If the engine allows no placement of that kind, explains why instead.
   */
  beginBuild(unit: UnitKind): void {
    if (this.#mode.kind === 'build' && this.#mode.unit === unit) {
      this.cancelMode();
      return;
    }
    const legal = this.legalActions().some((a) => a.type === 'place' && a.unit === unit);
    if (!legal) {
      const probe: Action = {
        type: 'place',
        unit,
        hex: this.#view.buildable[0] ?? this.#view.warehouse,
      };
      this.#setNotice(this.reasonText(probe) ?? txt.explain.noFreeHexBuild, 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = { kind: 'build', unit };
    this.#selection = null;
    this.#target = null;
    this.#pill = null;
    this.#railNote = null;
    this.#notice = null;
    this.#emitChange();
  }

  /**
   * Enters aim mode for a recon wing (Go to spot): the next tap sends its
   * flying UAV there. Explains why if the engine does not allow it now.
   */
  beginAim(unitId: number): void {
    this.#beginUavMode({ kind: 'aim', unitId }, 'retaskUav');
  }

  /**
   * Enters plan mode for a recon wing: every tap adds a point to its mission,
   * or removes the point on that hex, until the mode is left with Done
   * (DESIGN.md 6.15).
   */
  beginPlan(unitId: number): void {
    this.#planSteps = 0;
    this.#beginUavMode({ kind: 'plan', unitId }, 'addMissionPoint', 'removeMissionPoint');
  }

  /**
   * Enters scout mode for an FPV spot (DESIGN.md 6.24), with `hex` already
   * chosen if given. Explains why if the spot cannot launch now.
   */
  beginScout(unitId: number, hex: HexIndex | null = null): void {
    const at = hex ?? this.#view.units.find((u) => u.id === unitId)?.hex ?? this.#view.warehouse;
    const why = this.reasonText({ type: 'scout', unitId, hex: at });
    if (why !== null) {
      this.#setNotice(why, 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = { kind: 'scout', unitId, hex };
    this.#selection = { kind: 'unit', id: unitId };
    this.#target = null;
    this.#pill = null;
    this.#panel = 'none';
    this.#notice = null;
    this.#emitChange();
  }

  /** Launches the drone at the hex chosen in scout mode. @returns true if it flew. */
  confirmScout(): boolean {
    const mode = this.#mode;
    if (mode.kind !== 'scout' || mode.hex === null) return false;
    return this.dispatch({ type: 'scout', unitId: mode.unitId, hex: mode.hex });
  }

  /** Enters a recon wing's map mode if one of the actions it uses is legal, else says why not. */
  #beginUavMode(
    mode: Extract<UiMode, { kind: 'aim' | 'plan' }>,
    ...types: ('retaskUav' | 'addMissionPoint' | 'removeMissionPoint')[]
  ): void {
    const { unitId } = mode;
    const legal = this.legalActions().some(
      (a) => types.some((t) => t === a.type) && 'unitId' in a && a.unitId === unitId,
    );
    if (!legal) {
      const hex = this.#view.units.find((u) => u.id === unitId)?.hex ?? this.#view.warehouse;
      const probe: Action = { type: types[0] ?? 'retaskUav', unitId, hex };
      this.#setNotice(this.reasonText(probe) ?? txt.explain.uavCantGo, 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = mode;
    this.#selection = { kind: 'unit', id: unitId };
    this.#pill = null;
    this.#notice = null;
    this.#emitChange();
  }

  /**
   * Enters move mode for a unit in planning (DESIGN.md 6.6): the next tap on
   * a highlighted hex orders it there (for a unit in reserve, a new
   * placement hex). Pressing Move again leaves it. Explains why if the
   * engine allows no move order now.
   */
  beginMove(unitId: number): void {
    if (this.#mode.kind === 'move' && this.#mode.unitId === unitId) {
      this.cancelMode();
      return;
    }
    const legal = this.legalActions().some((a) => a.type === 'moveUnit' && a.unitId === unitId);
    if (!legal) {
      const probe: Action = {
        type: 'moveUnit',
        unitId,
        hex: this.#view.buildable[0] ?? this.#view.warehouse,
      };
      this.#setNotice(this.reasonText(probe) ?? txt.explain.noFreeHexMove, 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = { kind: 'move', unitId };
    this.#selection = { kind: 'unit', id: unitId };
    this.#pill = null;
    this.#notice = null;
    this.#emitChange();
  }

  /** Leaves build, aim, plan or move mode. @returns true if a mode was active. */
  cancelMode(): boolean {
    if (this.#mode.kind === 'none') return false;
    this.#mode = NO_MODE;
    this.#railNote = null;
    this.#emitChange();
    return true;
  }

  /**
   * Escape key: hide the terrain pill, else drop a chosen target, else leave
   * the current mode, else close the open panel (or go back to the card it
   * was opened from), else clear the selection.
   */
  escape(): void {
    if (this.closePill() || this.clearTarget() || this.cancelMode() || this.backPanel()) return;
    if (this.#selection !== null) this.select(null);
  }

  /**
   * Strikes an enemy from the given FPV spot (unit-first: the player picks
   * the striker; DESIGN.md 6.2). The selection stays on the spot.
   */
  strike(unitId: number, enemyId: number): boolean {
    return this.dispatch({ type: 'strike', unitId, enemyId });
  }

  /** Strikes the revealed mine at `hex` from the given FPV spot, to clear it (DESIGN.md 5.28). */
  strikeMine(unitId: number, hex: HexIndex): boolean {
    return this.dispatch({ type: 'strikeMine', unitId, hex });
  }

  /** Toggles the "Sapper risk" overlay. */
  toggleSapperRisk(): void {
    this.#showSapperRisk = !this.#showSapperRisk;
    this.#emitChange();
  }

  /** Toggles the "Enemy memory" overlay. */
  toggleMemory(): void {
    this.#showMemory = !this.#showMemory;
    this.#save();
    this.#emitChange();
  }

  /**
   * Starts a new game and saves it: with a fresh seed unless one is given,
   * on a map of the current game's size and at its difficulty unless others
   * are chosen.
   */
  newGame(seed?: string, mapSize: MapSize = this.mapSize, mode: GameMode = this.#view.mode): void {
    const before = this.#view;
    this.#state = newGame(seed ?? this.#makeSeed(), { mapSize, mode });
    this.#labels = new Labels();
    this.#setView(view(this.#state));
    this.#legal = null;
    this.#mode = NO_MODE;
    this.#selection = null;
    this.#target = null;
    this.#pill = null;
    this.#railNote = null;
    this.#report = null;
    this.#waveStart = null;
    this.#panel = 'brief';
    this.#undo = [];
    this.#alerts = [];
    this.#question = null;
    this.#auto = null;
    this.#notice = null;
    this.#log = [];
    this.#pushLog(this.#welcome());
    this.#save();
    for (const fn of this.#eventListeners) {
      fn([], before, this.#view);
    }
    this.#emitChange();
  }

  /** After a win on Hard: goes on with survival waves (DESIGN.md 6.29). */
  continueSurvival(): void {
    this.dispatch({ type: 'continueSurvival' });
  }

  /** Shows a notice, e.g. why a disabled button cannot be used now. */
  explain(text: string): void {
    this.#setNotice(text, 'neutral');
    this.#emitChange();
  }

  /** Clears the notice if it is still the one with this id. */
  clearNotice(id: number): void {
    if (this.#notice?.id === id) {
      this.#notice = null;
      this.#emitChange();
    }
  }

  // ---- internals ---------------------------------------------------------

  #welcome(): LogLine[] {
    return [
      { text: txt.welcome(this.seed), tone: 'neutral' },
      {
        text: txt.welcomeTip,
        tone: 'neutral',
      },
    ];
  }

  /** Everything selectable on a hex, in tap-cycling order. */
  #selectablesAt(hex: HexIndex): Selection[] {
    const v = this.#view;
    const out: Selection[] = [];
    for (const e of v.enemies) {
      if (e.hex === hex) out.push({ kind: 'enemy', id: e.id });
    }
    if (v.mines.some((m) => m.hex === hex)) out.push({ kind: 'mine', hex });
    for (const u of v.units) {
      if (unitMapHex(u) === hex) out.push({ kind: 'unit', id: u.id });
    }
    for (const t of v.trucks) {
      if (t.hex === hex && hex !== v.warehouse) out.push({ kind: 'truck', id: t.id });
    }
    if (hex === v.warehouse) out.push({ kind: 'warehouse' });
    if (out.length === 0) out.push({ kind: 'hex', hex });
    return out;
  }

  /**
   * The target panel after a strike (DESIGN.md 6.9): a destroyed target
   * closes it; a target that survives keeps it open with the next best spot
   * preselected, or with the target alone when no spot is left this turn.
   */
  #afterStrike(ref: TargetRef): void {
    if (targetOdds(this.#view, ref) === null) {
      this.#selection = null;
      this.#target = null;
      return;
    }
    const spot = bestSpot(spotOptions(this.#view, ref));
    if (spot !== null) {
      this.#selection = { kind: 'unit', id: spot };
      this.#target = ref;
    } else {
      this.#selection = ref.kind === 'enemy' ? { kind: 'enemy', id: ref.id } : ref;
      this.#target = null;
    }
  }

  /** Drops a mode or selection that no longer makes sense after the state changed. */
  #reconcile(): void {
    const v = this.#view;
    const mode = this.#mode;
    if (mode.kind === 'build') {
      // Out of supply or free hexes: the armed type is disarmed.
      const legal = this.legalActions().some((a) => a.type === 'place' && a.unit === mode.unit);
      if (!legal) this.#mode = NO_MODE;
    } else if (mode.kind === 'aim') {
      const legal = this.legalActions().some(
        (a) => a.type === 'retaskUav' && a.unitId === mode.unitId,
      );
      if (!legal) this.#mode = NO_MODE;
    } else if (mode.kind === 'plan') {
      const legal = this.legalActions().some(
        (a) =>
          (a.type === 'addMissionPoint' || a.type === 'removeMissionPoint') &&
          a.unitId === mode.unitId,
      );
      if (!legal) this.#mode = NO_MODE;
    } else if (mode.kind === 'scout') {
      const legal = this.legalActions().some((a) => a.type === 'scout' && a.unitId === mode.unitId);
      if (!legal) this.#mode = NO_MODE;
    } else if (mode.kind === 'move') {
      const legal = this.legalActions().some(
        (a) => a.type === 'moveUnit' && a.unitId === mode.unitId,
      );
      if (!legal) this.#mode = NO_MODE;
    }
    const sel = this.#selection;
    if (sel?.kind === 'enemy' && !v.enemies.some((e) => e.id === sel.id)) {
      this.#selection = null;
    } else if (sel?.kind === 'unit' && !v.units.some((u) => u.id === sel.id)) {
      this.#selection = null;
    } else if (sel?.kind === 'truck' && !v.trucks.some((t) => t.id === sel.id)) {
      this.#selection = null;
    } else if (sel?.kind === 'mine' && !v.mines.some((m) => m.hex === sel.hex)) {
      this.#selection = null;
    }
    if (this.#target !== null && this.chosenStrike() === null) {
      this.#target = null;
    }
  }

  /** Sets the view and numbers any new units and trucks. */
  #setView(v: PlayerView): void {
    this.#view = v;
    this.#labels = this.#labels.with(v);
  }

  #pushLog(
    lines: readonly LogLine[],
    group: Pick<LogEntry, 'wave' | 'turn' | 'side'> = logGroup(this.#view, null),
  ): void {
    for (const l of lines) {
      this.#log.push({
        id: this.#nextId++,
        text: l.text,
        tone: l.tone,
        important: l.important === true,
        ...group,
      });
    }
    if (this.#log.length > this.#maxLog) {
      this.#log.splice(0, this.#log.length - this.#maxLog);
    }
  }

  #setNotice(text: string, tone: Tone): void {
    this.#notice = { id: this.#nextId++, text, tone };
  }

  #save(): void {
    this.#slot.save(
      this.#state,
      this.#log,
      {
        showMemory: this.#showMemory,
        feedHidden: this.#feedHidden,
        logShowAll: this.#logShowAll,
        pauseOnAlerts: this.#pauseOnAlerts,
        animation: this.#animation,
        briefed: this.#briefed,
      },
      this.#labels.toSaved(),
    );
  }

  #emitChange(): void {
    for (const fn of this.#changeListeners) {
      fn();
    }
  }
}
