/**
 * Header statistics: wave, turn (or "Plan"), supply with cap and income, and
 * the warehouse's remaining hits.
 *
 * @module
 */
import type { PlayerView } from '../../core/index.ts';
import { turnLabel } from '../text.ts';
import { h, type Child } from './dom.ts';
import { pipRow } from './widgets.ts';

function stat(label: string, value: Child, extra?: Child): HTMLElement {
  return h('div', { class: 'st' }, h('span', null, label), h('b', null, value), extra ?? null);
}

/** The header stat tiles for a view. */
export function renderStats(v: PlayerView): Child[] {
  return [
    stat('Wave', `${Math.min(v.wave, v.totalWaves)}/${v.totalWaves}`),
    stat('Turn', turnLabel(v)),
    stat(
      'Supply',
      [String(v.supply), h('small', { class: 'cap' }, `/${v.supplyCap}`)],
      h('small', { class: 'inc', attrs: { title: 'Income per turn' } }, `+${v.income}/turn`),
    ),
    stat(
      'Warehouse',
      pipRow(v.warehouseHits, v.warehouseMaxHits, v.warehouseHits <= 1 ? 'bad' : 'good'),
      h('small', { class: 'cap' }, `${v.warehouseHits} of ${v.warehouseMaxHits} hits left`),
    ),
  ];
}
