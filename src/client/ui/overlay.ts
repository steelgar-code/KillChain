/**
 * The game-over overlay on the map: result, statistics and New game.
 *
 * @module
 */
import type { GameController } from '../controller.ts';
import { outcomeSummary, outcomeTitle, statLines } from '../text.ts';
import { h, type Child } from './dom.ts';
import { button, kv } from './widgets.ts';

/** Renders the overlay content (empty while the game runs). */
export function renderOverlay(c: GameController): Child[] {
  const v = c.view;
  if (v.phase !== 'over') return [];
  return [
    h(
      'div',
      { class: 'overbox', attrs: { role: 'dialog', 'aria-labelledby': 'over-title' } },
      h('h2', { attrs: { id: 'over-title' } }, outcomeTitle(v.outcome)),
      h('p', null, outcomeSummary(v)),
      kv(statLines(v.stats)),
      button('New game', {
        key: 'new-game-overlay',
        variant: 'primary',
        size: 'big',
        onClick: () => {
          c.newGame();
        },
      }),
    ),
  ];
}
