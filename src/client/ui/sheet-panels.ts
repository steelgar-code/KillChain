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
 * - Menu: How to play, map overlays, the seed and New game.
 * - Planning with nothing selected: the Orders rail (chips with costs from
 *   the rules and a status line confirming the last order).
 *
 * @module
 */
import type { RankedRequest } from '../../core/index.ts';
import type { GameController, LogEntry } from '../controller.ts';
import {
  enemyKindName,
  enemyLetter,
  enemyRole,
  howToPlay,
  inSentence,
  intelLine,
  moveTimingText,
  plural,
  returnTimingText,
  ruleText,
  sectorName,
  capitalize,
  shortUnitName,
  turnLabel,
} from '../text.ts';
import { h } from './dom.ts';
import { icon, miniDiamond, miniTile, starLine } from './icons.ts';
import { sheetHead, unitCost, unitTravelTurns, type SheetContent } from './sheet-kit.ts';
import { truckEta } from './sheet-units.ts';
import { button, note, sectionLabel, tag, toggle } from './widgets.ts';

/** UI-only state of the menu (the New game confirmation). */
export interface MenuState {
  confirmNew: boolean;
}

/** The sheet of an open panel, or `null` for none. */
export function panelSheet(
  c: GameController,
  menu: MenuState,
  onConfirm: () => void,
): SheetContent | null {
  switch (c.panel) {
    case 'trucks':
      return trucksSheet(c);
    case 'log':
      return logSheet(c);
    case 'wave':
      return waveSheet(c);
    case 'menu':
      return menuSheet(c, menu, onConfirm);
    case 'help':
      return helpSheet(c);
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
  const when = v.phase === 'planning' ? 'at wave start' : 'this turn';
  const leaves = new Map<number, number>();
  let k = 0;
  const statuses = v.requests.map((r) => {
    if (!r.reachable) return 'no truck route';
    if (v.holdConvoy) return 'convoy on hold';
    const truck = idle[k++];
    if (!truck) return 'next free truck';
    leaves.set(truck.id, r.unitId);
    return `${c.name(truck.id)} · ${when}`;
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
    r.cargo === 'uav' ? 'new UAV' : max !== null && r.stock !== null ? `${r.stock}/${max}` : '';
  const warn = statusText === 'no truck route';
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
          'aria-label': `Priority supply for ${c.name(r.unitId)}`,
          'aria-disabled': reason !== null ? 'true' : undefined,
          title: reason ?? 'Priority supply',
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
  const when = v.phase === 'planning' ? 'when the wave starts' : 'at the end of the turn';
  const rows = trucks.map((t) => {
    const name = c.name(t.id);
    const dest = t.targetUnitId !== null ? c.name(t.targetUnitId) : null;
    const title =
      t.status === 'outbound'
        ? `${name} > ${dest ?? 'the front'}`
        : t.status === 'returning'
          ? `${name} returning`
          : `${name} idle`;
    const going = leaves.get(t.id);
    const eta = truckEta(c, t);
    const sub =
      t.status === 'idle'
        ? going !== undefined
          ? `leaves for ${c.name(going)} ${when}`
          : v.holdConvoy
            ? 'convoy on hold'
            : 'waiting at the warehouse'
        : `${plural(t.cargo, 'crate')}${eta !== null ? ` · ${eta}` : ''}`;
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
        ? button('Recall', {
            key: `recall-truck-${t.id}`,
            tier: 'quiet',
            icon: 'recall',
            disabledReason: c.reasonText({ type: 'recallTruck', truckId: t.id }),
            onClick: () => c.dispatch({ type: 'recallTruck', truckId: t.id }),
          })
        : null,
    );
  });
  const queue = v.requests.map((r, i) => requestRow(c, r, i, statuses[i] ?? ''));
  const nextTruck = f.trucks + f.onOrder + 1;
  return {
    kind: 'trucks',
    head: sheetHead({
      glyph: miniTile('truck', 28),
      title: 'Trucks',
      frag: `${f.idle} of ${f.trucks} idle · up to ${f.max}${f.onOrder > 0 ? ` · ${f.onOrder} on order` : ''}`,
      info: ['Trucks', ruleText('trucks', v.rules)],
      close: closePanel(c),
    }),
    body: [
      h('div', { class: 'trklist' }, rows),
      sectionLabel('Request queue', h('span', { class: 'mute' }, 'tap a star for priority')),
      queue.length > 0
        ? h('div', { class: 'qlist' }, queue)
        : note('No game unit needs supply now.'),
      h(
        'div',
        { class: 'btnrow' },
        button(`Truck ${nextTruck}`, {
          key: 'buy-truck',
          icon: 'plus',
          sub: `${f.truckCost} supply`,
          disabledReason: c.reasonText({ type: 'buyTruck' }),
          onClick: () => c.dispatch({ type: 'buyTruck' }),
        }),
        toggle('Hold convoy', v.holdConvoy, {
          key: 'hold-convoy',
          sub: v.holdConvoy ? 'no new trips' : 'trucks leave on their own',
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
  if (e.side === 'plan') return `Wave ${e.wave} · Planning`;
  return `Wave ${e.wave} · Turn ${e.turn} · ${e.side === 'enemy' ? 'Enemy turn' : 'Your turn'}`;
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
      title: 'Field log',
      frag: `${v.phase === 'wave' ? `Turn ${v.turn}` : turnLabel(v) === 'PLAN' ? `Wave ${v.wave} planning` : 'Game over'} · newest first`,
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
        h('span', null, 'Show all'),
        h('small', { class: 'mute' }, 'adds trucks, moves and orders'),
      ),
      groups.length === 0 ? note('Nothing important yet. Tick Show all for every line.') : null,
      h(
        'div',
        { class: 'loglist', attrs: { role: 'log', 'aria-label': 'Field log' } },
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
  const wave = Math.min(v.wave, v.totalWaves);
  return {
    kind: 'wave',
    head: sheetHead({
      glyph: h('span', { class: 'hglyph' }, icon('wave', 20)),
      title: planning ? `Wave ${wave} intel` : `Wave ${wave} of ${v.totalWaves}`,
      frag: planning
        ? `of ${v.totalWaves} · planning`
        : v.phase === 'wave'
          ? `turn ${v.turn}`
          : 'game over',
      info: ['Wave intel', ruleText('wave', v.rules)],
      close: closePanel(c),
    }),
    body: [
      h('p', { class: 'line' }, h('b', null, `~${plural(it.estimatedCount, 'enemy unit')}`)),
      sides.length > 0
        ? h('p', { class: 'line' }, `Likely from ${sides.join(', ')} (glow on the map edge)`)
        : null,
      it.kinds.length > 0
        ? h(
            'ul',
            { class: 'kindlist', attrs: { 'aria-label': 'Enemy kinds expected' } },
            it.kinds.map((k) => {
              const isNew = fresh.has(k);
              const role = enemyRole(k);
              return h(
                'li',
                { class: `kindrow${isNew ? ' new' : ''}` },
                miniDiamond(enemyLetter(k, v.rules), 22),
                h(
                  'span',
                  { class: 'ktxt' },
                  h('b', null, enemyKindName(k, v.rules)),
                  isNew && role !== null ? h('small', null, role) : null,
                ),
                isNew ? tag('NEW', 'plain') : null,
              );
            }),
          )
        : null,
      v.phase === 'wave'
        ? h(
            'p',
            { class: 'line' },
            `${plural(v.enemiesToArrive, 'enemy unit')} still to arrive · ${plural(v.enemies.length, 'spotted now', 'spotted now')}`,
          )
        : null,
      planning
        ? h(
            'div',
            { class: 'btnrow' },
            button('Plan the wave', {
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
// Menu and How to play
// ---------------------------------------------------------------------------

function menuSheet(c: GameController, menu: MenuState, onConfirm: () => void): SheetContent {
  const over = c.view.phase === 'over';
  return {
    kind: 'menu',
    head: sheetHead({
      glyph: h('span', { class: 'hglyph' }, icon('menu', 20)),
      title: 'Kill Chain',
      frag: h('span', null, 'Seed ', h('code', { attrs: { 'data-testid': 'seed' } }, c.seed)),
      close: closePanel(c),
    }),
    body: [
      h(
        'div',
        { class: 'orows' },
        button('How to play', {
          key: 'help',
          icon: 'info',
          onClick: () => {
            c.togglePanel('help');
          },
        }),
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
        toggle('Pause on alerts', c.pauseOnAlerts, {
          key: 'pause-alerts',
          sub: 'a notice for losses and for a new UAV waiting for supply',
          onClick: () => {
            c.togglePauseOnAlerts();
          },
        }),
        toggle('Event feed', !c.feedHidden, {
          key: 'feed',
          sub: 'latest events at the top left',
          onClick: () => {
            c.toggleFeed();
          },
        }),
        button(menu.confirmNew ? 'Tap again to start over' : 'New game', {
          key: 'new-game',
          tier: menu.confirmNew ? 'strike' : 'quiet',
          icon: 'plus',
          onClick: () => {
            if (menu.confirmNew || over) {
              menu.confirmNew = false;
              c.newGame();
              return;
            }
            menu.confirmNew = true;
            onConfirm();
          },
        }),
      ),
      note('Progress is saved in this browser.'),
    ],
  };
}

function helpSheet(c: GameController): SheetContent {
  const v = c.view;
  return {
    kind: 'help',
    head: sheetHead({
      glyph: h('span', { class: 'hglyph' }, icon('info', 20)),
      title: 'How to play',
      close: closePanel(c),
    }),
    body: [
      h(
        'ul',
        { class: 'help' },
        howToPlay(v.rules, v.totalWaves, c.kindsInPlay).map((item) =>
          h('li', null, h('b', null, `${item.term}: `), item.text),
        ),
      ),
      h(
        'p',
        { class: 'note' },
        'Map key: blue tiles are your game units (grey with an hourglass while not ready, dashed while only ordered), diamonds are spotted enemy units with their letter, a dashed diamond is where one was last seen. Pips show drones or health. A brass star marks supply priority; an orange rim means no truck can reach the unit.',
      ),
    ],
  };
}

// ---------------------------------------------------------------------------
// Planning: the Orders rail
// ---------------------------------------------------------------------------

/**
 * The status line of the Orders rail: the confirmation of the last order,
 * with the unit's current timing (`Outpost 1 ordered · travel 1 · dig in 1`),
 * else a hint for the armed type or the next step.
 */
export function railStatus(c: GameController): string {
  const v = c.view;
  const mode = c.mode;
  const note = c.railNote;
  if (note !== null) {
    const u = note.unitId !== null ? v.units.find((x) => x.id === note.unitId) : undefined;
    if (u && note.action !== 'launchUav' && note.action !== 'cancelUavOrder') {
      const turns = unitTravelTurns(v, u.kind, u.route);
      const name = c.name(u.id);
      if (u.deploy === 'reserve') return `${name} ordered · ${moveTimingText(turns, false)}`;
      if (u.destination === v.warehouse) {
        return `${name} returns to base · ${returnTimingText(turns, unitCost(v, u.kind))}`;
      }
      if (u.destination !== null) return `${name} will move · ${moveTimingText(turns, true)}`;
    }
    if (note.text !== '') return note.text;
  }
  if (mode.kind === 'build') {
    return `Tap a marked hex for ${inSentence(shortUnitName(mode.unit, v.rules))} · tap the chip again to stop`;
  }
  const orders = v.units.filter((u) => u.destination !== null).length;
  return orders > 0
    ? `${plural(orders, 'order')} set · tap a game unit to change it`
    : 'Tap an order, then a marked hex';
}

/**
 * The planning sheet with nothing selected: the Orders rail, chips with
 * costs from the rules (`+ FPV spot 8`, ..., `+ Truck 6`) and one status
 * line. A unit chip arms that type (it stays armed after each placement);
 * the truck chip buys a truck.
 */
export function planningSheet(c: GameController): SheetContent {
  const v = c.view;
  const mode = c.mode;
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
          'aria-label': `${o.label}, ${o.cost} supply`,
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
      label: shortUnitName(k, v.rules),
      cost: unitCost(v, k),
      on: mode.kind === 'build' && mode.unit === k,
      reason: legal
        ? null
        : (c.reasonText({ type: 'place', unit: k, hex: v.buildable[0] ?? v.warehouse }) ??
          'No free hex to build on.'),
      act: () => {
        c.beginBuild(k);
      },
    });
  });
  const truckReason = c.reasonText({ type: 'buyTruck' });
  chips.push(
    chip({
      key: 'build-truck',
      label: 'Truck',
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
    head: sheetHead({
      title: `Wave ${v.wave} orders`,
      frag: intelLine(v),
      info: ['Planning', ruleText('planning', v.rules)],
    }),
    body: [
      h('div', { class: 'buildbar', attrs: { role: 'group', 'aria-label': 'Orders' } }, chips),
      h(
        'p',
        {
          class: `hint railstatus${c.railNote !== null ? ' done' : ''}`,
          attrs: { role: 'status', 'data-testid': 'rail-status' },
        },
        railStatus(c),
      ),
    ],
  };
}
