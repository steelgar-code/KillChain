/**
 * Bottom-sheet states opened from the chrome, not the map (docs/UI.md
 * section 3), and the planning build bar:
 *
 * - Trucks overview (dock button): each truck's state, cargo and ETA, the
 *   request queue in dispatch order with tap-to-prioritise stars and a
 *   status estimate per request, `+ Truck`, Hold convoy.
 * - Field log (tap on the event feed): newest first, grouped by turn
 *   (Your turn / Enemy turn / Planning).
 * - Wave intel brief (opens at the start of every planning phase, and from
 *   `W3/10 · T16`): count, kinds with NEW marks, approach sides (DESIGN.md 6.8).
 * - Orders rail (planning with nothing selected; Units during a wave): chips
 *   with costs from the rules and a status line confirming the last order.
 *
 * @module
 */
import { orderPending, type RankedRequest } from '../../core/index.ts';
import type { GameController, LogEntry } from '../controller.ts';
import { fleetState } from '../fleet.ts';
import { txt } from '../i18n/index.ts';
import { orderText, unitTravelTurns } from '../orders.ts';
import {
  enemyKindName,
  enemyLetter,
  enemyRole,
  intelLine,
  returnTimingText,
  ruleText,
  sectorName,
  capitalize,
  shortUnitName,
} from '../text.ts';
import { h } from './dom.ts';
import { icon, miniDiamond, miniTile, starLine } from './icons.ts';
import { sheetHead, siteLine, unitCost, type SheetContent } from './sheet-kit.ts';
import { truckEta } from './sheet-units.ts';
import { button, note, planLine, sectionLabel, status, tag, toggle } from './widgets.ts';

/** The sheet of an open panel, or `null` for none. */
export function panelSheet(c: GameController): SheetContent | null {
  switch (c.panel) {
    case 'trucks':
      return trucksSheet(c);
    case 'log':
      return logSheet(c);
    case 'wave':
      return waveSheet(c);
    case 'units':
      return ordersSheet(c);
    default:
      return null;
  }
}

const closePanel = (c: GameController) => () => {
  c.closePanel();
};

// ---------------------------------------------------------------------------
// Trucks
// ---------------------------------------------------------------------------

/**
 * The next dispatch as far as the player can tell: a status estimate per
 * open request, in queue order (which idle truck leaves for it, `next free
 * truck`, `no truck route`, `convoy on hold`), and which unit each idle
 * truck leaves for. An estimate: loading also needs the supply to pay.
 */
export function dispatchPlan(c: GameController): {
  readonly statuses: string[];
  readonly leaves: ReadonlyMap<number, number>;
} {
  const v = c.view;
  const idle = v.trucks.filter((t) => t.status === 'idle').sort((a, b) => a.id - b.id);
  const leaves = new Map<number, number>();
  let k = 0;
  const statuses = v.requests.map((r) => {
    if (!r.reachable) return txt.trucks.noRoute;
    if (v.holdConvoy) return txt.trucks.onHold;
    const truck = idle[k++];
    if (!truck) return txt.trucks.nextFree;
    leaves.set(truck.id, r.unitId);
    return txt.trucks.leavesAt(c.name(truck.id), v.phase === 'planning');
  });
  return { statuses, leaves };
}

function requestRow(
  c: GameController,
  r: RankedRequest,
  rank: number,
  statusText: string,
): HTMLElement {
  const v = c.view;
  const unit = v.units.find((u) => u.id === r.unitId);
  const max = r.unitKind === 'fpv' ? v.rules.units.fpv.maxStock : null;
  const stock =
    r.cargo === 'uav'
      ? txt.trucks.newUav
      : max !== null && r.stock !== null
        ? `${r.stock}/${max}`
        : '';
  const warn = !r.reachable;
  const reason = c.reasonText({ type: 'togglePriority', unitId: r.unitId });
  return h(
    'div',
    { class: `qrow${warn ? ' warn' : ''}` },
    h(
      'button',
      {
        class: `star${r.priority ? ' on' : ''}${reason !== null ? ' off' : ''}`,
        key: `prio-${r.unitId}`,
        attrs: {
          type: 'button',
          'aria-pressed': String(r.priority),
          'aria-label': txt.trucks.priorityFor(c.name(r.unitId)),
          'aria-disabled': reason !== null ? 'true' : undefined,
          title: reason ?? txt.trucks.priority,
        },
        onClick: () => {
          if (reason === null) c.dispatch({ type: 'togglePriority', unitId: r.unitId });
          else c.explain(reason);
        },
      },
      r.priority ? icon('star', 18) : starLine(18),
    ),
    h('span', { class: 'rank' }, String(rank + 1)),
    miniTile(r.unitKind, 22),
    h(
      'button',
      {
        class: 'qname',
        key: `qsel-${r.unitId}`,
        attrs: { type: 'button' },
        onClick: () => {
          if (unit) c.select({ kind: 'unit', id: unit.id });
        },
      },
      h('b', null, c.name(r.unitId)),
      stock ? h('span', { class: 'mute' }, ` ${stock}`) : null,
    ),
    h('span', { class: 'qstat' }, warn ? icon('warn', 14) : null, statusText),
  );
}

function trucksSheet(c: GameController): SheetContent {
  const v = c.view;
  const f = v.fleet;
  const trucks = [...v.trucks].sort((a, b) => a.id - b.id);
  const { statuses, leaves } = dispatchPlan(c);
  const rows = trucks.map((t) => {
    const name = c.name(t.id);
    const dest = t.targetUnitId !== null ? c.name(t.targetUnitId) : null;
    const title =
      t.status === 'outbound'
        ? txt.trucks.outbound(name, dest)
        : t.status === 'returning'
          ? txt.trucks.returning(name)
          : txt.trucks.idle(name);
    const going = leaves.get(t.id);
    const eta = truckEta(c, t);
    const sub =
      t.status === 'idle'
        ? going !== undefined
          ? txt.trucks.leavesFor(c.name(going), v.phase === 'planning')
          : v.holdConvoy
            ? txt.trucks.onHold
            : txt.trucks.waiting
        : `${txt.trucks.cargo(t.cargo)}${eta !== null ? ` · ${eta}` : ''}`;
    return h(
      'div',
      { class: 'trkrow' },
      h(
        'button',
        {
          class: 'trkmain',
          key: `truck-${t.id}`,
          attrs: { type: 'button' },
          onClick: () => {
            c.select({ kind: 'truck', id: t.id });
          },
        },
        miniTile('truck', 26, t.status === 'idle' ? 'muted' : 'normal'),
        h('span', { class: 'txt' }, h('b', null, title), h('small', null, sub)),
      ),
      t.status === 'outbound'
        ? button(txt.trucks.recall, {
            key: `recall-truck-${t.id}`,
            tier: 'quiet',
            icon: 'recall',
            disabledReason: c.reasonText({ type: 'recallTruck', truckId: t.id }),
            onClick: () => c.dispatch({ type: 'recallTruck', truckId: t.id }),
          })
        : null,
    );
  });
  const fleet = fleetState(v);
  const lack =
    fleet.kind === 'none'
      ? status(txt.trucks.none, 'bad')
      : fleet.kind === 'ordered'
        ? status(txt.trucks.firstOrdered, 'warn')
        : fleet.kind === 'short'
          ? status(txt.trucks.short(fleet.waiting, f.trucks + f.onOrder < f.max), 'warn')
          : null;
  const queue = v.requests.map((r, i) => requestRow(c, r, i, statuses[i] ?? ''));
  const nextTruck = f.trucks + f.onOrder + 1;
  return {
    kind: 'trucks',
    head: sheetHead({
      glyph: miniTile('truck', 28),
      title: txt.trucks.title,
      frag: txt.trucks.frag(f.idle, f.trucks, f.max, f.onOrder),
      info: [txt.trucks.title, ruleText('trucks', v.rules)],
      close: closePanel(c),
    }),
    body: [
      lack ? h('p', { class: `line ${fleet.kind === 'none' ? 'bad' : 'warn'}` }, lack) : null,
      // First and in brass: it was easy to miss below the list (DESIGN.md 6.30).
      nextTruck > f.max
        ? note(txt.trucks.full(f.max))
        : button(txt.trucks.buy(nextTruck), {
            key: 'buy-truck',
            tier: 'primary',
            icon: 'plus',
            class: 'wide',
            sub: txt.trucks.cost(f.truckCost, v.phase === 'planning'),
            disabledReason: c.reasonText({ type: 'buyTruck' }),
            onClick: () => c.dispatch({ type: 'buyTruck' }),
          }),
      h('div', { class: 'trklist' }, rows),
      sectionLabel(txt.trucks.queue, h('span', { class: 'mute' }, txt.trucks.queueTip)),
      queue.length > 0 ? h('div', { class: 'qlist' }, queue) : note(txt.trucks.queueEmpty),
      h(
        'div',
        { class: 'btnrow' },
        toggle(txt.trucks.hold, v.holdConvoy, {
          key: 'hold-convoy',
          sub: v.holdConvoy ? txt.trucks.holdOn : txt.trucks.holdOff,
          disabledReason: c.reasonText({ type: 'toggleHoldConvoy' }),
          onClick: () => c.dispatch({ type: 'toggleHoldConvoy' }),
        }),
      ),
    ],
  };
}

// ---------------------------------------------------------------------------
// Field log
// ---------------------------------------------------------------------------

/** Title of a field-log group, e.g. `Turn 15 · Enemy turn` or `Wave 4 · Planning`. */
export function groupTitle(e: Pick<LogEntry, 'wave' | 'turn' | 'side'>): string {
  if (e.side === 'plan') return txt.log.planning(e.wave);
  return txt.log.turn(e.wave, e.turn, e.side === 'enemy');
}

/**
 * Field-log entries grouped by wave, turn and side, newest group first;
 * routine entries only with `showAll`.
 */
export function logGroups(
  log: readonly LogEntry[],
  showAll = true,
): { title: string; entries: LogEntry[] }[] {
  const out: { title: string; entries: LogEntry[] }[] = [];
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (!e || e.tone === 'turn' || (!showAll && !e.important)) continue;
    const title = groupTitle(e);
    const last = out[out.length - 1];
    if (last?.title === title) last.entries.push(e);
    else out.push({ title, entries: [e] });
  }
  return out;
}

function logSheet(c: GameController): SheetContent {
  const v = c.view;
  const groups = logGroups(c.log, c.logShowAll);
  return {
    kind: 'log',
    head: sheetHead({
      glyph: h('span', { class: 'hglyph' }, icon('list', 20)),
      title: txt.log.title,
      frag:
        v.phase === 'wave'
          ? txt.log.fragTurn(v.turn)
          : v.phase === 'planning'
            ? txt.log.fragPlanning(v.wave)
            : txt.log.fragOver,
      close: closePanel(c),
    }),
    body: [
      h(
        'label',
        { class: 'chk', key: 'log-all' },
        h('input', {
          attrs: { type: 'checkbox', checked: c.logShowAll },
          onClick: () => {
            c.toggleLogShowAll();
          },
        }),
        h('span', null, txt.log.showAll),
        h('small', { class: 'mute' }, txt.log.showAllSub),
      ),
      groups.length === 0 ? note(txt.log.empty) : null,
      h(
        'div',
        { class: 'loglist', attrs: { role: 'log', 'aria-label': txt.log.title } },
        groups.map((g) =>
          h(
            'section',
            { class: 'lgroup' },
            h('h3', null, g.title),
            h(
              'ul',
              null,
              g.entries.map((e) =>
                h(
                  'li',
                  { class: e.tone },
                  h('i', { class: 'dot', attrs: { 'aria-hidden': 'true' } }),
                  e.text,
                ),
              ),
            ),
          ),
        ),
      ),
    ],
  };
}

// ---------------------------------------------------------------------------
// Wave info
// ---------------------------------------------------------------------------

/**
 * The wave intel brief (DESIGN.md 6.8): the estimated count, the enemy kinds
 * (kinds met for the first time marked NEW, with what they do) and the
 * likely approach sides. Opens on its own at the start of every planning
 * phase; "Plan the wave" closes it to the build bar.
 */
function waveSheet(c: GameController): SheetContent {
  const v = c.view;
  const it = v.intel;
  const planning = v.phase === 'planning';
  const sides = it.sectors.map((s) => capitalize(sectorName(s)));
  const fresh = new Set<string>(c.newKinds);
  const { wave } = v;
  return {
    kind: 'wave',
    head: sheetHead({
      glyph: h('span', { class: 'hglyph' }, icon('wave', 20)),
      title: planning ? txt.wave.intel(wave) : txt.wave.of(wave, v.totalWaves),
      frag: planning
        ? txt.wave.planningOf(v.totalWaves)
        : v.phase === 'wave'
          ? txt.wave.turn(v.turn)
          : txt.wave.over,
      info: [txt.wave.info, ruleText('wave', v.rules)],
      close: closePanel(c),
    }),
    body: [
      h('p', { class: 'line' }, h('b', null, txt.wave.aboutUnits(it.estimatedCount))),
      sides.length > 0 ? h('p', { class: 'line' }, txt.wave.from(sides)) : null,
      planLine(v, 'line'),
      it.kinds.length > 0
        ? h(
            'ul',
            { class: 'kindlist', attrs: { 'aria-label': txt.wave.kinds } },
            it.kinds.map((k) => {
              const isNew = fresh.has(k);
              const role = enemyRole(k);
              return h(
                'li',
                { class: `kindrow${isNew ? ' new' : ''}` },
                miniDiamond(enemyLetter(k), 22),
                h(
                  'span',
                  { class: 'ktxt' },
                  h('b', null, enemyKindName(k)),
                  isNew && role !== null ? h('small', null, role) : null,
                ),
                isNew ? tag(txt.wave.new, 'plain') : null,
              );
            }),
          )
        : null,
      v.phase === 'wave'
        ? h('p', { class: 'line' }, txt.wave.toArrive(v.enemiesToArrive, v.enemies.length))
        : null,
      planning
        ? h(
            'div',
            { class: 'btnrow' },
            button(txt.wave.planThis, {
              key: 'plan-wave',
              icon: 'chevRight',
              onClick: () => {
                c.closePanel();
              },
            }),
          )
        : null,
    ],
  };
}

// ---------------------------------------------------------------------------
// The Orders rail
// ---------------------------------------------------------------------------

/**
 * The status line of the Orders rail: the confirmation of the last order,
 * with the unit's current timing ({@link orderText}), else a hint for the
 * armed type or the next step.
 */
export function railStatus(c: GameController): string {
  const v = c.view;
  const mode = c.mode;
  const note = c.railNote;
  if (note !== null) {
    const u = note.unitId !== null ? v.units.find((x) => x.id === note.unitId) : undefined;
    if (u && note.action !== 'launchMission' && note.action !== 'cancelUavOrder') {
      const name = c.name(u.id);
      if (u.destination === v.warehouse) {
        const turns = unitTravelTurns(v, u.kind, u.route);
        return txt.plan.returns(name, returnTimingText(turns, unitCost(v, u.kind)));
      }
      const ordered = orderText(v, u, name);
      if (ordered !== null) return ordered;
    }
    if (note.text !== '') return note.text;
  }
  if (mode.kind === 'build') {
    return txt.plan.tapFor(mode.unit);
  }
  const orders = v.units.filter(orderPending).length;
  return orders > 0 ? txt.plan.set(orders) : txt.plan.start;
}

/**
 * The Orders rail: chips with costs from the rules (`+ FPV spot 8`, ...,
 * `+ Truck 6`) and one status line. A unit chip arms that type (it stays
 * armed after each placement); the truck chip buys a truck. In planning it is
 * the sheet with nothing selected; during a wave the Units button opens it
 * (DESIGN.md 6.31).
 */
export function ordersSheet(c: GameController): SheetContent {
  const v = c.view;
  const mode = c.mode;
  const planning = v.phase === 'planning';
  const kinds = (Object.keys(v.rules.units) as (keyof typeof v.rules.units)[]).filter(
    (k) => unitCost(v, k) > 0,
  );
  const chip = (o: {
    key: string;
    label: string;
    cost: number;
    on: boolean;
    reason: string | null;
    act: () => void;
  }): HTMLElement =>
    h(
      'button',
      {
        class: `bbtn${o.on ? ' on' : ''}${o.reason !== null ? ' off' : ''}`,
        key: o.key,
        attrs: {
          type: 'button',
          'aria-pressed': String(o.on),
          'aria-disabled': o.reason !== null ? 'true' : undefined,
          'aria-label': txt.plan.chip(o.label, o.cost),
          title: o.reason ?? undefined,
        },
        onClick: o.act,
      },
      icon('plus', 14),
      h('span', { class: 'lbl' }, o.label),
      h('span', { class: 'cost' }, String(o.cost)),
    );
  const chips = kinds.map((k) => {
    const legal = c.legalActions().some((a) => a.type === 'place' && a.unit === k);
    return chip({
      key: `build-${k}`,
      label: shortUnitName(k),
      cost: unitCost(v, k),
      on: mode.kind === 'build' && mode.unit === k,
      reason: legal
        ? null
        : (c.reasonText({ type: 'place', unit: k, hex: v.buildable[0] ?? v.warehouse }) ??
          txt.explain.noFreeHexBuild),
      act: () => {
        c.beginBuild(k);
      },
    });
  });
  const truckReason = c.reasonText({ type: 'buyTruck' });
  chips.push(
    chip({
      key: 'build-truck',
      label: txt.names.truck,
      cost: v.fleet.truckCost,
      on: false,
      reason: truckReason,
      act: () => {
        if (truckReason === null) c.dispatch({ type: 'buyTruck' });
        else c.explain(truckReason);
      },
    }),
  );
  return {
    kind: 'planning',
    head: planning
      ? sheetHead({
          title: txt.plan.title(v.wave),
          frag: intelLine(v),
          info: [txt.plan.info, ruleText('planning', v.rules)],
        })
      : sheetHead({
          title: txt.plan.buyTitle,
          frag: txt.plan.buySub,
          info: [txt.plan.buyTitle, ruleText('waveOrders', v.rules)],
          close: () => {
            c.cancelMode();
            c.closePanel();
          },
        }),
    body: [
      h(
        'div',
        { class: 'buildbar', attrs: { role: 'group', 'aria-label': txt.plan.orders } },
        chips,
      ),
      h(
        'div',
        { class: 'railnote' },
        h(
          'p',
          {
            class: `hint railstatus${c.railNote !== null ? ' done' : ''}`,
            attrs: { role: 'status', 'data-testid': 'rail-status' },
          },
          railStatus(c),
        ),
        c.placed ? siteLine(v, c.placed.kind, c.placed.hex) : null,
      ),
    ],
  };
}
