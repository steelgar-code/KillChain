/**
 * The logistics card (DESIGN.md 2.8): the truck fleet with each truck's
 * status and cargo and a Recall button, the Hold convoy toggle, and the open
 * supply requests in the engine's dispatch order.
 *
 * @module
 */
import type { GameController } from '../controller.ts';
import { plural, textContext, truckName, truckStatusText } from '../text.ts';
import { h, type Child } from './dom.ts';
import { actions, button, note, pipRow } from './widgets.ts';

/** Renders the logistics card. */
export function renderLogisticsCard(c: GameController): Child[] {
  const v = c.view;
  const ctx = textContext([v]);
  const cap = v.rules.logistics.truckCapacity;
  const fleet = v.fleet;
  const summary = `${fleet.trucks} of ${fleet.max} trucks · ${fleet.idle} idle${fleet.onOrder > 0 ? ` · ${fleet.onOrder} joining next turn` : ''}`;

  const trucks = v.trucks.map((t) => {
    const selected = c.selection?.kind === 'truck' && c.selection.id === t.id;
    return h(
      'li',
      { class: `truck ${t.status}${selected ? ' sel' : ''}` },
      h(
        'button',
        {
          class: 'rowbtn',
          key: `truck-${t.id}`,
          attrs: { type: 'button', 'aria-label': `${truckName(t.id)}: ${truckStatusText(t, ctx)}` },
          onClick: () => {
            c.select(t.status === 'idle' ? { kind: 'warehouse' } : { kind: 'truck', id: t.id });
          },
        },
        h('b', null, truckName(t.id)),
        h('span', { class: 'mute' }, truckStatusText(t, ctx)),
        pipRow(t.cargo, cap, 'good'),
      ),
      t.status === 'outbound'
        ? button('Recall', {
            key: `recall-${t.id}`,
            size: 'sm',
            disabledReason: c.reasonText({ type: 'recallTruck', truckId: t.id }),
            onClick: () => c.dispatch({ type: 'recallTruck', truckId: t.id }),
          })
        : null,
    );
  });

  const requests = v.requests.map((r, i) => {
    const what =
      r.cargo === 'uav'
        ? `new UAV (${plural(r.crates, 'crate')})`
        : `${plural(r.crates, 'crate')}, stock ${r.stock ?? 0}/${v.rules.units.fpv.maxStock}`;
    const flags: Child[] = [];
    if (r.priority) flags.push(h('span', { class: 'tagp' }, '★ priority'));
    if (!r.reachable) flags.push(h('span', { class: 'tagw' }, '! no route'));
    return h(
      'li',
      null,
      h(
        'button',
        {
          class: 'rowbtn',
          key: `req-${r.unitId}`,
          attrs: { type: 'button' },
          onClick: () => {
            c.select({ kind: 'unit', id: r.unitId });
          },
        },
        h('b', null, `${i + 1}. ${ctx.unit(r.unitId)}`),
        h('span', { class: 'mute' }, what),
        flags,
      ),
    );
  });

  return [
    h('h2', null, 'Logistics'),
    note(summary),
    h('ul', { class: 'fleet', attrs: { 'aria-label': 'Trucks' } }, trucks),
    actions(
      button(`Hold convoy: ${v.holdConvoy ? 'on' : 'off'}`, {
        key: 'hold-convoy',
        size: 'sm',
        pressed: v.holdConvoy,
        disabledReason: c.reasonText({ type: 'toggleHoldConvoy' }),
        onClick: () => c.dispatch({ type: 'toggleHoldConvoy' }),
      }),
    ),
    h('h3', null, 'Supply requests'),
    requests.length > 0
      ? h(
          'ol',
          { class: 'reqs', attrs: { 'aria-label': 'Supply requests in dispatch order' } },
          requests,
        )
      : note('No open requests: every unit is stocked or a truck is on the way.'),
    v.holdConvoy ? note('Convoys are on hold: no truck leaves until you lift it.') : null,
  ];
}
