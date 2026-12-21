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
 * Striking is unit-first (DESIGN.md 6.2): with an FPV spot selected, tapping
 * a target it can reach strikes it from that spot; selecting an enemy alone
 * only shows it. UAV buttons place orders that fly at End turn (6.3).
 *
 * After every successful action the game is autosaved (`save.ts`).
 *
 * @module
 */
import {
  apply,
  checkAction,
  legalActions,
  newGame,
  view,
  visibleEvents,
  type Action,
  type GameEvent,
  type GameState,
  type HexIndex,
  type PlayerView,
  type RejectReason,
  type UnitKind,
  type UnitView,
} from '../core/index.ts';
import { SaveSlot, type KeyValueStore } from './save.ts';
import { randomSeed } from './seed.ts';
import { strikeTargetAt, strikeTargets, type StrikeTarget } from './targets.ts';
import { logLines, rejectText, textContext, type LogLine, type Tone } from './text.ts';

/** What a map tap does right now. */
export type UiMode =
  | { readonly kind: 'none' }
  /** Tapping a hex places a unit of this kind. */
  | { readonly kind: 'build'; readonly unit: UnitKind }
  /** Tapping a hex sends this recon wing's UAV there. */
  | { readonly kind: 'aim'; readonly unitId: number; readonly action: 'launchUav' | 'retaskUav' }
  /** Planning: tapping a hex orders this unit there (DESIGN.md 6.6). */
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

/** One field-log entry; `id` increases, so the UI can key and animate entries. */
export interface LogEntry extends LogLine {
  readonly id: number;
}

/** A short message for the player (a rejected action, a load problem). */
export interface Notice {
  readonly id: number;
  readonly text: string;
  readonly tone: Tone;
}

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
  /** Log entries kept (the panel shows the latest few; default 60). */
  readonly maxLog?: number;
}

const NO_MODE: UiMode = { kind: 'none' };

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

/** Owns the game state and the UI state; see the module comment. */
export class GameController {
  #state: GameState;
  #view: PlayerView;
  #legal: readonly Action[] | null = null;
  #targets: { mode: UiMode; state: GameState; set: ReadonlySet<HexIndex> } | null = null;
  #mode: UiMode = NO_MODE;
  #selection: Selection | null = null;
  #showMemory = false;
  #showSapperRisk = false;
  #log: LogEntry[] = [];
  #notice: Notice | null = null;
  #nextId = 1;
  readonly #slot: SaveSlot;
  readonly #makeSeed: () => string;
  readonly #maxLog: number;
  readonly #changeListeners = new Set<ChangeListener>();
  readonly #eventListeners = new Set<EventsListener>();

  constructor(options: ControllerOptions = {}) {
    this.#slot = new SaveSlot(options.store ?? null);
    this.#makeSeed = options.makeSeed ?? (() => randomSeed());
    this.#maxLog = options.maxLog ?? 60;
    if (options.initialState) {
      this.#state = options.initialState;
      this.#view = view(this.#state);
      return;
    }
    const loaded = this.#slot.load();
    const wanted = options.seed ?? null;
    if (loaded.kind === 'ok' && (wanted === null || String(loaded.data.state.seed) === wanted)) {
      this.#state = loaded.data.state;
      this.#view = view(this.#state);
      this.#showMemory = loaded.data.prefs.showMemory;
      this.#pushLog(loaded.data.log);
      this.#pushLog([{ text: 'Game resumed.', tone: 'neutral' }]);
      return;
    }
    const seed = wanted ?? this.#makeSeed();
    this.#state = newGame(seed);
    this.#view = view(this.#state);
    if (loaded.kind === 'error') {
      this.#pushLog([{ text: 'The saved game could not be loaded.', tone: 'bad' }]);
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

  /** The engine's verdict on an action: `null` if legal, else why not. */
  check(action: Action): RejectReason | null {
    return checkAction(this.#state, action);
  }

  /** Every legal action now (cached per state). */
  legalActions(): readonly Action[] {
    this.#legal ??= legalActions(this.#state);
    return this.#legal;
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
      } else if (mode.kind === 'aim' && a.type === mode.action && a.unitId === mode.unitId) {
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
    const result = apply(this.#state, action);
    if (!result.ok) {
      this.#setNotice(rejectText(result.reason, action, before.rules), 'bad');
      this.#emitChange();
      return false;
    }
    this.#state = result.state;
    this.#legal = null;
    this.#view = view(result.state);
    const events = visibleEvents(result.events, result.state);
    this.#pushLog(logLines(events, textContext([before, this.#view])));
    this.#notice = null;
    const placed = events.find((e) => e.type === 'unitPlaced');
    if (placed && this.#mode.kind === 'build') {
      this.#mode = NO_MODE;
      this.#selection = { kind: 'unit', id: placed.unitId };
    }
    if (action.type === 'launchUav' || action.type === 'retaskUav' || action.type === 'moveUnit') {
      this.#mode = NO_MODE;
    }
    this.#reconcile();
    this.#save();
    for (const fn of this.#eventListeners) {
      fn(events, before, this.#view);
    }
    this.#emitChange();
    return true;
  }

  /**
   * Handles a tap on a map hex: acts in build / aim mode; with an FPV spot
   * selected, strikes a target it can reach there from that spot (DESIGN.md
   * 6.2); else selects (cycling stacks).
   */
  tapHex(hex: HexIndex): void {
    const mode = this.#mode;
    if (mode.kind === 'build') {
      this.dispatch({ type: 'place', unit: mode.unit, hex });
      return;
    }
    if (mode.kind === 'aim') {
      this.dispatch({ type: mode.action, unitId: mode.unitId, hex });
      return;
    }
    if (mode.kind === 'move') {
      this.dispatch({ type: 'moveUnit', unitId: mode.unitId, hex });
      return;
    }
    const sel = this.#selection;
    if (sel?.kind === 'unit') {
      const target = strikeTargetAt(this.#view, sel.id, hex);
      if (target) {
        if (target.kind === 'enemy') this.strike(sel.id, target.id);
        else this.strikeMine(sel.id, target.hex);
        return;
      }
    }
    const options = this.#selectablesAt(hex);
    const current = options.findIndex((s) => sameSelection(s, this.#selection));
    const next = options[(current + 1) % options.length] ?? { kind: 'hex', hex };
    this.select(next);
  }

  /** Selects something (or clears the selection with `null`). */
  select(selection: Selection | null): void {
    this.#selection = selection;
    this.#emitChange();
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
      this.#setNotice(this.reasonText(probe) ?? 'No free hex to build on.', 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = { kind: 'build', unit };
    this.#notice = null;
    this.#emitChange();
  }

  /**
   * Enters aim mode for a recon wing: launch if its UAV is ready, re-task if
   * it is flying. Explains why if the engine allows neither now.
   */
  beginAim(unitId: number): void {
    const unit = this.#view.units.find((u) => u.id === unitId);
    if (unit?.kind !== 'recon') {
      this.#setNotice(rejectText(unit ? 'wrongUnitKind' : 'unknownUnit'), 'bad');
      this.#emitChange();
      return;
    }
    const action = unit.uav.status === 'flying' ? 'retaskUav' : 'launchUav';
    const legal = this.legalActions().some((a) => a.type === action && a.unitId === unitId);
    if (!legal) {
      const probe: Action = { type: action, unitId, hex: unit.hex };
      this.#setNotice(this.reasonText(probe) ?? 'The UAV cannot be tasked now.', 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = { kind: 'aim', unitId, action };
    this.#selection = { kind: 'unit', id: unitId };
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
      this.#setNotice(this.reasonText(probe) ?? 'No free hex to move to.', 'bad');
      this.#emitChange();
      return;
    }
    this.#mode = { kind: 'move', unitId };
    this.#selection = { kind: 'unit', id: unitId };
    this.#notice = null;
    this.#emitChange();
  }

  /** Leaves build, aim or move mode. @returns true if a mode was active. */
  cancelMode(): boolean {
    if (this.#mode.kind === 'none') return false;
    this.#mode = NO_MODE;
    this.#emitChange();
    return true;
  }

  /** Escape key: leave the current mode, else clear the selection. */
  escape(): void {
    if (!this.cancelMode() && this.#selection !== null) {
      this.select(null);
    }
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

  /** Starts a new game (fresh seed unless one is given) and saves it. */
  newGame(seed?: string): void {
    const before = this.#view;
    this.#state = newGame(seed ?? this.#makeSeed());
    this.#view = view(this.#state);
    this.#legal = null;
    this.#mode = NO_MODE;
    this.#selection = null;
    this.#notice = null;
    this.#log = [];
    this.#pushLog(this.#welcome());
    this.#save();
    for (const fn of this.#eventListeners) {
      fn([], before, this.#view);
    }
    this.#emitChange();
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
      { text: `New game. Seed ${this.seed}.`, tone: 'neutral' },
      {
        text: 'Place your defenses, then start the wave. Try an outpost and an FPV spot covering the likely approach, and a recon wing behind them.',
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

  /** Drops a mode or selection that no longer makes sense after the state changed. */
  #reconcile(): void {
    const v = this.#view;
    const mode = this.#mode;
    if (mode.kind === 'build' && v.phase !== 'planning') {
      this.#mode = NO_MODE;
    } else if (mode.kind === 'aim') {
      const legal = this.legalActions().some(
        (a) => a.type === mode.action && a.unitId === mode.unitId,
      );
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
  }

  #pushLog(lines: readonly LogLine[]): void {
    for (const l of lines) {
      this.#log.push({ id: this.#nextId++, text: l.text, tone: l.tone });
    }
    if (this.#log.length > this.#maxLog) {
      this.#log.splice(0, this.#log.length - this.#maxLog);
    }
  }

  #setNotice(text: string, tone: Tone): void {
    this.#notice = { id: this.#nextId++, text, tone };
  }

  #save(): void {
    this.#slot.save(this.#state, this.#log, { showMemory: this.#showMemory });
  }

  #emitChange(): void {
    for (const fn of this.#changeListeners) {
      fn();
    }
  }
}
