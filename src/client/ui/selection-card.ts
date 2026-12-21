/**
 * The selection card: details and orders for whatever is selected - an
 * enemy or a revealed mine (information, and which FPV spots can reach it),
 * an FPV spot (stock, streak protection and one Strike button per target it
 * can reach: striking is unit-first, DESIGN.md 6.2), a recon wing (UAV orders
 * that fly at End turn, with Cancel order; 6.3), an outpost (Hold fire), a
 * truck (Recall), the warehouse or a plain hex (terrain, spot chances, enemy
 * memory, coverage, sapper risk). In planning every unit card offers its
 * deployment orders (Move, Return to base, Cancel; DESIGN.md 6.6) and shows
 * its deployment status.
 *
 * All enablement comes from the engine (`checkAction` / `legalActions`); the
 * card only reads the player's view.
 *
 * @module
 */
import type {
  EnemyView,
  MineView,
  PlayerView,
  StrikeOdds,
  TruckView,
  UavOrder,
  UnitView,
} from '../../core/index.ts';
import type { GameController } from '../controller.ts';
import type { StrikeTarget } from '../targets.ts';
import {
  deployStatusText,
  enemyDescription,
  enemyKindName,
  enemyLetter,
  enemyTip,
  mineDescription,
  noStrikeText,
  pct,
  plural,
  streakStatusText,
  strikeLabel,
  supplyStatusText,
  terrainName,
  textContext,
  truckName,
  truckStatusText,
  uavStatusText,
  unitDescription,
  unitName,
} from '../text.ts';
import { h, type Child } from './dom.ts';
import { actions, button, kv, note, pipRow, status } from './widgets.ts';
import type { ActionCardHooks } from './action-card.ts';

/** Renders the selection card. */
export function renderSelectionCard(c: GameController, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  const sel = c.selection;
  if (sel === null) {
    return [
      h('h2', null, 'Nothing selected'),
      note('Tap a unit, an enemy or a hex to see details and orders.'),
    ];
  }
  switch (sel.kind) {
    case 'enemy': {
      const e = v.enemies.find((x) => x.id === sel.id);
      return e ? enemyCard(c, e) : gone();
    }
    case 'mine': {
      const m = v.mines.find((x) => x.hex === sel.hex);
      return m ? mineCard(c, m) : gone();
    }
    case 'unit': {
      const u = v.units.find((x) => x.id === sel.id);
      return u ? unitCard(c, u, hooks) : gone();
    }
    case 'truck': {
      const t = v.trucks.find((x) => x.id === sel.id);
      return t ? truckCard(c, t) : gone();
    }
    case 'warehouse':
      return warehouseCard(v);
    case 'hex':
      return hexCard(c, sel.hex);
    default:
      return gone();
  }
}

function gone(): Child[] {
  return [h('h2', null, 'Nothing selected'), note('That is no longer on the map.')];
}

function title(text: string, badge?: HTMLElement): HTMLElement {
  return h('h2', { class: 'withbadge' }, badge ?? null, text);
}

function enemyBadge(letter: string): HTMLElement {
  return h(
    'span',
    { class: 'badge hostile', attrs: { 'aria-hidden': 'true' } },
    h('span', null, letter),
  );
}

/**
 * Which FPV spots can reach a target now (unit-first striking, DESIGN.md
 * 6.2): one small button per spot, with that spot's odds, that selects the
 * spot (its card and the map then offer the strike). Explains why when no
 * spot can.
 */
function strikersBlock(
  c: GameController,
  odds: StrikeOdds,
  reasons: () => readonly ReturnType<GameController['check']>[],
): Child[] {
  const v = c.view;
  if (odds.strikers.length === 0) {
    return [note(noStrikeText(reasons(), v.rules))];
  }
  const picks = odds.strikers.map((id, i) => {
    const unit = v.units.find((u) => u.id === id);
    const name = unit ? unitName(unit, v.rules) : `Unit #${id}`;
    return button(`${name} · ${pct(odds.strikerChances[i] ?? odds.strikeChance)}`, {
      key: `pick-${id}`,
      size: 'sm',
      onClick: () => {
        c.select({ kind: 'unit', id });
      },
    });
  });
  return [
    note('In reach of these FPV spots. Select one, then tap the target to strike.'),
    actions(...picks),
  ];
}

function enemyCard(c: GameController, e: EnemyView): Child[] {
  const v = c.view;
  const terrain = v.terrain[e.hex] ?? 'field';
  const tip = enemyTip(e.kind, v.rules);
  return [
    title(enemyKindName(e.kind, v.rules), enemyBadge(enemyLetter(e.kind, v.rules))),
    h('p', null, enemyDescription(e.kind, v.rules)),
    tip !== null ? h('p', { class: 'mute' }, tip) : null,
    kv([
      ['Health', [pipRow(e.hp, e.maxHp, 'enemy'), ` ${e.hp}/${e.maxHp}`]],
      ['Terrain', terrainName(terrain, v.rules)],
      e.jammed ? ['Jamming', status('A spotted EW truck jams strikes here', 'warn')] : null,
    ]),
    ...strikersBlock(c, e, () => c.strikeReasons(e.id)),
  ];
}

function mineCard(c: GameController, m: MineView): Child[] {
  const v = c.view;
  const terrain = v.terrain[m.hex] ?? 'field';
  return [
    title('Mine', h('span', { class: 'badge mine', attrs: { 'aria-hidden': 'true' } })),
    h('p', null, mineDescription()),
    kv([
      ['Terrain', terrainName(terrain, v.rules)],
      ['Clear chance', pct(m.strikeChance)],
      m.jammed ? ['Jamming', status('A spotted EW truck jams strikes here', 'warn')] : null,
    ]),
    ...strikersBlock(c, m, () => c.mineStrikeReasons(m.hex)),
  ];
}

/**
 * Deployment orders of a unit in planning (DESIGN.md 6.6): Move (for a unit
 * in reserve, a new placement hex), Return to base (deployed units; full
 * refund on arrival) and Cancel (a planned unit is dropped with a full
 * refund; a move or return order is removed). Nothing during a wave.
 */
function deployButtons(c: GameController, u: UnitView, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  if (v.phase !== 'planning') return [];
  const cost = (v.rules.units as unknown as Record<string, { cost: number }>)[u.kind]?.cost ?? 0;
  const out: Child[] = [
    button(u.deploy === 'reserve' ? 'Change hex' : 'Move', {
      key: 'move-unit',
      size: 'sm',
      pressed: c.mode.kind === 'move' && c.mode.unitId === u.id,
      disabledReason: c.legalActions().some((a) => a.type === 'moveUnit' && a.unitId === u.id)
        ? null
        : c.reasonText({ type: 'moveUnit', unitId: u.id, hex: v.buildable[0] ?? v.warehouse }),
      onClick: () => {
        c.beginMove(u.id);
        if (c.mode.kind === 'move') hooks.revealMap();
      },
    }),
  ];
  if (u.deploy !== 'reserve' && u.destination !== v.warehouse) {
    out.push(
      button('Return to base', {
        key: 'return-unit',
        size: 'sm',
        sub: `+${cost} on arrival`,
        disabledReason: c.reasonText({ type: 'returnUnit', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'returnUnit', unitId: u.id }),
      }),
    );
  }
  if (u.destination !== null) {
    out.push(
      button(u.deploy === 'reserve' ? `Cancel (+${cost})` : 'Cancel order', {
        key: 'cancel-unit-order',
        size: 'sm',
        disabledReason: c.reasonText({ type: 'cancelUnitOrder', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'cancelUnitOrder', unitId: u.id }),
      }),
    );
  }
  return out;
}

/** Deployment status row of a unit card, if it is not simply ready (DESIGN.md 6.6). */
function deployRow(c: GameController, u: UnitView): readonly [string, Child] | null {
  const text = deployStatusText(u, c.view.warehouse);
  return text === null ? null : ['Deployment', status(text, 'warn')];
}

function priorityToggle(c: GameController, u: UnitView & { priority: boolean }): HTMLButtonElement {
  return button('Truck priority', {
    key: 'priority',
    size: 'sm',
    pressed: u.priority,
    disabledReason: c.reasonText({ type: 'togglePriority', unitId: u.id }),
    onClick: () => c.dispatch({ type: 'togglePriority', unitId: u.id }),
  });
}

function supplyRow(u: UnitView): readonly [string, Child] {
  const tone = u.servedBy !== null || u.reachable ? 'good' : 'warn';
  return ['Supply', status(supplyStatusText(u), tone)];
}

type UnitOf<K extends UnitView['kind']> = Extract<UnitView, { kind: K }>;

function unitCard(c: GameController, u: UnitView, hooks: ActionCardHooks): Child[] {
  switch (u.kind) {
    case 'fpv':
      return fpvCard(c, u, hooks);
    case 'recon':
      return reconCard(c, u, hooks);
    case 'outpost':
      return outpostCard(c, u, hooks);
    default: {
      // A unit kind this client does not know yet: name, description, orders.
      const unknown = u as UnitView;
      return [
        title(unitName(unknown, c.view.rules)),
        h('p', { class: 'mute' }, unitDescription(unknown.kind, c.view.rules)),
        kv([deployRow(c, unknown)]),
        actions(...deployButtons(c, unknown, hooks)),
      ];
    }
  }
}

function fpvCard(c: GameController, u: UnitOf<'fpv'>, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  const name = unitName(u, v.rules);
  const desc = h('p', { class: 'mute' }, unitDescription(u.kind, v.rules));
  const fpv = v.rules.units.fpv;
  const launched = u.launches >= fpv.launchesPerTurn;
  const streak = streakStatusText(u, v.rules);
  return [
    title(name),
    desc,
    kv([
      deployRow(c, u),
      [
        'Drones',
        [
          pipRow(u.stock, fpv.maxStock, u.reachable ? 'good' : 'warn'),
          ` ${u.stock}/${fpv.maxStock}`,
        ],
      ],
      supplyRow(u),
      v.phase === 'wave' && u.deploy === 'ready'
        ? ['This turn', launched ? 'Launched' : 'Ready to launch']
        : null,
      streak !== null ? ['Streak', u.streakBonus > 0 ? status(streak, 'good') : streak] : null,
    ]),
    ...(v.phase === 'wave' ? fpvTargets(c, u, launched) : []),
    actions(priorityToggle(c, u), ...deployButtons(c, u, hooks)),
  ];
}

/** Display name of a strike target, e.g. "Infantry" or "Mine". */
function targetName(c: GameController, t: StrikeTarget): string {
  if (t.kind === 'mine') return 'Mine';
  const e = c.view.enemies.find((x) => x.id === t.id);
  return e ? enemyKindName(e.kind, c.view.rules) : 'Enemy';
}

/**
 * Unit-first striking (DESIGN.md 6.2): one Strike button per target this spot
 * can reach (the map highlights the same targets with their odds; tapping
 * one there strikes too).
 */
function fpvTargets(c: GameController, u: UnitOf<'fpv'>, launched: boolean): Child[] {
  const targets = c.strikeTargets(u.id);
  if (targets.length === 0) {
    const why =
      u.deploy !== 'ready'
        ? 'Not ready: it strikes once it has arrived and dug in.'
        : u.stock <= 0
          ? 'Out of drones: a truck is needed.'
          : launched
            ? 'Already launched this turn.'
            : 'No spotted enemy or revealed mine in range.';
    return [note(why)];
  }
  return [
    note('Tap a highlighted target on the map, or strike from here.'),
    actions(
      ...targets.map((t) =>
        button(strikeLabel(t.chance, t.jammed, u.streakBonus), {
          key: t.kind === 'enemy' ? `strike-e${t.id}` : `strike-m${t.hex}`,
          variant: 'danger',
          sub: targetName(c, t),
          onClick: () => (t.kind === 'enemy' ? c.strike(u.id, t.id) : c.strikeMine(u.id, t.hex)),
        }),
      ),
    ),
  ];
}

/** When a UAV order given now is carried out (DESIGN.md 6.3). */
function orderWhen(v: PlayerView): string {
  return v.phase === 'planning' ? 'flies when the wave starts' : 'moves at End turn';
}

/** The pending UAV order for the recon card, e.g. "Launch, moves at End turn". */
function orderText(order: UavOrder, v: PlayerView): string {
  const what =
    order.kind === 'launch' ? 'Launch' : order.kind === 'retask' ? 'Re-task' : 'Recall (landing)';
  return `${what}: ${orderWhen(v)}`;
}

function reconCard(c: GameController, u: UnitOf<'recon'>, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  const name = unitName(u, v.rules);
  const desc = h('p', { class: 'mute' }, unitDescription(u.kind, v.rules));
  const uav = u.uav;
  const order = u.order;
  const orders: Child[] = [];
  const aim = (): void => {
    c.beginAim(u.id);
    if (c.mode.kind === 'aim') hooks.revealMap();
  };
  const canAim = (type: 'launchUav' | 'retaskUav'): boolean =>
    c.legalActions().some((a) => a.type === type && a.unitId === u.id);
  if (uav.status === 'ready' || uav.status === 'recharging') {
    orders.push(
      button(order?.kind === 'launch' ? 'Change launch' : 'Launch UAV', {
        key: 'launch',
        variant: 'primary',
        sub: orderWhen(v),
        disabledReason: canAim('launchUav')
          ? null
          : c.reasonText({ type: 'launchUav', unitId: u.id, hex: u.hex }),
        onClick: aim,
      }),
    );
  } else if (uav.status === 'flying') {
    orders.push(
      button(order?.kind === 'retask' ? 'Change re-task' : 'Re-task UAV', {
        key: 'retask',
        variant: 'primary',
        sub: orderWhen(v),
        disabledReason: canAim('retaskUav')
          ? null
          : c.reasonText({ type: 'retaskUav', unitId: u.id, hex: u.hex }),
        onClick: aim,
      }),
      button('Recall', {
        key: 'recall-uav',
        disabledReason: c.reasonText({ type: 'recallUav', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'recallUav', unitId: u.id }),
      }),
    );
  } else {
    const l = v.rules.logistics;
    const crates = v.rules.units.recon.replacementCrates;
    orders.push(
      button('Order new UAV', {
        key: 'order-uav',
        variant: 'primary',
        sub: `${plural(crates, 'crate')}, ${crates * l.crateCost} supply`,
        disabledReason: c.reasonText({ type: 'orderUav', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'orderUav', unitId: u.id }),
      }),
    );
  }
  if (order !== null) {
    orders.push(
      button('Cancel order', {
        key: 'cancel-order',
        disabledReason: c.reasonText({ type: 'cancelUavOrder', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'cancelUavOrder', unitId: u.id }),
      }),
    );
  }
  return [
    title(name),
    desc,
    kv([
      deployRow(c, u),
      ['UAV', uavStatusText(uav)],
      uav.status === 'flying' ? ['Battery', plural(uav.turnsLeft, 'turn')] : null,
      order !== null ? ['Planned', status(orderText(order, v), 'warn')] : null,
      uav.status === 'lost' ? supplyRow(u) : null,
    ]),
    order !== null && order.hex !== null
      ? note(
          'The dashed "planned" circle shows where the UAV will circle; it sees that area from the next turn.',
        )
      : null,
    actions(...orders, priorityToggle(c, u), ...deployButtons(c, u, hooks)),
  ];
}

function outpostCard(c: GameController, u: UnitOf<'outpost'>, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  const name = unitName(u, v.rules);
  const op = v.rules.units.outpost;
  return [
    title(name),
    h(
      'p',
      { class: 'mute' },
      u.holdFire
        ? 'Holding fire: watches quietly, enemies walk past.'
        : 'Firing: pins and shoots adjacent enemies, but reveals itself.',
    ),
    kv([
      deployRow(c, u),
      ['Health', [pipRow(u.hp, op.maxHp, u.hp <= 1 ? 'bad' : 'good'), ` ${u.hp}/${op.maxHp}`]],
      ['Position', u.revealed ? status('Revealed to the enemy', 'bad') : status('Hidden', 'good')],
    ]),
    actions(
      button(`Hold fire: ${u.holdFire ? 'on' : 'off'}`, {
        key: 'hold',
        pressed: u.holdFire,
        disabledReason: c.reasonText({ type: 'toggleHold', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'toggleHold', unitId: u.id }),
      }),
      ...deployButtons(c, u, hooks),
    ),
  ];
}

function truckCard(c: GameController, t: TruckView): Child[] {
  const v = c.view;
  const ctx = textContext([v]);
  const cap = v.rules.logistics.truckCapacity;
  return [
    title(truckName(t.id)),
    note('Trucks carry crates from the warehouse to the front, one unit per trip.'),
    kv([
      ['Status', truckStatusText(t, ctx)],
      ['Cargo', [pipRow(t.cargo, cap, 'good'), ` ${t.cargo}/${cap} crates`]],
      t.route ? ['Route', plural(t.route.length, 'hex', 'hexes') + ' to go'] : null,
    ]),
    t.status === 'outbound'
      ? actions(
          button('Recall', {
            key: `recall-truck-${t.id}`,
            disabledReason: c.reasonText({ type: 'recallTruck', truckId: t.id }),
            onClick: () => c.dispatch({ type: 'recallTruck', truckId: t.id }),
          }),
        )
      : null,
  ];
}

function warehouseCard(v: PlayerView): Child[] {
  return [
    title('Warehouse'),
    h(
      'p',
      null,
      `Holds the supply pool (at most ${v.supplyCap}) and the truck fleet. Its guards spot enemies like an outpost does. Every enemy that reaches it costs one hit.`,
    ),
    kv([
      [
        'Hits left',
        [
          pipRow(v.warehouseHits, v.warehouseMaxHits, 'good'),
          ` ${v.warehouseHits}/${v.warehouseMaxHits}`,
        ],
      ],
      ['Income', `+${v.income} per wave turn, +${v.rules.economy.waveBonus} per cleared wave`],
      [
        'Trucks',
        `${v.fleet.idle} idle of ${v.fleet.trucks}${v.fleet.onOrder > 0 ? `, ${v.fleet.onOrder} on order` : ''}`,
      ],
    ]),
  ];
}

function hexCard(c: GameController, hex: number): Child[] {
  const v = c.view;
  const id = v.terrain[hex] ?? 'field';
  const def = (
    v.rules.terrain as Readonly<Partial<Record<string, (typeof v.rules.terrain)['field']>>>
  )[id];
  const facts: Child[] = [];
  const rows: (readonly [string, Child] | null)[] = [];
  if (def && !def.passable) {
    facts.push('Impassable for enemies and trucks.');
  } else if (def) {
    rows.push(['UAV spot chance', pct(def.uavSpotChance)]);
    rows.push(['Outpost spot chance', `${pct(def.groundSpotChance)} at 2 hexes`]);
    const vehicle = def.moveCost.vehicle;
    if (vehicle !== null) rows.push(['Truck move cost', String(vehicle)]);
  }
  const danger = v.danger[hex] ?? 0;
  if (danger > 0.05) rows.push(['Enemy memory', danger.toFixed(1)]);
  const cov = v.coverage[hex] ?? 0;
  rows.push(['Observed', cov === 2 ? 'By a UAV' : cov === 1 ? 'By ground sensors' : 'No']);
  if (v.recentTruckHexes.includes(hex)) {
    rows.push(['Sapper risk', status('Your trucks used it recently: sappers may mine it', 'warn')]);
  }
  const marks = v.lastSeen.filter((m) => m.hex === hex);
  for (const m of marks) {
    rows.push([
      'Last seen',
      `${enemyKindName(m.enemyKind, v.rules)}, ${plural(m.age, 'turn')} ago`,
    ]);
  }
  if (v.phase === 'planning') {
    rows.push([
      'Build',
      v.buildable.includes(hex)
        ? status('You can build here', 'good')
        : status('Not buildable', 'bad'),
    ]);
  }
  return [title(terrainName(id, v.rules)), facts.length > 0 ? note(facts) : null, kv(rows)];
}
