/**
 * The "How to play" section (texts in `text.ts`, numbers from the rules).
 *
 * @module
 */
import type { PlayerView } from '../../core/index.ts';
import { howToPlay } from '../text.ts';
import { h, type Child } from './dom.ts';

/** Renders the collapsible "How to play" section. */
export function renderHelp(v: PlayerView): Child {
  return h(
    'details',
    null,
    h('summary', null, 'How to play'),
    h(
      'ul',
      null,
      howToPlay(v.rules, v.totalWaves).map((item) =>
        h('li', null, h('b', null, `${item.term}: `), item.text),
      ),
    ),
    h(
      'p',
      { class: 'mute small' },
      'Map key: blue squares are your units (green: outposts), red diamonds are spotted enemies with their letter, a dashed "?" is where an enemy was last seen. Pips show drones, health or crates. A gold star marks truck priority; an orange triangle means no truck can reach the unit.',
    ),
  );
}
