/**
 * The field log: the latest entries, newest first. Tone is shown by a glyph
 * and a coloured edge (good `+`, bad `!`), turns by a divider.
 *
 * @module
 */
import type { LogEntry } from '../controller.ts';
import { h, type Child } from './dom.ts';

/** Entries shown in the panel. */
export const LOG_VISIBLE = 8;

const GLYPH: Readonly<Record<LogEntry['tone'], string>> = {
  good: '+',
  bad: '!',
  neutral: '·',
  turn: '',
};

/** Renders the latest log entries, newest first. */
export function renderLog(log: readonly LogEntry[]): Child[] {
  return log
    .slice(-LOG_VISIBLE)
    .reverse()
    .map((e) =>
      e.tone === 'turn'
        ? h('li', { class: 'turn' }, e.text)
        : h(
            'li',
            { class: e.tone },
            h('span', { class: 'glyph', attrs: { 'aria-hidden': 'true' } }, GLYPH[e.tone]),
            e.text,
          ),
    );
}
