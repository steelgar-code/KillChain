/**
 * The modal cards opened from the menu button (docs/UI.md section 3): the
 * map under them is dimmed and nothing there can be used until they are
 * closed.
 *
 * - Menu: New game, How to play, Glossary and Briefing as large buttons, then
 *   the settings.
 * - New game: the map size (DESIGN.md 6.14).
 * - How to play: the rules, and the glossary of game units, enemy units and
 *   terrain (DESIGN.md 6.17) in tabs.
 * - The briefing, reopened (`briefing.ts`).
 *
 * @module
 */
import { MAP_LIMITS, MAP_SIZES, type CustomMapSize, type MapSizeId } from '../../core/index.ts';
import type { GameController, Panel } from '../controller.ts';
import { ANIMATION_SPEEDS } from '../effects.ts';
import { glossary, type GlossaryEntry, type OwnId } from '../glossary.ts';
import type { PieceName } from '../render/pieces.ts';
import { MAP_SIZE_NAME, howToPlay, sizeText, type HelpItem } from '../text.ts';
import { reopenedBriefing } from './briefing.ts';
import { h, type Child } from './dom.ts';
import type { IconName } from './icons.ts';
import { enemyPicture, piecePicture } from './piece-picture.ts';
import { terrainPicture } from './terrain-picture.ts';
import { button, choice, iconButton, note, rich, sectionLabel, toggle } from './widgets.ts';

/** The tabs of How to play. */
export type HelpTab = 'rules' | 'units' | 'enemies' | 'terrain';

const HELP_TABS: readonly (readonly [HelpTab, string])[] = [
  ['rules', 'Rules'],
  ['units', 'Your units'],
  ['enemies', 'Enemies'],
  ['terrain', 'Terrain'],
];

/** UI-only state of the modal cards. */
export interface MenuState {
  /** The size picked in New game, `null` before a pick. */
  size: MapSizeId | 'custom' | null;
  /** The custom size of the two sliders. */
  custom: { width: number; height: number };
  /** The Speed readout is shown. */
  readout: boolean;
  /** The open tab of How to play. */
  tab: HelpTab;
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
        ? iconButton('chevLeft', 'Back', {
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
      iconButton('close', 'Close', {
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
    title: 'Menu',
    frag: [
      'Seed ',
      h('code', { attrs: { 'data-testid': 'seed' } }, c.seed),
      ` · map ${sizeText(c.view)}`,
    ],
    body: [
      h(
        'div',
        { class: 'menugrid' },
        open('new-game', 'New game', 'pick a map size', 'plus', () => {
          c.togglePanel('newGame');
        }),
        open('help', 'How to play', 'rules and keys', 'info', help('rules')),
        open('glossary', 'Glossary', 'units and terrain', 'list', help('units')),
        open('briefing', 'Briefing', 'forces and strategy', 'star', () => {
          c.togglePanel('intro');
        }),
      ),
      sectionLabel('On the map'),
      h(
        'div',
        { class: 'orows' },
        toggle('Enemy memory', c.showMemory, {
          key: 'memory',
          sub: 'where enemy units lost units before',
          onClick: () => {
            c.toggleMemory();
          },
        }),
        c.kindsInPlay.has('sapper')
          ? toggle('Sapper risk', c.showSapperRisk, {
              key: 'sapper-risk',
              sub: 'hexes your trucks used recently',
              onClick: () => {
                c.toggleSapperRisk();
              },
            })
          : null,
        toggle('Event feed', !c.feedHidden, {
          key: 'feed',
          sub: 'latest events at the top left',
          onClick: () => {
            c.toggleFeed();
          },
        }),
      ),
      sectionLabel('Settings'),
      h(
        'div',
        { class: 'orows' },
        toggle('Pause on alerts', c.pauseOnAlerts, {
          key: 'pause-alerts',
          sub: 'a notice for losses and for a new UAV waiting for supply',
          onClick: () => {
            c.togglePauseOnAlerts();
          },
        }),
        choice(
          'Animations',
          ANIMATION_SPEEDS.map((speed) => ({
            key: `anim-${speed}`,
            label: { normal: 'Normal', fast: 'Fast', off: 'Off' }[speed],
            on: c.animation === speed,
          })),
          (key) => {
            const speed = ANIMATION_SPEEDS.find((x) => key === `anim-${x}`);
            if (speed) c.setAnimation(speed);
          },
        ),
        deviceReducesMotion() && c.animation !== 'off'
          ? h('small', { class: 'setnote' }, 'Off for now: your device is set to reduce motion.')
          : null,
        toggle('Speed readout', menu.readout, {
          key: 'readout',
          sub: 'how smoothly the map runs on this device',
          onClick: () => {
            menu.readout = !menu.readout;
            onChange();
          },
        }),
      ),
      note('Progress is saved in this browser.'),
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
  return v.phase === 'over' || (v.phase === 'planning' && v.wave === 1 && v.units.length === 0);
}

/**
 * New game (DESIGN.md 6.14): pick the map size (a preset, or a custom one
 * with two sliders), then start. The size of the current game is preselected.
 */
function newGameCard(c: GameController, menu: MenuState, onChange: () => void): HTMLElement {
  const now = c.mapSize;
  const size = menu.size ?? (typeof now === 'string' ? now : 'custom');
  if (menu.size === null && typeof now !== 'string') menu.custom = { ...now };
  const free = nothingToLose(c);
  const start = (): string => `START · ${sizeText(pickedSize(size, menu.custom))}`;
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
    sub: free ? undefined : 'ends the current game',
    onClick: () => {
      menu.size = null;
      c.newGame(undefined, size === 'custom' ? { ...menu.custom } : size);
    },
  });
  const startLabel = startButton.querySelector('.lbl');
  const relabel = (): void => {
    if (startLabel) startLabel.textContent = start();
  };
  const presets = Object.entries(MAP_SIZES) as [MapSizeId, CustomMapSize][];
  return card(c, {
    kind: 'newGame',
    title: 'New game',
    frag: 'Map size in hexes, columns × rows',
    body: [
      h(
        'div',
        { class: 'sizegrid', attrs: { role: 'group', 'aria-label': 'Map size' } },
        presets.map(([id, m]) => pick(id, MAP_SIZE_NAME[id], sizeText(m))),
        pick('custom', 'Custom', 'your own size'),
      ),
      size === 'custom'
        ? h(
            'div',
            { class: 'sizesliders' },
            sizeSlider('Columns', 'width', menu, relabel),
            sizeSlider('Rows', 'height', menu, relabel),
          )
        : null,
      note(
        'The game is tuned for Standard. On larger maps waves last longer and trucks drive further; the enemy waves stay the same.',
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
            h('li', null, f.label !== '' ? `${f.label} ` : null, h('b', null, f.value)),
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
      return entries(g.own, (id) => piecePicture(OWN_PIECES[id], 'own', 54));
    case 'enemies':
      return entries(g.enemies, (id) => enemyPicture(id, v.rules, 54));
    case 'terrain':
      return [entries(g.terrain, terrainPicture), helpList(g.terrainNotes)];
  }
}

function helpCard(c: GameController, menu: MenuState, onChange: () => void): HTMLElement {
  return card(c, {
    kind: 'help',
    title: 'How to play',
    tabs: h(
      'div',
      { class: 'tabs', attrs: { role: 'tablist', 'aria-label': 'How to play' } },
      HELP_TABS.map(([id, label]) =>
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
          label,
        ),
      ),
    ),
    body: helpBody(c, menu.tab),
  });
}
