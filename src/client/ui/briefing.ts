/**
 * The briefing (DESIGN.md 6.16): the player's game units and the main enemy
 * units with their pictures, and the strategy.
 *
 * - A new game opens with it; `Deploy forces` opens planning. Once the player
 *   has closed the full one, later games open on a short one with only the
 *   first wave's intel.
 * - The menu's Briefing shows the full one again at any time.
 *
 * @module
 */
import type { GameController } from '../controller.ts';
import { txt } from '../i18n/index.ts';
import type { PieceName } from '../render/pieces.ts';
import {
  briefing,
  capitalize,
  sectorName,
  shortIntel,
  sizeText,
  type BriefingEntry,
} from '../text.ts';
import { h, type Child } from './dom.ts';
import { icon } from './icons.ts';
import { piecePicture } from './piece-picture.ts';
import { button } from './widgets.ts';

/** The picture of each kind in the briefing. */
const BRIEFING_PIECES = {
  outpost: 'outpost',
  recon: 'uav',
  fpv: 'fpvFlying',
  truck: 'truck',
  infantry: 'infantry',
  raider: 'raider',
  armor: 'armor',
} as const satisfies Record<BriefingEntry['kind'], PieceName>;

function group(
  side: 'own' | 'enemy',
  title: string,
  entries: readonly BriefingEntry[],
): HTMLElement {
  return h(
    'section',
    { class: `in-group ${side}` },
    h('h3', null, title),
    h(
      'ul',
      null,
      entries.map((e) =>
        h(
          'li',
          null,
          piecePicture(BRIEFING_PIECES[e.kind], side),
          h('p', null, h('b', null, e.name), ` — ${e.text}`),
        ),
      ),
    ),
  );
}

/** The framed card with its ribbon and title; the foot always stays in view. */
function introCard(c: GameController, testId: string, body: Child, foot: Child): HTMLElement {
  const t = briefing(c.view.rules);
  return h(
    'div',
    {
      class: 'introcard',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'brief-title',
        'data-testid': testId,
        tabindex: -1,
      },
    },
    h('div', { class: 'in-ribbon' }, icon('star', 12), t.ribbon, icon('star', 12)),
    h(
      'header',
      { class: 'in-head' },
      h('h2', { attrs: { id: 'brief-title' } }, t.title),
      h('small', null, t.subtitle),
    ),
    h('div', { class: 'in-body', attrs: { 'data-scroll': true } }, body),
    h('footer', { class: 'in-foot' }, foot),
  );
}

function fullBody(c: GameController): Child {
  const t = briefing(c.view.rules);
  return [
    group('own', t.ownTitle, t.own),
    group('enemy', t.enemyTitle, t.enemies),
    h(
      'p',
      { class: 'in-plan' },
      icon('target', 18),
      h('span', null, h('b', null, `${t.strategyTitle}:`), ` ${t.strategy}`),
    ),
  ];
}

/** The first wave's intel alone, for players who know the rest. */
function shortBody(c: GameController): Child {
  const v = c.view;
  const it = v.intel;
  return h(
    'div',
    { class: 'in-forecast' },
    h('div', { class: 'bc-label' }, txt.wave.of(v.wave, v.totalWaves)),
    h(
      'p',
      { class: 'bc-count' },
      h('b', null, txt.wave.aboutEnemies(it.estimatedCount)),
      it.sectors.length > 0 ? h('span', { class: 'mute' }, ` ${txt.wave.likelyFrom}`) : null,
    ),
    h(
      'ul',
      { class: 'bc-sides', attrs: { 'aria-label': txt.wave.sides } },
      it.sectors.map((s) => h('li', null, capitalize(sectorName(s)))),
    ),
  );
}

/** The card a new game opens with: the full briefing, or the short one from the second time on. */
export function newGameBriefing(c: GameController): HTMLElement {
  const v = c.view;
  const short = c.briefed;
  return introCard(c, 'brief-card', short ? shortBody(c) : fullBody(c), [
    short
      ? null
      : h('p', { class: 'in-intel' }, h('b', null, txt.wave.intro(v.wave)), ` ${shortIntel(v)}`),
    button(briefing(v.rules).start, {
      key: 'plan-wave',
      tier: 'primary',
      class: 'big',
      icon: 'play',
      onClick: () => {
        c.closePanel();
      },
    }),
    h(
      'div',
      { class: 'btnrow' },
      button(txt.briefingCard.settings, {
        key: 'brief-new-game',
        tier: 'quiet',
        icon: 'map',
        sub: `${txt.names.mode[v.mode]} · ${sizeText(v)}`,
        onClick: () => {
          c.togglePanel('newGame');
        },
      }),
      short
        ? button(txt.briefingCard.full, {
            key: 'brief-full',
            tier: 'quiet',
            icon: 'list',
            sub: txt.briefingCard.fullSub,
            onClick: () => {
              c.togglePanel('intro');
            },
          })
        : button(txt.briefingCard.help, {
            key: 'brief-help',
            tier: 'quiet',
            icon: 'info',
            sub: txt.briefingCard.helpSub,
            onClick: () => {
              c.togglePanel('help');
            },
          }),
    ),
  ]);
}

/** The full briefing, opened again from the menu or the short one. */
export function reopenedBriefing(c: GameController): HTMLElement {
  return introCard(
    c,
    'intro-card',
    fullBody(c),
    button(c.canGoBack ? txt.common.back : txt.common.close, {
      key: 'intro-close',
      tier: 'primary',
      class: 'big',
      icon: c.canGoBack ? 'chevLeft' : 'close',
      onClick: () => {
        c.backPanel();
      },
    }),
  );
}
