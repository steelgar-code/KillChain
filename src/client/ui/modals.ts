/**
 * The modal cards opened from the menu button (docs/UI.md section 3): the
 * map under them is dimmed and nothing there can be used until they are
 * closed.
 *
 * - Menu: New game, How to play, Glossary, Briefing and, where the browser can,
 *   Install as large buttons, then the settings.
 * - New game: the difficulty (DESIGN.md 6.29) and the map size (6.14).
 * - How to play: the rules, and the glossary of game units, enemy units and
 *   terrain (DESIGN.md 6.17) in tabs.
 * - The briefing, reopened (`briefing.ts`).
 *
 * @module
 */
import {
  GAME_MODES,
  MAP_LIMITS,
  MAP_SIZES,
  modeRules,
  type CustomMapSize,
  type GameMode,
  type MapSizeId,
} from '../../core/index.ts';
import type { GameController, Panel } from '../controller.ts';
import { ANIMATION_SPEEDS } from '../effects.ts';
import { glossary, type GlossaryEntry, type OwnId } from '../glossary.ts';
import { LANGUAGES, txt, type LanguageId } from '../i18n/index.ts';
import type { PieceName } from '../render/pieces.ts';
import { howToPlay, sizeText, type HelpItem } from '../text.ts';
import { reopenedBriefing } from './briefing.ts';
import { h, type Child } from './dom.ts';
import type { IconName } from './icons.ts';
import { icon } from './icons.ts';
import { enemyPicture, piecePicture } from './piece-picture.ts';
import { terrainPicture } from './terrain-picture.ts';
import { button, choice, iconButton, note, rich, sectionLabel, toggle } from './widgets.ts';

/** The tabs of How to play. */
export type HelpTab = 'rules' | 'units' | 'enemies' | 'terrain';

const HELP_TABS: readonly HelpTab[] = ['rules', 'units', 'enemies', 'terrain'];

const LANGUAGE_IDS = Object.keys(LANGUAGES) as LanguageId[];

/** UI-only state of the modal cards. */
export interface MenuState {
  /** Switches the language and draws everything again. */
  readonly language: (id: LanguageId) => void;
  /** The size picked in New game, `null` before a pick. */
  size: MapSizeId | 'custom' | null;
  /** The difficulty picked in New game, `null` before a pick. */
  mode: GameMode | null;
  /** The custom size of the two sliders. */
  custom: { width: number; height: number };
  /** The Speed readout is shown. */
  readout: boolean;
  /** The open tab of How to play. */
  tab: HelpTab;
  /** Installs the game as an app; `null` if the browser cannot, or has it installed. */
  readonly install: (() => void) | null;
}

/** An open modal card. */
export interface ModalContent {
  /** Changes when the card shows something else, so it opens scrolled to its top. */
  readonly id: string;
  readonly card: HTMLElement;
}

/** The open modal card, or `null` for none. */
export function renderModal(
  c: GameController,
  menu: MenuState,
  onChange: () => void,
): ModalContent | null {
  switch (c.panel) {
    case 'menu':
      return { id: 'menu', card: menuCard(c, menu, onChange) };
    case 'newGame':
      return { id: 'newGame', card: newGameCard(c, menu, onChange) };
    case 'help':
      return { id: `help-${menu.tab}`, card: helpCard(c, menu, onChange) };
    case 'intro':
      return { id: 'intro', card: reopenedBriefing(c) };
    default:
      return null;
  }
}

interface CardOptions {
  readonly kind: Panel;
  readonly title: string;
  readonly frag?: Child;
  /** Between the head and the body; does not scroll. */
  readonly tabs?: Child;
  readonly body: Child;
  /** Below the body; does not scroll. */
  readonly foot?: Child;
}

function card(c: GameController, o: CardOptions): HTMLElement {
  return h(
    'div',
    {
      class: 'modalcard',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'modal-title',
        'data-modal': o.kind,
        tabindex: -1,
      },
    },
    h(
      'header',
      { class: 'm-head' },
      c.canGoBack
        ? iconButton('chevLeft', txt.common.back, {
            key: 'modal-back',
            shortcut: 'Escape',
            onClick: () => {
              c.backPanel();
            },
          })
        : null,
      h(
        'div',
        { class: 'm-title' },
        h('h2', { attrs: { id: 'modal-title' } }, o.title),
        o.frag !== undefined ? h('small', null, o.frag) : null,
      ),
      iconButton('close', txt.common.close, {
        key: 'modal-close',
        onClick: () => {
          c.closePanel();
        },
      }),
    ),
    o.tabs ?? null,
    h('div', { class: 'm-body', attrs: { 'data-scroll': true } }, o.body),
    o.foot !== undefined ? h('footer', { class: 'm-foot' }, o.foot) : null,
  );
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

/** The device asks for reduced motion, so nothing is animated whatever the setting. */
function deviceReducesMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function menuCard(c: GameController, menu: MenuState, onChange: () => void): HTMLElement {
  const open = (
    key: string,
    label: string,
    sub: string,
    glyph: IconName,
    onClick: () => void,
  ): HTMLButtonElement =>
    button(label, {
      key,
      class: 'menubtn',
      tier: key === 'new-game' ? 'primary' : 'secondary',
      icon: glyph,
      sub,
      onClick,
    });
  const help = (tab: HelpTab) => () => {
    menu.tab = tab;
    c.togglePanel('help');
  };
  return card(c, {
    kind: 'menu',
    title: txt.menu.title,
    frag: [
      `${txt.menu.seed} `,
      h('code', { attrs: { 'data-testid': 'seed' } }, c.seed),
      ` · ${txt.menu.map(sizeText(c.view))} · ${txt.names.mode[c.view.mode]}`,
    ],
    body: [
      h(
        'section',
        { class: 'm-part' },
        h(
          'div',
          { class: 'menugrid' },
          open('new-game', txt.menu.newGame, txt.menu.newGameSub, 'plus', () => {
            c.togglePanel('newGame');
          }),
          open('help', txt.menu.help, txt.menu.helpSub, 'info', help('rules')),
          open('glossary', txt.menu.glossary, txt.menu.glossarySub, 'list', help('units')),
          open('briefing', txt.menu.briefing, txt.menu.briefingSub, 'star', () => {
            c.togglePanel('intro');
          }),
          menu.install === null
            ? null
            : open('install', txt.install.title, txt.install.sub, 'install', menu.install),
        ),
        sectionLabel(txt.menu.onMap),
        h(
          'div',
          { class: 'orows' },
          toggle(txt.menu.memory, c.showMemory, {
            key: 'memory',
            sub: txt.menu.memorySub,
            onClick: () => {
              c.toggleMemory();
            },
          }),
          c.kindsInPlay.has('sapper')
            ? toggle(txt.menu.sapperRisk, c.showSapperRisk, {
                key: 'sapper-risk',
                sub: txt.menu.sapperRiskSub,
                onClick: () => {
                  c.toggleSapperRisk();
                },
              })
            : null,
          toggle(txt.menu.feed, !c.feedHidden, {
            key: 'feed',
            sub: txt.menu.feedSub,
            onClick: () => {
              c.toggleFeed();
            },
          }),
        ),
      ),
      h(
        'section',
        { class: 'm-part' },
        sectionLabel(txt.menu.settings),
        h(
          'div',
          { class: 'orows' },
          choice(
            txt.menu.language,
            LANGUAGE_IDS.map((id) => ({
              key: `lang-${id}`,
              label: LANGUAGES[id].ownName,
              on: LANGUAGES[id] === txt,
            })),
            (key) => {
              const id = LANGUAGE_IDS.find((x) => key === `lang-${x}`);
              if (id) menu.language(id);
            },
          ),
          toggle(txt.menu.alerts, c.pauseOnAlerts, {
            key: 'pause-alerts',
            sub: txt.menu.alertsSub,
            onClick: () => {
              c.togglePauseOnAlerts();
            },
          }),
          choice(
            txt.menu.animations,
            ANIMATION_SPEEDS.map((speed) => ({
              key: `anim-${speed}`,
              label: txt.menu.speed[speed],
              on: c.animation === speed,
            })),
            (key) => {
              const speed = ANIMATION_SPEEDS.find((x) => key === `anim-${x}`);
              if (speed) c.setAnimation(speed);
            },
          ),
          deviceReducesMotion() && c.animation !== 'off'
            ? h('small', { class: 'setnote' }, txt.menu.reducedMotion)
            : null,
          toggle(txt.menu.readout, menu.readout, {
            key: 'readout',
            sub: txt.menu.readoutSub,
            onClick: () => {
              menu.readout = !menu.readout;
              onChange();
            },
          }),
        ),
        note(txt.menu.saved),
      ),
    ],
  });
}

// ---------------------------------------------------------------------------
// New game
// ---------------------------------------------------------------------------

/** The size a slider or preset stands for, in hexes. */
function pickedSize(size: MapSizeId | 'custom', custom: CustomMapSize): CustomMapSize {
  return size === 'custom' ? custom : MAP_SIZES[size];
}

/** One slider of a custom map size; it updates its own label while dragged. */
function sizeSlider(
  label: string,
  side: 'width' | 'height',
  menu: MenuState,
  onInput: () => void,
): HTMLElement {
  const { min, max } = MAP_LIMITS[side];
  const value = h('b', { class: 'val' }, menu.custom[side]);
  const input = h('input', {
    class: 'slider',
    key: `map-${side}`,
    attrs: { type: 'range', min, max, step: 1, value: menu.custom[side], 'aria-label': label },
  });
  input.addEventListener('input', () => {
    menu.custom = { ...menu.custom, [side]: Number(input.value) };
    value.textContent = input.value;
    onInput();
  });
  return h('label', { class: 'sizerow' }, h('span', { class: 'lbl' }, label), input, value);
}

/** Nothing is lost by starting over: the game has ended, or nothing has been done in it yet. */
function nothingToLose(c: GameController): boolean {
  const v = c.view;
  return (
    (v.phase === 'over' && !v.canContinue) ||
    (v.phase === 'planning' && v.wave === 1 && v.units.length === 0)
  );
}

/**
 * New game (DESIGN.md 6.14, 6.29): pick the difficulty and the map size (a
 * preset, or a custom one with two sliders), then start. Those of the current
 * game are preselected.
 */
function newGameCard(c: GameController, menu: MenuState, onChange: () => void): HTMLElement {
  const now = c.mapSize;
  const size = menu.size ?? (typeof now === 'string' ? now : 'custom');
  if (menu.size === null && typeof now !== 'string') menu.custom = { ...now };
  const mode = menu.mode ?? c.view.mode;
  const rules = modeRules(mode);
  const free = nothingToLose(c);
  const start = (): string =>
    txt.newGame.start(txt.names.mode[mode], sizeText(pickedSize(size, menu.custom)));
  const pick = (id: MapSizeId | 'custom', label: string, sub: string): HTMLButtonElement =>
    button(label, {
      key: `size-${id}`,
      class: 'sizebtn',
      pressed: size === id,
      sub,
      onClick: () => {
        menu.size = id;
        onChange();
      },
    });
  const startButton = button(start(), {
    key: 'start-new-game',
    tier: free ? 'primary' : 'strike',
    class: 'big',
    icon: 'play',
    sub: free ? undefined : txt.newGame.endsCurrent,
    onClick: () => {
      menu.size = null;
      menu.mode = null;
      c.newGame(undefined, size === 'custom' ? { ...menu.custom } : size, mode);
    },
  });
  const startLabel = startButton.querySelector('.lbl');
  const relabel = (): void => {
    if (startLabel) startLabel.textContent = start();
  };
  const presets = Object.entries(MAP_SIZES) as [MapSizeId, CustomMapSize][];
  return card(c, {
    kind: 'newGame',
    title: txt.newGame.title,
    frag: txt.newGame.frag,
    body: [
      h(
        'section',
        { class: 'm-part' },
        sectionLabel(txt.newGame.mode),
        h(
          'div',
          { class: 'modegrid', attrs: { role: 'group', 'aria-label': txt.newGame.mode } },
          GAME_MODES.map((id) =>
            button(txt.names.mode[id], {
              key: `mode-${id}`,
              class: 'modebtn',
              pressed: mode === id,
              onClick: () => {
                menu.mode = id;
                onChange();
              },
            }),
          ),
        ),
        h(
          'div',
          { class: 'modeinfo', attrs: { 'data-testid': 'mode-info' } },
          h(
            'b',
            null,
            txt.newGame.modeFacts(rules.economy, rules.growth === null ? rules.waves.length : null),
          ),
          h('p', null, txt.newGame.modeText[mode]),
        ),
      ),
      h(
        'section',
        { class: 'm-part' },
        sectionLabel(txt.newGame.size),
        h(
          'div',
          { class: 'sizegrid', attrs: { role: 'group', 'aria-label': txt.newGame.size } },
          presets.map(([id, m]) => pick(id, txt.names.mapSize[id], sizeText(m))),
          pick('custom', txt.newGame.custom, txt.newGame.customSub),
        ),
        size === 'custom'
          ? h(
              'div',
              { class: 'sizesliders' },
              sizeSlider(txt.newGame.columns, 'width', menu, relabel),
              sizeSlider(txt.newGame.rows, 'height', menu, relabel),
            )
          : null,
        note(txt.newGame.note),
      ),
    ],
    foot: startButton,
  });
}

// ---------------------------------------------------------------------------
// How to play and the glossary
// ---------------------------------------------------------------------------

/** The picture of each of the player's entries. */
const OWN_PIECES = {
  fpv: 'fpv',
  recon: 'recon',
  outpost: 'outpost',
  truck: 'truck',
  warehouse: 'warehouse',
} as const satisfies Record<OwnId, PieceName>;

function entries<Id extends string>(
  list: readonly GlossaryEntry<Id>[],
  picture: (id: Id) => Element,
): HTMLElement {
  return h(
    'ul',
    { class: 'glossary' },
    list.map((e) =>
      h(
        'li',
        { attrs: { 'data-entry': e.id } },
        picture(e.id),
        h(
          'div',
          { class: 'g-main' },
          h('h3', null, e.name, e.letter !== undefined ? h('i', null, e.letter) : null),
          h('p', null, rich(e.text)),
        ),
        h(
          'ul',
          { class: 'facts' },
          e.facts.map((f) =>
            h(
              'li',
              null,
              f.icon ? icon(f.icon, 14) : null,
              f.label !== '' ? `${f.label} ` : null,
              h('b', null, f.value),
            ),
          ),
        ),
      ),
    ),
  );
}

/** Rules one below the other, each with its term in front. */
function helpList(items: readonly HelpItem[]): HTMLElement {
  return h(
    'ul',
    { class: 'help' },
    items.map((item) => h('li', null, h('strong', null, `${item.term}:`), ' ', rich(item.text))),
  );
}

function helpBody(c: GameController, tab: HelpTab): Child {
  const v = c.view;
  if (tab === 'rules') {
    return howToPlay(v.rules, v.totalWaves, c.kindsInPlay).map((part) => [
      part.title !== null ? sectionLabel(part.title) : null,
      helpList(part.items),
    ]);
  }
  const g = glossary(v.rules, c.kindsInPlay);
  switch (tab) {
    case 'units':
      return [
        entries(g.own, (id) => piecePicture(OWN_PIECES[id], 'own', 54)),
        helpList(g.ownNotes),
      ];
    case 'enemies':
      return entries(g.enemies, (id) => enemyPicture(id, 54));
    case 'terrain':
      return [entries(g.terrain, terrainPicture), helpList(g.terrainNotes)];
  }
}

function helpCard(c: GameController, menu: MenuState, onChange: () => void): HTMLElement {
  return card(c, {
    kind: 'help',
    title: txt.help.title,
    tabs: h(
      'div',
      { class: 'tabs', attrs: { role: 'tablist', 'aria-label': txt.help.title } },
      HELP_TABS.map((id) =>
        h(
          'button',
          {
            class: menu.tab === id ? 'on' : '',
            key: `tab-${id}`,
            attrs: { type: 'button', role: 'tab', 'aria-selected': String(menu.tab === id) },
            onClick: () => {
              menu.tab = id;
              onChange();
            },
          },
          txt.help.tabs[id],
        ),
      ),
    ),
    body: helpBody(c, menu.tab),
  });
}
