/**
 * The game-over overlay: result, statistics and New game.
 *
 * @module
 */
import type { GameController } from '../controller.ts';
import { outcomeSummary, outcomeTitle, statLines } from '../text.ts';
import { h, type Child } from './dom.ts';
import { button } from './widgets.ts';

/** Renders the overlay content (empty while the game runs). */
export function renderOverlay(c: GameController): Child[] {
  const v = c.view;
  if (v.phase !== 'over') return [];
  return [
    h(
      'div',
      {
        class: `overbox ${v.outcome ?? ''}`,
        attrs: { role: 'dialog', 'aria-labelledby': 'over-title' },
      },
      h('h2', { attrs: { id: 'over-title' } }, outcomeTitle(v.outcome)),
      h('p', null, outcomeSummary(v)),
      h(
        'dl',
        { class: 'stats' },
        statLines(v.stats).map(([k, val]) => [h('dt', null, k), h('dd', null, val)]),
      ),
      h(
        'div',
        { class: 'btnrow' },
        button('Field log', {
          key: 'over-log',
          icon: 'list',
          onClick: () => {
            c.togglePanel('log');
          },
        }),
        button('New game', {
          key: 'new-game-overlay',
          tier: 'primary',
          icon: 'plus',
          onClick: () => {
            c.newGame();
          },
        }),
      ),
    ),
  ];
}
