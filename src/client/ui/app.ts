/**
 * The one-screen game shell (docs/UI.md section 2): the map fills the
 * screen and the chrome floats over it.
 *
 * - A. Top bar: `W3/10 · T16` (opens wave info), supply with income, the
 *   warehouse pips, Map (minimap with Fit) and Menu.
 * - B. Event feed, top left: the latest events over a soft scrim, older
 *   lines fading; a toggle hides it (`Events · 8 new`); tapping it opens the
 *   field log.
 * - C. Map: the stage with the canvas, the chip layer and the off-screen
 *   arrows (drawn by the renderer).
 * - D. Bottom sheet: at most one, above the dock (`sheet-*.ts`). From 900 px
 *   wide it is docked as a right-side panel.
 * - E. Dock: Trucks (idle/total, with a dot when a game unit has no truck
 *   route), Undo and the primary END TURN / START WAVE. While the map waits
 *   for a tap (Go to spot, mission points, a move) a slim bar takes its place.
 *
 * Also here: notices (toasts), the (i) rule popover, the game-over overlay
 * and the desktop keyboard shortcuts. The page never scrolls.
 *
 * @module
 */
import { MAP_SIZES, type HexIndex } from '../../core/index.ts';
import type { GameController, Question } from '../controller.ts';
import { fleetState } from '../fleet.ts';
import { setLanguage, txt, type LanguageId, type Texts } from '../i18n/index.ts';
import type { InstallOffer } from '../install.ts';
import { reconWing, waitingWings } from '../missions.ts';
import { rangeText, searchOdds } from '../scouting.ts';
import {
  endTurnQuestion,
  enemyKindName,
  startWaveQuestion,
  turnLabel,
  waveLabel,
} from '../text.ts';
import { h, renderInto, type Child } from './dom.ts';
import { icon } from './icons.ts';
import { renderBriefCard, renderOverlay } from './overlay.ts';
import { renderModal, type MenuState } from './modals.ts';
import { ordersSheet, panelSheet } from './sheet-panels.ts';
import type { SheetContent } from './sheet-kit.ts';
import { selectionSheet } from './sheet-units.ts';
import {
  BLOCKED_EVENT,
  INFO_EVENT,
  button,
  iconButton,
  rich,
  roundButton,
  type InfoDetail,
} from './widgets.ts';

/** What the shell asks of the map (set by `main.ts` once the renderer runs). */
export interface MapHooks {
  /** Fit the whole map into the free screen area. */
  fit(): void;
  /** Zoom by a factor around the centre of the free area. */
  zoom(factor: number): void;
  /** Pan so a hex is in view. */
  reveal(hex: HexIndex): void;
  /** Redraw the minimap (it was just opened). */
  minimap(): void;
  /** Milliseconds the last action still plays on the map (0: nothing moves). */
  playing(): number;
  /** Ends what still plays: everything is where it belongs at once. */
  skip(): void;
}

/** Screen space covered by the chrome, in CSS px from each edge. */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
  /** With the panels at the side: the part of their column above them, where the map is open. */
  readonly gap?: { readonly from: number; readonly to: number } | undefined;
}

/**
 * Pause between the end of a wave and its Area cleared card, in ms, so the
 * last hit is seen on the map first (docs/UI.md section 3).
 */
export const CLEARED_DELAY_MS = 1400;

/** Handles of the mounted shell. */
export interface UiShell {
  /** The full-bleed map stage (input listens here). */
  readonly stage: HTMLElement;
  /** The map canvas. */
  readonly canvas: HTMLCanvasElement;
  /** DOM layer for chips anchored to hexes (hit chances, badges). */
  readonly chips: HTMLElement;
  /** DOM layer for the off-screen arrows at the screen edges. */
  readonly edges: HTMLElement;
  /** Frame times of the map; hidden unless the menu's Speed readout is on. */
  readonly readout: HTMLElement;
  /** The minimap canvas inside the Map popover. */
  readonly minimap: HTMLCanvasElement;
  /** The minimap popover is open. */
  readonly minimapOpen: boolean;
  /** Map actions used by the chrome; replace with the renderer's. */
  map: MapHooks;
  /** Screen space the chrome covers now (the map keeps targets clear of it). */
  insets(): Insets;
  /** The player ended the playback: tell the results now. */
  tellResults(): void;
  /** Re-renders the chrome from the controller. */
  render(): void;
  /** Switches the language (the Menu); replace to remember it and redraw the map. */
  language: (id: LanguageId) => void;
  /** Handles a key press (desktop shortcuts); returns true if it acted. */
  key(ev: KeyPress): boolean;
}

/** What the shortcuts need of a key press. */
export type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> &
  Partial<Pick<KeyboardEvent, 'code'>>;

/** How long a notice stays, in ms. */
export const NOTICE_MS = 3500;

/** The shortest pause between two steps of auto-strike, also with animations off. */
export const AUTO_STEP_MS = 400;

/** Width from which the sheet docks as a right-side panel (matches `styles.css`). */
export const WIDE = 900;

/** A screen this low and at least this wide is a phone held sideways (matches `styles.css`). */
export const LOW = { height: 500, width: 560 } as const;

/** The panels stand on the right of the map, not below it (docs/UI.md section 2). */
export function panelAtSide(width: number, height: number): boolean {
  return width >= WIDE || (height <= LOW.height && width >= LOW.width);
}

/** Lines the event feed shows (important ones only). */
export const FEED_LINES = 2;

const NO_MAP: MapHooks = {
  fit: () => undefined,
  zoom: () => undefined,
  reveal: () => undefined,
  minimap: () => undefined,
  playing: () => 0,
  skip: () => undefined,
};

/**
 * Builds the shell inside `root` and keeps it in sync with the controller.
 *
 * @param install Installing the game as an app; `null` where there is none.
 */
export function mountUi(
  root: HTMLElement,
  c: GameController,
  install: InstallOffer | null = null,
): UiShell {
  const canvas = h('canvas', {
    class: 'map',
    attrs: { role: 'img' },
  });
  const chips = h('div', { class: 'chips' });
  const edges = h('div', { class: 'edges' });
  const stage = h('div', { class: 'stage' }, canvas, chips, edges);
  const top = h('header', { class: 'topbar' });
  const feed = h('section', { class: 'feed' });
  const minimap = h('canvas', {
    class: 'minimap',
    attrs: { role: 'img' },
  });
  const mapPop = h('div', { class: 'mappop', attrs: { hidden: true } });
  const toast = h('div', { class: 'toast', attrs: { 'aria-live': 'polite' } });
  const pop = h('div', { class: 'pop', attrs: { hidden: true } });
  const sheet = h('section', { class: 'sheet' });
  const dock = h('nav', { class: 'dock' });
  const waiting = h('div', { class: 'waiting' });
  const col = h('div', { class: 'col' }, toast, pop, waiting, sheet, dock);
  const over = h('div', { class: 'over' });
  // `Turn 4` over the map for a moment, so ending a turn is always seen.
  const turnTag = h('div', { class: 'turntag', attrs: { role: 'status' } });
  turnTag.addEventListener('animationend', () => {
    renderInto(turnTag);
  });
  // Notice popups (losses, supply waits) sit above everything; a tap closes them.
  const alertLayer = h('div', { class: 'alertover', attrs: { hidden: true } });
  alertLayer.addEventListener('click', (ev) => {
    // The question to install comes only once: a stray tap does not answer it.
    if (ev.target !== alertLayer || install?.open === true) return;
    if (c.question !== null) c.answer(false);
    else if (c.autoStriking) {
      // The second tap of a double tap on the button does not stop it.
      if (ev.detail < 2) c.stopAutoStrike();
    } else if (playTimer !== null) skipPlay();
    else c.dismissAlert();
  });
  // A tap on the dimmed map around a card closes it; during the pause
  // before the Area cleared card it shows the card at once.
  over.addEventListener('click', (ev) => {
    if (ev.target !== over || (c.panel !== 'brief' && !c.modal)) return;
    if (clearedTimer !== null) endClearedPause();
    else c.closePanel();
  });
  const readout = h('div', { class: 'readout', attrs: { hidden: true, 'aria-hidden': 'true' } });
  renderInto(root, stage, top, feed, mapPop, col, readout, turnTag, over, alertLayer);
  root.classList.add('kc');

  /** Names the fixed parts of the shell for screen readers, again when the language changes. */
  let labelled: Texts | null = null;
  function labelShell(): void {
    if (labelled === txt) return;
    labelled = txt;
    const parts: [Element, string][] = [
      [canvas, txt.aria.map],
      [feed, txt.aria.feed],
      [minimap, txt.aria.minimap],
      [sheet, txt.aria.details],
      [dock, txt.aria.dock],
    ];
    for (const [el, label] of parts) el.setAttribute('aria-label', label);
  }

  // A pressed button goes down at once, on touch screens too, where `:active`
  // comes late or not at all.
  let down: Element | null = null;
  const release = (): void => {
    down?.classList.remove('down');
    down = null;
  };
  root.addEventListener('pointerdown', (ev) => {
    release();
    const el = ev.target instanceof Element ? ev.target.closest('button') : null;
    if (el === null || el.getAttribute('aria-disabled') === 'true') return;
    el.classList.add('down');
    down = el;
  });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, release);

  let mapOpen = false;
  let info: InfoDetail | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let noticeShown = -1;
  const menu: MenuState = {
    language: (id) => {
      shell.language(id);
      render();
    },
    size: null,
    mode: null,
    custom: { width: MAP_SIZES.standard.width, height: MAP_SIZES.standard.height },
    readout: false,
    tab: 'rules',
    get install() {
      return install?.available === true
        ? () => {
            install.install();
          }
        : null;
    },
  };
  let lastSheet = '';
  /** The modal card of the last render ({@link ModalContent.id}). */
  let lastModal: string | null = null;
  /** Runs during the pause before the Area cleared card. */
  let clearedTimer: ReturnType<typeof setTimeout> | null = null;
  /** Runs while the turn plays on the map and a popup waits for it. */
  let playTimer: ReturnType<typeof setTimeout> | null = null;
  /** Runs until the next step of auto-strike. */
  let autoTimer: ReturnType<typeof setTimeout> | null = null;
  /** Runs while the last action plays on the map; its results are told after it. */
  let tellTimer: ReturnType<typeof setTimeout> | null = null;
  /** Until then the feed ends with this log entry, else `null`. */
  let told: number | null = null;
  /** The last log entry when the shell was last rendered. */
  let logEnd = 0;
  /** An action was just played: check on the next render whether popups wait. */
  let justActed = false;
  /** A turn or a wave just began: the next render flashes the main button and the wave pill. */
  let turned = false;

  root.addEventListener(BLOCKED_EVENT, (ev) => {
    if (ev instanceof CustomEvent && typeof ev.detail === 'string') c.explain(ev.detail);
  });
  root.addEventListener(INFO_EVENT, (ev) => {
    if (ev instanceof CustomEvent) {
      const d = ev.detail as InfoDetail;
      info = info?.title === d.title ? null : d;
      render();
    }
  });

  const shell: UiShell = {
    stage,
    canvas,
    chips,
    edges,
    readout,
    minimap,
    get minimapOpen() {
      return mapOpen;
    },
    map: NO_MAP,
    language: setLanguage,
    insets,
    tellResults,
    render,
    key,
  };

  function toggleMap(): void {
    mapOpen = !mapOpen;
    render();
  }

  function mainAction(): void {
    if (c.view.canContinue) c.continueSurvival();
    else if (c.view.phase === 'over') c.togglePanel('newGame');
    else c.proceed();
  }

  // ---- top bar -----------------------------------------------------------

  function renderTop(): Child[] {
    const v = c.view;
    const pips: Child[] = [];
    for (let k = 0; k < v.warehouseMaxHits; k++) {
      pips.push(h('i', { class: `wpip${k < v.warehouseHits ? ' full' : ''}` }));
    }
    return [
      h(
        'button',
        {
          class: `pill wavepill${c.panel === 'wave' ? ' on' : ''}${turned ? ' fired' : ''}`,
          key: 'wave',
          attrs: {
            type: 'button',
            'aria-label': txt.top.waveInfo(
              v.wave,
              v.totalWaves,
              v.phase === 'wave' ? v.turn : null,
              v.phase === 'planning',
            ),
            'aria-pressed': String(c.panel === 'wave'),
          },
          onClick: () => {
            c.togglePanel('wave');
          },
        },
        h('b', null, `${waveLabel(v)} · ${turnLabel(v)}`),
        icon('chevDown', 16),
      ),
      h(
        'div',
        {
          class: 'pill supply',
          attrs: {
            role: 'group',
            'aria-label': txt.top.supply(v.supply, v.supplyCap, v.income),
            title: txt.top.supplyTip(v.supply, v.supplyCap, v.income),
          },
        },
        icon('crate', 17),
        h('b', null, `${v.supply}/${v.supplyCap}`),
        h('span', { class: 'inc' }, `+${v.income}`),
      ),
      h(
        'div',
        {
          class: `pill whpill${v.warehouseHits <= 1 ? ' low' : ''}`,
          attrs: {
            role: 'img',
            'aria-label': txt.top.warehouse(v.warehouseHits, v.warehouseMaxHits),
            title: txt.top.warehouse(v.warehouseHits, v.warehouseMaxHits),
          },
        },
        icon('house', 17),
        h('span', { class: 'wpips' }, pips),
      ),
      h('span', { class: 'grow' }),
      h(
        'div',
        { class: 'pill group' },
        iconButton('map', txt.top.minimap, {
          key: 'minimap',
          pressed: mapOpen,
          shortcut: 'M',
          onClick: toggleMap,
        }),
        iconButton('menu', txt.top.menu, {
          key: 'menu',
          pressed: c.modal,
          onClick: () => {
            c.togglePanel('menu');
          },
        }),
      ),
    ];
  }

  // ---- event feed --------------------------------------------------------

  function renderFeed(): Child[] {
    const hidden = c.feedHidden;
    const unseen = c.feedUnseen;
    const toggleBtn = h(
      'button',
      {
        class: 'feedtgl',
        key: 'feed-toggle',
        attrs: {
          type: 'button',
          'aria-pressed': String(!hidden),
          'aria-label': hidden ? txt.feed.show : txt.feed.hide,
        },
        onClick: () => {
          c.toggleFeed();
        },
      },
      // A small 28 px pill inside a 36 px touch target.
      h(
        'span',
        { class: 'pill' },
        icon(hidden ? 'eye' : 'eyeOff', 16),
        h('span', null, hidden && unseen > 0 ? txt.feed.unseen(unseen) : txt.feed.events),
      ),
    );
    if (hidden) return [toggleBtn];
    const lines = c.log
      .filter((e) => e.important && e.tone !== 'turn' && (told === null || e.id <= told))
      .slice(-FEED_LINES)
      .reverse();
    return [
      toggleBtn,
      lines.length > 0
        ? h(
            'button',
            {
              class: 'feedlines',
              key: 'feed-open',
              attrs: { type: 'button', 'aria-label': txt.feed.open },
              onClick: () => {
                c.togglePanel('log');
              },
            },
            lines.map((e, i) =>
              h(
                'span',
                { class: `fl ${e.tone} age${i}`, attrs: { 'data-id': e.id } },
                h('i', { class: 'dot', attrs: { 'aria-hidden': 'true' } }),
                h('span', null, e.text),
              ),
            ),
          )
        : null,
    ];
  }

  // ---- minimap popover ---------------------------------------------------

  function renderMapPop(): Child[] {
    return [
      minimap,
      h(
        'div',
        { class: 'mpbtns' },
        button(txt.minimap.fit, {
          key: 'fit',
          icon: 'fit',
          shortcut: 'F',
          onClick: () => {
            shell.map.fit();
          },
        }),
        iconButton('zoomOut', txt.minimap.zoomOut, {
          key: 'zoom-out',
          shortcut: '-',
          onClick: () => {
            shell.map.zoom(1 / 1.4);
          },
        }),
        iconButton('zoomIn', txt.minimap.zoomIn, {
          key: 'zoom-in',
          shortcut: '+',
          onClick: () => {
            shell.map.zoom(1.4);
          },
        }),
        iconButton('close', txt.minimap.close, { key: 'minimap-close', onClick: toggleMap }),
      ),
    ];
  }

  // ---- sheet -------------------------------------------------------------

  function currentSheet(): SheetContent | null {
    // Reopened, New game shows the current game's size again and How to play the rules.
    if (c.panel !== 'newGame') menu.size = null;
    if (c.panel !== 'help') menu.tab = 'rules';
    if (c.mode.kind !== 'none' && c.mode.kind !== 'build') return null; // the mode bar
    // Cards stand alone: no sheet under them.
    if (c.panel === 'brief' || c.modal) return null;
    const panel = panelSheet(c);
    if (panel) return panel;
    const sel = selectionSheet(c);
    if (sel) return sel;
    return c.view.phase === 'planning' ? ordersSheet(c) : null;
  }

  // ---- dock --------------------------------------------------------------

  /**
   * While the map waits for a tap (Go to spot, mission points, a move), a
   * slim bar takes the dock's place and the sheet is hidden. The button that
   * started the mode is gone, so pressing it twice cannot switch it off.
   */
  function renderModeBar(): Child[] | null {
    const mode = c.mode;
    if (mode.kind === 'none' || mode.kind === 'build') return null;
    const leave = (): void => {
      c.cancelMode();
    };
    const text = (title: string, sub: string): Child =>
      h(
        'p',
        { class: 'mbtext', attrs: { role: 'status' } },
        h('b', null, title),
        h('small', null, sub),
      );
    if (mode.kind === 'move') {
      return [
        text(txt.mode.move(c.name(mode.unitId)), txt.mode.moveSub(c.view.phase === 'wave')),
        button(txt.common.cancel, {
          key: 'mode-cancel',
          icon: 'close',
          shortcut: 'Esc',
          onClick: leave,
        }),
      ];
    }
    if (mode.kind === 'scout') return scoutBar(mode.unitId, mode.hex, text, leave);
    const range = c.view.rules.units.recon.uavRange;
    if (mode.kind === 'aim') {
      return [
        text(txt.mode.spot, txt.mode.within(c.name(mode.unitId), range)),
        button(txt.common.cancel, {
          key: 'mode-cancel',
          icon: 'close',
          shortcut: 'Esc',
          onClick: leave,
        }),
      ];
    }
    const points = reconWing(c.view, mode.unitId)?.mission.length ?? 0;
    const max = c.view.rules.units.recon.missionPoints;
    return [
      text(
        points < max ? txt.mode.point(points + 1) : txt.mode.pointsFull(max),
        points === 0
          ? txt.mode.within(c.name(mode.unitId), range)
          : txt.mode.removePoint(c.name(mode.unitId)),
      ),
      button(txt.dock.undo, {
        key: 'plan-undo',
        tier: 'quiet',
        class: 'undo',
        icon: 'undo',
        shortcut: 'Z',
        disabledReason: c.canUndo ? null : txt.mode.undoNothing,
        onClick: () => {
          c.undo();
        },
      }),
      points > 0
        ? button(txt.mode.clear, {
            key: 'plan-clear',
            tier: 'quiet',
            class: 'undo',
            icon: 'cancel',
            onClick: () => c.dispatch({ type: 'clearMission', unitId: mode.unitId }),
          })
        : null,
      button(points > 0 ? txt.mode.done : txt.common.cancel, {
        key: 'plan-done',
        tier: points > 0 ? 'primary' : 'secondary',
        shortcut: 'Enter',
        onClick: leave,
      }),
    ];
  }

  /** The slim bar of FPV scouting: the odds of the chosen hex, and the button that launches. */
  function scoutBar(
    unitId: number,
    hex: number | null,
    text: (title: string, sub: string) => Child,
    leave: () => void,
  ): Child[] {
    if (hex === null) {
      const { range } = c.view.rules.units.fpv;
      return [
        text(txt.mode.search, txt.mode.searchSub(c.name(unitId), range)),
        button(txt.common.cancel, {
          key: 'mode-cancel',
          icon: 'close',
          shortcut: 'Esc',
          onClick: leave,
        }),
      ];
    }
    const odds = searchOdds(c.view, unitId, hex);
    return [
      h(
        'p',
        { class: 'mbtext', attrs: { role: 'status' } },
        h('b', null, txt.mode.searchFind(rangeText(odds.findRange))),
        h('small', { class: 'then' }, txt.mode.searchHit(rangeText(odds.hitRange))),
        h(
          'small',
          null,
          odds.marker === null ? txt.mode.searchArea : txt.hex.seenHere(enemyKindName(odds.marker)),
        ),
      ),
      iconButton('close', txt.common.cancel, {
        key: 'mode-cancel',
        shortcut: 'Esc',
        onClick: leave,
      }),
      button(txt.mode.searchGo, {
        key: 'scout-go',
        tier: 'strike',
        shortcut: 'Space',
        onClick: () => {
          c.confirmScout();
        },
      }),
    ];
  }

  /**
   * The buttons above the dock while nothing is selected: Units on the left
   * (buy game units during the wave, DESIGN.md 6.31), a wing that waits for
   * the player, and the round auto-strike button (6.22) on the right, above
   * END TURN.
   */
  function renderAbove(): Child[] {
    if (c.autoStriking) {
      return [
        h('span', { class: 'striking' }, txt.auto.stop),
        roundButton('auto-stop', txt.auto.stop, [icon('close', 26)], () => {
          c.stopAutoStrike();
        }),
      ];
    }
    if (c.view.phase !== 'wave' || c.followUp) return [];
    if (c.selection !== null || c.panel !== 'none' || c.mode.kind !== 'none') return [];
    return [renderUnits(), ...renderWaiting(), renderAuto()];
  }

  /** Opens the Orders rail during a wave. */
  function renderUnits(): Child {
    return h(
      'button',
      {
        class: 'btn secondary unitsbtn',
        key: 'units',
        attrs: {
          type: 'button',
          'aria-label': txt.dock.unitsInfo,
          title: txt.dock.unitsTip,
          'aria-keyshortcuts': 'U',
        },
        onClick: () => {
          c.togglePanel('units');
        },
      },
      icon('plus', 18),
      h('small', null, txt.dock.units),
    );
  }

  /** The auto-strike button: only while an FPV spot can strike an enemy unit. */
  function renderAuto(): Child {
    const targets = c.autoTargets;
    if (targets === 0) return null;
    const btn = roundButton(
      'auto-strike',
      txt.auto.start(targets),
      [
        icon('target', 26),
        h('small', null, txt.auto.short),
        h('span', { class: 'count' }, String(targets)),
      ],
      () => {
        c.startAutoStrike();
      },
    );
    btn.title = txt.auto.tip;
    btn.setAttribute('aria-keyshortcuts', 'A');
    return btn;
  }

  /**
   * `Wing 2: UAV waits`: opens a wing whose UAV does nothing until the player
   * acts. Only during a wave: planning is about orders, and no UAV flies then.
   */
  function renderWaiting(): Child[] {
    const waiting = waitingWings(c.view);
    const first = waiting[0];
    if (!first) return [];
    const text =
      waiting.length === 1
        ? first.mission.length > 0
          ? txt.dock.uavWaits(c.name(first.id))
          : txt.dock.uavNoMission(c.name(first.id))
        : txt.dock.uavsWait(waiting.length);
    return [
      button(text, {
        key: 'uav-waiting',
        icon: 'play',
        onClick: () => {
          c.select({ kind: 'unit', id: first.id });
          shell.map.reveal(first.hex);
        },
      }),
    ];
  }

  function renderDock(): Child[] {
    const v = c.view;
    const f = v.fleet;
    const cut = v.units.some((u) => !u.reachable);
    const fleet = fleetState(v);
    const waiting = fleet.kind === 'short' ? fleet.waiting : 0;
    const striking = c.chosenStrike() !== null;
    let label: string;
    let sub: string | undefined;
    let reason: string | null = null;
    if (v.phase === 'planning') {
      label = txt.dock.startWave(v.wave);
      const orders = v.units.filter((u) => u.destination !== null).length;
      sub = orders > 0 ? txt.dock.orders(orders) : txt.dock.noOrders;
      reason = c.reasonText({ type: 'startWave' });
    } else if (v.phase === 'wave') {
      label = txt.dock.endTurn;
      reason = c.reasonText({ type: 'endTurn' });
    } else {
      label = v.canContinue ? txt.over.goOnYes : txt.dock.newGame;
    }
    return [
      h(
        'button',
        {
          class: `btn secondary trucks ${fleet.kind}${c.panel === 'trucks' ? ' on' : ''}`,
          key: 'trucks',
          attrs: {
            type: 'button',
            'aria-pressed': String(c.panel === 'trucks'),
            'aria-label': txt.dock.trucksInfo(f.idle, f.trucks, waiting, cut),
            title: txt.dock.trucksTip,
            'aria-keyshortcuts': 'T',
          },
          onClick: () => {
            c.togglePanel('trucks');
          },
        },
        h('span', { class: 'trow1' }, icon('truck', 18), h('b', null, `${f.idle}/${f.trucks}`)),
        h(
          'small',
          null,
          fleet.kind === 'none'
            ? txt.dock.trucksNone
            : fleet.kind === 'ordered'
              ? txt.dock.trucksOrdered
              : waiting > 0
                ? txt.dock.trucksWaiting(waiting)
                : txt.dock.trucks,
        ),
        cut ? h('i', { class: 'alertdot', attrs: { 'aria-hidden': 'true' } }) : null,
      ),
      button(txt.dock.undo, {
        key: 'undo',
        tier: 'quiet',
        class: 'undo',
        icon: 'undo',
        shortcut: 'Z',
        disabledReason: c.canUndo ? null : txt.dock.undoNothing,
        onClick: () => {
          c.undo();
        },
      }),
      button([label, h('span', { class: 'play' }, icon('play', 14))], {
        key: 'main',
        tier: striking ? 'secondary' : 'primary',
        class: turned ? 'main fired' : 'main',
        sub,
        shortcut: 'Enter',
        disabledReason: reason,
        onClick: mainAction,
      }),
    ];
  }

  // ---- notices and popover ---------------------------------------------

  function renderToast(): Child[] {
    const n = c.notice;
    if (!n) return [];
    if (n.id !== noticeShown) {
      noticeShown = n.id;
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        c.clearNotice(n.id);
      }, NOTICE_MS);
    }
    return [
      h(
        'p',
        { class: `notice ${n.tone}`, attrs: { role: 'status' } },
        h(
          'span',
          { class: 'nglyph', attrs: { 'aria-hidden': 'true' } },
          n.tone === 'bad' ? '!' : 'i',
        ),
        n.text,
      ),
    ];
  }

  function renderPop(): Child[] {
    if (!info) return [];
    const d = info;
    return [
      h(
        'div',
        { class: 'popcard', attrs: { role: 'dialog', 'aria-label': d.title } },
        h(
          'div',
          { class: 'pophead' },
          h('b', null, d.title),
          iconButton('close', txt.common.close, {
            key: 'pop-close',
            onClick: () => {
              info = null;
              render();
            },
          }),
        ),
        h('p', null, rich(d.text)),
      ),
    ];
  }

  /** Yes or No before the turn or the planning ends (DESIGN.md 6.19). */
  function renderQuestion(q: Question): HTMLElement {
    const t =
      q.kind === 'endTurn'
        ? endTurnQuestion(q.spots.map((id) => c.name(id)))
        : startWaveQuestion(q.supply);
    return h(
      'div',
      {
        class: 'alertcard ask',
        key: 'question',
        attrs: {
          role: 'alertdialog',
          tabindex: '-1',
          'aria-labelledby': 'question-title',
          'data-testid': 'question',
        },
      },
      h(
        'h2',
        { attrs: { id: 'question-title' } },
        icon(q.kind === 'endTurn' ? 'target' : 'crate', 18),
        h('span', null, t.title),
      ),
      t.lines.map((l) => h('p', null, l)),
      h(
        'div',
        { class: 'alertfoot' },
        button(txt.question.yes, {
          key: 'question-yes',
          shortcut: 'Y',
          onClick: () => {
            c.answer(true);
          },
        }),
        button(txt.question.no, {
          key: 'question-no',
          tier: 'primary',
          shortcut: 'Enter',
          onClick: () => {
            c.answer(false);
          },
        }),
      ),
    );
  }

  /** The one question on Android whether to install the game (DESIGN.md 6.28). */
  function renderInstall(offer: InstallOffer): HTMLElement {
    return h(
      'div',
      {
        class: 'alertcard ask',
        key: 'install',
        attrs: {
          role: 'alertdialog',
          tabindex: '-1',
          'aria-labelledby': 'install-title',
          'data-testid': 'install',
        },
      },
      h(
        'h2',
        { attrs: { id: 'install-title' } },
        icon('install', 18),
        h('span', null, txt.install.title),
      ),
      txt.install.lines.map((l) => h('p', null, l)),
      h(
        'div',
        { class: 'alertfoot' },
        button(txt.install.later, {
          key: 'install-later',
          onClick: () => {
            offer.later();
          },
        }),
        button(txt.install.go, {
          key: 'install-go',
          tier: 'primary',
          icon: 'install',
          onClick: () => {
            offer.install();
          },
        }),
      ),
    );
  }

  /** Nothing is open, chosen or moving: a question may come up without getting in the way. */
  function quiet(): boolean {
    return (
      c.panel === 'none' &&
      c.mode.kind === 'none' &&
      c.selection === null &&
      c.question === null &&
      c.alert === null &&
      !c.autoStriking &&
      !c.followUp &&
      c.view.phase !== 'over' &&
      shell.map.playing() === 0
    );
  }

  function renderAlert(): Child[] {
    const a = c.alert;
    if (!a) return [];
    const more = c.alertsQueued;
    return [
      h(
        'div',
        {
          class: `alertcard ${a.tone}`,
          key: `alert-${a.id}`,
          attrs: {
            role: 'alertdialog',
            'aria-labelledby': 'alert-title',
            'data-testid': 'alert',
          },
        },
        h('h2', { attrs: { id: 'alert-title' } }, icon('warn', 18), h('span', null, a.title)),
        a.lines.map((l) => h('p', null, l)),
        h(
          'div',
          { class: 'alertfoot' },
          more > 0 ? h('small', null, txt.alert.more(more)) : h('span'),
          button(txt.alert.ok, {
            key: 'alert-ok',
            tier: 'primary',
            shortcut: 'Enter',
            onClick: () => {
              c.dismissAlert();
            },
          }),
        ),
      ),
    ];
  }

  // ---- render ------------------------------------------------------------

  function render(): void {
    const v = c.view;
    if (install?.due === true && quiet()) install.ask();
    const asking = install?.open === true ? install : null;
    if (justActed) holdResults(shell.map.playing());
    logEnd = c.log.at(-1)?.id ?? 0;
    labelShell();
    renderInto(top, renderTop());
    renderInto(feed, renderFeed());
    feed.classList.toggle('hidden', c.feedHidden);
    const wasHidden = mapPop.hidden;
    mapPop.hidden = !mapOpen;
    readout.hidden = !menu.readout;
    if (mapOpen) renderInto(mapPop, renderMapPop());
    if (mapOpen && wasHidden) shell.map.minimap();
    const content = currentSheet();
    if (content) {
      if (content.kind !== lastSheet && info !== null) info = null;
      lastSheet = content.kind;
      renderInto(sheet, content.head, h('div', { class: 'sh-body' }, content.body));
      sheet.dataset['sheet'] = content.kind;
      sheet.hidden = false;
    } else {
      lastSheet = '';
      info = null;
      renderInto(sheet);
      delete sheet.dataset['sheet'];
      sheet.hidden = true;
    }
    renderInto(pop, renderPop());
    pop.hidden = info === null;
    renderInto(toast, renderToast());
    renderInto(waiting, renderAbove());
    const bar = renderModeBar();
    renderInto(dock, bar ?? renderDock());
    dock.classList.toggle('modebar', bar !== null);
    // Notices and the end of the game wait until the turn has played on the
    // map; a tap or Enter shows them at once.
    if (justActed) {
      justActed = false;
      const ms = shell.map.playing();
      if (ms > 0 && (c.alert !== null || v.phase === 'over')) {
        playTimer = setTimeout(endPlayPause, ms);
      }
      if (clearedTimer !== null && ms > CLEARED_DELAY_MS) {
        clearTimeout(clearedTimer);
        clearedTimer = setTimeout(endClearedPause, ms);
      }
    }
    scheduleAuto();
    const playing = playTimer !== null || c.autoStriking;
    const showOver = v.phase === 'over' && c.panel === 'none' && !playing;
    const pausing = clearedTimer !== null && c.panel === 'brief';
    const modal = renderModal(c, menu, render);
    const card = modal ? [modal.card] : pausing ? [] : renderBriefCard(c);
    // The same card again (a setting was switched): keep its place.
    const kept = modal?.id === lastModal ? over.querySelector('[data-scroll]') : null;
    const scrolled = kept?.scrollTop ?? 0;
    renderInto(over, showOver ? renderOverlay(c) : card);
    // During the pause the layer is clear but still takes taps, so a quick tap
    // neither starts the next wave nor skips the card.
    over.classList.toggle('show', showOver || pausing || card.length > 0);
    over.classList.toggle('pausing', pausing);
    over.classList.toggle('brief', card.length > 0);
    // Under a card nothing takes focus, keys or taps.
    for (const el of [stage, top, feed, mapPop, col]) {
      el.toggleAttribute('inert', card.length > 0 || c.question !== null || asking !== null);
    }
    if (modal !== null) {
      const scroller = over.querySelector('[data-scroll]');
      if (scroller && scrolled > 0) scroller.scrollTop = scrolled;
      if (!over.contains(document.activeElement)) modal.card.focus({ preventScroll: true });
    }
    lastModal = modal?.id ?? null;
    const question =
      c.question !== null
        ? renderQuestion(c.question)
        : asking !== null
          ? renderInstall(asking)
          : null;
    renderInto(alertLayer, question ?? (playing ? [] : renderAlert()));
    alertLayer.hidden = question === null && c.alert === null && !playing;
    alertLayer.classList.toggle('pausing', playing && question === null);
    if (question && !question.contains(document.activeElement)) {
      question.focus({ preventScroll: true });
    }
    if (turned) {
      turned = false;
      const first = v.turn === 1;
      renderInto(
        turnTag,
        h(
          'p',
          null,
          h('b', null, first ? txt.turnTag.wave(v.wave) : txt.turnTag.turn(v.turn)),
          h('small', null, first ? txt.turnTag.turn(1) : txt.turnTag.wave(v.wave)),
        ),
      );
    }
    root.classList.toggle('aiming', c.mode.kind !== 'none');
    root.dataset['phase'] = v.phase;
  }

  // ---- auto-strike -----------------------------------------------------------

  /**
   * Paces auto-strike: the next step comes when the last strike has played
   * and its result could be read, and never at once, so that a tap can stop it.
   */
  function scheduleAuto(): void {
    if (!c.autoStriking) {
      if (autoTimer !== null) clearTimeout(autoTimer);
      autoTimer = null;
      return;
    }
    autoTimer ??= setTimeout(
      () => {
        autoTimer = null;
        const next = c.view.enemies.find((e) => e.id === c.autoNext);
        if (next) shell.map.reveal(next.hex);
        c.autoStep();
      },
      Math.max(shell.map.playing(), AUTO_STEP_MS),
    );
  }

  // ---- results after the playback --------------------------------------------

  /** Keeps the results of the last action out of the feed while it plays (`ms`). */
  function holdResults(ms: number): void {
    if (tellTimer !== null) clearTimeout(tellTimer);
    tellTimer = null;
    told = ms > 0 ? logEnd : null;
    // A little longer before a panel opens over the result on the map.
    if (ms > 0 || c.followUp) tellTimer = setTimeout(tellResults, ms + (c.followUp ? 350 : 0));
  }

  /** The action has played: the feed shows its results, and a search goes on with its target. */
  function tellResults(): void {
    if (tellTimer === null) return;
    clearTimeout(tellTimer);
    tellTimer = null;
    told = null;
    if (c.followUp) c.showFollowUp();
    else render();
  }

  // ---- pauses before popups -------------------------------------------------

  function stopPlayPause(): void {
    if (playTimer !== null) clearTimeout(playTimer);
    playTimer = null;
  }

  function endPlayPause(): void {
    stopPlayPause();
    render();
  }

  /** A tap or key while a popup waits: end the playback and show it. */
  function skipPlay(): void {
    shell.map.skip();
    endPlayPause();
  }

  function stopClearedPause(): void {
    if (clearedTimer !== null) clearTimeout(clearedTimer);
    clearedTimer = null;
  }

  function endClearedPause(): void {
    stopClearedPause();
    render();
  }

  // Runs before the change listener, so the first render already pauses.
  c.onEvents((events, before, after) => {
    stopClearedPause();
    stopPlayPause();
    justActed = true;
    turned = after.phase === 'wave' && (before.phase !== 'wave' || before.turn !== after.turn);
    if (c.panel === 'brief' && events.some((e) => e.type === 'waveCleared')) {
      clearedTimer = setTimeout(endClearedPause, CLEARED_DELAY_MS);
    }
  });

  // ---- layout ------------------------------------------------------------

  function insets(): Insets {
    const vw = root.clientWidth || window.innerWidth;
    const vh = root.clientHeight || window.innerHeight;
    const r = (el: HTMLElement): DOMRect | null => {
      if (el.hidden) return null;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 ? rect : null;
    };
    const topRect = r(top);
    const topInset = topRect ? topRect.bottom + 4 : 0;
    if (panelAtSide(vw, vh)) {
      const colRect = r(col);
      if (!colRect) return { top: topInset, right: 0, bottom: 0, left: 0 };
      const panels = [toast, pop, waiting, sheet, dock].map((el) => r(el)?.top ?? vh);
      const gap = { from: colRect.top, to: Math.min(...panels) - 6 };
      return { top: topInset, right: vw - colRect.left + 4, bottom: 0, left: 0, gap };
    }
    const sheetRect = r(sheet);
    const dockRect = r(dock);
    const upper = sheetRect ?? dockRect;
    return { top: topInset, right: 0, bottom: upper ? vh - upper.top + 4 : 0, left: 0 };
  }

  // ---- keyboard ------------------------------------------------------------

  function key(ev: KeyPress): boolean {
    // On a layout without Latin letters (Ukrainian) a letter key counts by its place.
    const latin = /^Key([A-Z])$/.exec(ev.code ?? '')?.[1]?.toLowerCase();
    const k = latin !== undefined && !/^[a-z]$/i.test(ev.key) ? latin : ev.key;
    // An open question takes Y (Yes), Enter and Escape (No, the default), and nothing else.
    if (c.question !== null) {
      const onAnswer = alertLayer.querySelector('button:focus') !== null;
      if (k === 'Tab' || (onAnswer && (k === 'Enter' || k === ' '))) return false;
      if (k.toLowerCase() === 'y') c.answer(true);
      else if (k === 'Enter' || k === 'Escape') c.answer(false);
      return true;
    }
    // The question to install takes only its own buttons, and Escape (Not now).
    if (install?.open === true) {
      if (k === 'Tab') return false;
      if (k === 'Escape') install.later();
      return k !== 'Enter' && k !== ' ';
    }
    if (c.autoStriking) {
      if (k === 'Enter' || k === ' ' || k === 'Escape') c.stopAutoStrike();
      return true;
    }
    if (playTimer !== null) {
      if (k === 'Enter' || k === ' ' || k === 'Escape') skipPlay();
      return true;
    }
    // An open notice popup takes Enter, Space and Escape (it closes) and
    // blocks the other shortcuts until it is closed.
    if (c.alert !== null) {
      if (k === 'Enter' || k === ' ' || k === 'Escape') c.dismissAlert();
      return true;
    }
    // The pause before the Area cleared card: the same keys show it at once.
    if (clearedTimer !== null && c.panel === 'brief') {
      if (k === 'Enter' || k === ' ' || k === 'Escape') endClearedPause();
      return true;
    }
    const onButton =
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest('button') !== null;
    if (k === 'Escape') {
      if (info !== null) {
        info = null;
        render();
      } else if (mapOpen && !c.modal && c.panel !== 'brief') {
        toggleMap();
      } else {
        c.escape();
      }
      return true;
    }
    // Under a card the map and the turn stay as they are. On the brief card
    // Enter means "Plan wave N"; New game starts only with its own button.
    if (c.modal) return false;
    if (c.panel === 'brief') {
      if (k !== 'Enter' || onButton) return false;
      c.closePanel();
      return true;
    }
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (k === 'z' || k === 'Z')) {
      c.undo();
      return true;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
    if (c.mode.kind === 'scout' && (k === 'Enter' || k === ' ')) {
      if (onButton) return false;
      c.confirmScout();
      return true;
    }
    if (k === 'Enter') {
      if (onButton) return false;
      if (c.mode.kind !== 'none' && c.mode.kind !== 'build') c.cancelMode();
      else mainAction();
      return true;
    }
    if (k === ' ') {
      if (onButton || c.chosenStrike() === null) return false;
      c.confirmStrike();
      return true;
    }
    switch (k.toLowerCase()) {
      case 'z':
        c.undo();
        return true;
      case 'a':
        c.startAutoStrike();
        return true;
      case 't':
        c.togglePanel('trucks');
        return true;
      case 'u':
        if (c.view.phase === 'wave') c.togglePanel('units');
        return true;
      case 'l':
        c.togglePanel('log');
        return true;
      case 'm':
        toggleMap();
        return true;
      case 'f':
        shell.map.fit();
        return true;
      case '+':
      case '=':
        shell.map.zoom(1.4);
        return true;
      case '-':
        shell.map.zoom(1 / 1.4);
        return true;
      default:
        break;
    }
    if (/^[1-9]$/.test(k)) {
      const sel = c.selection;
      if (sel?.kind !== 'unit') return false;
      const t = c.strikeTargets(sel.id)[Number(k) - 1];
      if (!t) return false;
      c.chooseStrike(
        sel.id,
        t.kind === 'enemy' ? { kind: 'enemy', id: t.id } : { kind: 'mine', hex: t.hex },
      );
      return true;
    }
    return false;
  }

  c.onChange(render);
  render();
  return shell;
}
