/**
 * Bottom-sheet states for things selected on the map (docs/UI.md section 3):
 *
 * - FPV spot in a wave: targets in reach with their hit chances; choosing
 *   one opens the target panel with that spot previewed.
 * - The target panel (DESIGN.md 6.9), for an enemy unit or revealed mine
 *   however it was reached: its info, one chip per FPV spot in reach and
 *   the STRIKE button naming the previewed spot.
 * - Recon wing: UAV status, what the UAV does next with a warning when that
 *   area lies in a known AA range, Plan / Edit mission, Launch mission or
 *   Continue route, Change area, Recall, and the mission's settings
 *   (DESIGN.md 6.3, 6.15).
 * - Outpost: Hold fire. Truck: route, cargo, ETA, Recall.
 * - Planning, a game unit or order selected: Move / Change hex, Cancel order
 *   (free) and Return to base, each with its timing tag (DESIGN.md 6.6).
 * - Warehouse and plain hexes: one-line facts.
 *
 * Everything that can be pressed is decided by the engine through the
 * controller (`legalActions`, `reasonText`).
 *
 * @module
 */
import type {
  Action,
  EnemyView,
  HexIndex,
  PlayerView,
  TruckView,
  UnitView,
} from '../../core/index.ts';
import type { GameController } from '../controller.ts';
import { aaThreatAt, nextArea, uavReach, type ReconView } from '../missions.ts';
import { isHiddenOutpost } from '../render/symbols.ts';
import {
  bestSpot,
  spotOptions,
  targetOdds,
  type SpotOption,
  type StrikeTarget,
  type TargetRef,
} from '../targets.ts';
import {
  deployStatusText,
  lastFlightTurn,
  rechargeProgress,
  rechargeText,
  enemyDescription,
  enemyKindName,
  enemyLetter,
  enemyTip,
  moveTimingText,
  noStrikeText,
  pct,
  plural,
  readyBadgeText,
  returnTimingText,
  ruleText,
  streakStatusText,
  strikeLabel,
  supplyStatusText,
  textContext,
  truckStatusText,
  uavStatusText,
  unitDescription,
  unitKindName,
} from '../text.ts';
import { h, type Child } from './dom.ts';
import { icon, miniDiamond, miniMine, miniTile } from './icons.ts';
import {
  closer,
  notReady,
  optionRow,
  sheetHead,
  terrainAt,
  truckTravelTurns,
  unitCost,
  unitTravelTurns,
  type SheetContent,
} from './sheet-kit.ts';
import { button, choice, note, pipRow, sectionLabel, status, tag, toggle } from './widgets.ts';

type UnitOf<K extends UnitView['kind']> = Extract<UnitView, { kind: K }>;

/** The sheet for the current selection, or `null` for none. */
export function selectionSheet(c: GameController): SheetContent | null {
  const v = c.view;
  const sel = c.selection;
  if (sel === null) return null;
  switch (sel.kind) {
    case 'enemy':
      return targetSheet(c, { kind: 'enemy', id: sel.id }, null);
    case 'mine':
      return targetSheet(c, { kind: 'mine', hex: sel.hex }, null);
    case 'unit': {
      const u = v.units.find((x) => x.id === sel.id);
      if (!u) return null;
      if (v.phase === 'planning') return planningUnitSheet(c, u);
      // An FPV spot (or a hidden outpost) with a chosen target: the target
      // panel (DESIGN.md 6.9, 6.10).
      const chosen = c.chosenStrike();
      if (chosen !== null && c.target !== null) {
        const panel = targetSheet(c, c.target, u.id);
        if (panel) return panel;
      }
      return unitSheet(c, u);
    }
    case 'truck': {
      const t = v.trucks.find((x) => x.id === sel.id);
      return t ? truckSheet(c, t) : null;
    }
    case 'warehouse':
      return warehouseSheet(c);
    case 'hex':
      return hexSheet(c, sel.hex);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** The tile of a unit for its sheet head (grey while not ready, dashed if planned). */
function unitGlyph(u: UnitView): SVGSVGElement {
  const style = u.deploy === 'reserve' ? 'ghost' : notReady(u) ? 'muted' : 'normal';
  if (style === 'normal' && u.kind === 'outpost' && isHiddenOutpost(u)) {
    return miniTile(u.kind, 28, 'hidden');
  }
  return miniTile(u.kind, 28, style);
}

/** Display name of a strike target, e.g. `AA team` or `Mine`. */
function targetName(c: GameController, t: StrikeTarget | { kind: 'enemy'; id: number }): string {
  if (t.kind === 'mine') return 'Mine';
  const e = c.view.enemies.find((x) => x.id === t.id);
  return e ? enemyKindName(e.kind, c.view.rules) : 'Enemy unit';
}

/** Glyph of a strike target for the sheet. */
function targetGlyph(c: GameController, t: StrikeTarget, chosen: boolean): SVGSVGElement {
  if (t.kind === 'mine') return miniMine(22);
  const e = c.view.enemies.find((x) => x.id === t.id);
  return miniDiamond(e ? enemyLetter(e.kind, c.view.rules) : '?', 22, chosen);
}

/** Supply line of a unit: pips and `3/4 drones · a truck can reach it`. */
function supplyLine(
  c: GameController,
  u: UnitView,
  have: number,
  max: number,
  what: string,
): HTMLElement {
  const ctx = textContext([c.view], c.labels);
  const ok = u.servedBy !== null || u.reachable;
  return h(
    'p',
    { class: `line${ok ? '' : ' warn'}` },
    pipRow(have, max, ok ? 'ok' : 'cut'),
    h('span', null, `${have}/${max} ${what} · ${supplyStatusText(u, ctx)}`),
  );
}

/** The Priority switch of a unit (trucks serve priority units first). */
function priorityToggle(c: GameController, u: UnitView & { priority: boolean }): HTMLButtonElement {
  const rank = c.view.requests.findIndex((r) => r.unitId === u.id);
  return toggle('Priority supply', u.priority, {
    key: 'priority',
    sub: rank >= 0 ? `${ordinal(rank + 1)} in the truck queue` : 'trucks serve it first',
    disabledReason: c.reasonText({ type: 'togglePriority', unitId: u.id }),
    onClick: () => c.dispatch({ type: 'togglePriority', unitId: u.id }),
  });
}

/** `1st`, `2nd`, `11th`. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

/** `on the way · ready T18` for a unit that is not ready, else `null`. */
function readinessText(c: GameController, u: UnitView): string | null {
  const v = c.view;
  const status = deployStatusText(u, v.warehouse);
  if (status === null) return null;
  if (v.phase !== 'wave') return status;
  const turns = u.deploy === 'diggingIn' ? 0 : unitTravelTurns(v, u.kind, u.route);
  const badge = readyBadgeText(u, v.turn, turns, v.warehouse);
  return badge !== null && badge !== status ? `${status} · ${badge}` : status;
}

// ---------------------------------------------------------------------------
// The target panel (DESIGN.md 6.9)
// ---------------------------------------------------------------------------

/**
 * The one target panel for an enemy unit or a revealed mine: the target's
 * info, one chip per FPV spot in reach (`FPV 4 · 75% · 3`, the last number
 * being drones left; a spot that already launched shows as used), then one
 * per hidden outpost next to an enemy unit (`Outpost 2 · 75% · surprise`),
 * and the
 * crimson STRIKE button naming the previewed spot (`spotId`). One tap on a
 * chip previews that spot; STRIKE confirms. With no spot left this turn the
 * button gives way to a note.
 */
function targetSheet(
  c: GameController,
  ref: TargetRef,
  spotId: number | null,
): SheetContent | null {
  const v = c.view;
  const odds = targetOdds(v, ref);
  if (odds === null) return null;
  const enemy = ref.kind === 'enemy' ? v.enemies.find((e) => e.id === ref.id) : undefined;
  const chosen = spotId !== null ? c.chosenStrike() : null;
  const head =
    enemy !== undefined
      ? sheetHead({
          glyph: miniDiamond(enemyLetter(enemy.kind, v.rules), 26, chosen !== null),
          title: enemyKindName(enemy.kind, v.rules),
          frag: [
            pipRow(enemy.hp, enemy.maxHp, 'hp'),
            ` ${enemy.hp}/${enemy.maxHp} · ${terrainAt(v, enemy.hex)}`,
          ],
          info: enemyInfo(c, enemy),
          close: closer(c),
        })
      : sheetHead({
          glyph: miniMine(24),
          title: 'Mine',
          frag: `clear chance ${pct(odds.strikeChance)} · ${terrainAt(v, odds.hex)}`,
          info: ['Mine', ruleText('mine', v.rules)],
          close: closer(c),
        });
  const body: Child[] = [];
  if (odds.jammed) {
    body.push(h('p', { class: 'line ew' }, tag('EW'), 'A spotted EW team jams strikes here'));
  }
  if (v.phase !== 'wave') return { kind: 'target', head, body };
  const options = spotOptions(v, ref);
  if (options.length === 0) {
    const reasons = ref.kind === 'enemy' ? c.strikeReasons(ref.id) : c.mineStrikeReasons(ref.hex);
    body.push(note(noStrikeText(reasons, v.rules)));
    return { kind: 'target', head, body };
  }
  body.push(
    h(
      'div',
      { class: 'spotchips', attrs: { role: 'group', 'aria-label': 'Game units in reach' } },
      options.map((o) =>
        button(spotChipText(c.name(o.unitId), o), {
          key: `spot-${o.unitId}`,
          class: `spotchip${o.used ? ' used' : ''}`,
          pressed: o.unitId === spotId,
          disabledReason: o.used ? `${c.name(o.unitId)} has already launched this turn.` : null,
          onClick: () => {
            c.chooseStrike(o.unitId, ref);
          },
        }),
      ),
    ),
  );
  if (chosen !== null && spotId !== null) {
    const spot = v.units.find((u) => u.id === spotId);
    const stock = spot?.kind === 'fpv' ? spot.stock : 0;
    body.push(
      button(
        spot?.kind === 'outpost'
          ? `ATTACK ${pct(chosen.target.chance)}`
          : strikeLabel(chosen.target.chance),
        {
          key: 'strike',
          tier: 'strike',
          icon: 'target',
          class: 'strike',
          sub:
            spot?.kind === 'outpost'
              ? `surprise attack · reveals ${c.name(spotId)}`
              : `from ${c.name(spotId)} · uses 1 of ${plural(stock, 'drone')}`,
          shortcut: 'Space',
          onClick: () => {
            c.confirmStrike();
          },
        },
      ),
    );
  } else if (options.some((o) => o.surprise)) {
    body.push(note('No FPV spot ready in reach. Tap the hidden outpost for a surprise attack.'));
  } else if (bestSpot(options) === null) {
    body.push(note('No FPV spot left in reach this turn'));
  } else {
    body.push(note('Tap a spot to preview its strike.'));
  }
  return { kind: 'target', head, body };
}

/**
 * Label of a spot chip: `FPV 4 · 75% · 3` (drones left), `FPV 4 · used`, or
 * `Outpost 2 · 75% · surprise`.
 */
export function spotChipText(name: string, o: SpotOption): string {
  if (o.used || o.chance === null) return `${name} · used`;
  return `${name} · ${pct(o.chance)} · ${o.surprise ? 'surprise' : o.stock}`;
}

/** The (i) popover of an enemy unit: its name and what it does. */
function enemyInfo(c: GameController, e: EnemyView): [string, string] {
  const v = c.view;
  const name = enemyKindName(e.kind, v.rules);
  const tip = enemyTip(e.kind, v.rules);
  return [name, `${enemyDescription(e.kind, v.rules)}${tip ? ` ${tip}` : ''}`];
}

// ---------------------------------------------------------------------------
// Game units during a wave
// ---------------------------------------------------------------------------

function unitSheet(c: GameController, u: UnitView): SheetContent {
  switch (u.kind) {
    case 'fpv':
      return fpvSheet(c, u);
    case 'recon':
      return reconSheet(c, u);
    case 'outpost':
      return outpostSheet(c, u);
    default: {
      const other = u as UnitView;
      return {
        kind: 'unit',
        head: sheetHead({
          glyph: unitGlyph(other),
          title: c.name(other.id),
          frag: readinessText(c, other) ?? terrainAt(c.view, other.hex),
          info: [unitKindName(other.kind, c.view.rules), unitDescription(other.kind, c.view.rules)],
          close: closer(c),
        }),
        body: [],
      };
    }
  }
}

/** The targets a unit can strike or attack now, one tap each; choosing one opens its panel. */
function targetList(
  c: GameController,
  unitId: number,
  targets: readonly StrikeTarget[],
): HTMLElement {
  return h(
    'div',
    { class: 'tlist' },
    targets.map((t, i) =>
      h(
        'button',
        {
          class: 'trow',
          key: t.kind === 'enemy' ? `target-e${t.id}` : `target-m${t.hex}`,
          attrs: {
            type: 'button',
            'aria-keyshortcuts': i < 9 ? String(i + 1) : undefined,
            title: i < 9 ? `Key: ${i + 1}` : undefined,
          },
          onClick: () => {
            c.chooseStrike(
              unitId,
              t.kind === 'enemy' ? { kind: 'enemy', id: t.id } : { kind: 'mine', hex: t.hex },
            );
          },
        },
        targetGlyph(c, t, false),
        h('span', { class: 'lbl' }, `${targetName(c, t)} · ${terrainAt(c.view, t.hex)}`),
        t.jammed ? tag('EW', 'ew') : null,
        h('b', { class: 'pct' }, pct(t.chance)),
      ),
    ),
  );
}

function fpvSheet(c: GameController, u: UnitOf<'fpv'>): SheetContent {
  const v = c.view;
  const fpv = v.rules.units.fpv;
  const name = c.name(u.id);
  const info: [string, string] = ['FPV spot', ruleText('strike', v.rules)];
  const launched = u.launches >= fpv.launchesPerTurn;
  const targets = v.phase === 'wave' ? c.strikeTargets(u.id) : [];
  const streak = streakStatusText(u, v.rules);
  const ready = readinessText(c, u);
  const body: Child[] = [];
  if (targets.length > 0) {
    body.push(sectionLabel(`Targets in reach · ${targets.length}`), targetList(c, u.id, targets));
  } else if (v.phase === 'wave') {
    body.push(
      note(
        notReady(u)
          ? 'Not ready: it strikes once it has arrived and dug in.'
          : u.stock <= 0
            ? 'Out of drones: a truck is needed.'
            : launched
              ? 'Already launched this turn.'
              : 'No spotted enemy unit or revealed mine in reach.',
      ),
    );
  }
  body.push(supplyLine(c, u, u.stock, fpv.maxStock, 'drones'));
  if (streak !== null)
    body.push(h('p', { class: 'line' }, u.streakBonus > 0 ? status(streak, 'good') : streak));
  body.push(priorityToggle(c, u));
  return {
    kind: 'fpv',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: name,
      frag: ready ?? `${u.stock}/${fpv.maxStock} drones · ${terrainAt(v, u.hex)}`,
      info,
      close: closer(c),
    }),
    body,
  };
}

/** `Point 2 of 4` of a wing's mission, or `its area` for another hex. */
function pointName(u: ReconView, hex: HexIndex): string {
  const i = u.mission.indexOf(hex);
  return i < 0 ? 'its area' : `point ${i + 1} of ${u.mission.length}`;
}

/** What the UAV does next, by order or by its mission (DESIGN.md 6.3, 6.15). */
function nextStepLine(c: GameController, u: ReconView): Child {
  const v = c.view;
  const line = (label: string, tone: 'plain' | 'good' | 'warn', text: string): Child =>
    h('p', { class: 'line' }, tag(label, tone), text);
  const planning = v.phase === 'planning';
  const next = planning ? 'Wave start' : 'Next turn';
  if (u.order !== null) {
    const when = planning ? 'when the wave starts' : 'next turn';
    const what = {
      launch: 'Launch ordered',
      mission: 'Launch ordered',
      retask: 'New area ordered',
      recall: 'Recall ordered',
    }[u.order.kind];
    return line(next, 'warn', `${what}: carried out ${when}`);
  }
  const { plan } = u;
  switch (plan.kind) {
    case 'launch':
      return line(next, 'good', `Launches to ${pointName(u, plan.hex)}`);
    case 'await':
      return line('Ready', 'warn', 'The mission waits for your launch');
    case 'move':
      return line(next, 'plain', `Flies on to ${pointName(u, plan.hex)}`);
    case 'stay':
      return line(next, 'plain', 'Stays at its point');
    case 'watch':
      return line(
        'On hold',
        'warn',
        plan.enemyIds.length === 1 ? 'Flies on once it is gone' : 'Flies on once they are gone',
      );
    case 'paused':
      return line('On hold', 'warn', 'Stays here until you continue the route');
    case 'none':
      break;
  }
  if (u.mission.length === 0) {
    return u.uav.status === 'ready' && u.destination !== v.warehouse
      ? note('Choose points on the map: the UAV flies from one to the next, one turn each.')
      : null;
  }
  if (u.uav.status === 'lost') {
    return u.autoLaunch
      ? line('Mission', 'plain', 'A new UAV launches by itself')
      : line('By hand', 'warn', 'UAV shot down: a new one waits for your launch');
  }
  if (u.uav.status === 'recharging') {
    return line('Then', 'plain', u.autoLaunch ? 'Launches by itself' : 'Waits for your launch');
  }
  if (notReady(u) || u.destination !== null) {
    return line(
      'Mission',
      'plain',
      u.autoLaunch ? 'Launches once the wing is ready' : 'Waits for your launch once it is ready',
    );
  }
  return null;
}

/** Points a move left out of the wing's range: the UAV skips them. */
function outOfRangeLine(v: PlayerView, u: ReconView): Child {
  const reach = new Set(uavReach(v, u));
  const out = u.mission.filter((hex) => !reach.has(hex)).length;
  return out === 0
    ? null
    : note(`${out} of ${plural(u.mission.length, 'point')} out of range: skipped`);
}

/** The UAV will be in range of a spotted AA team: the player decides (DESIGN.md 6.15). */
function dangerLine(v: PlayerView, u: ReconView): Child {
  const hex = nextArea(u);
  const aa = hex === null ? null : aaThreatAt(v, hex);
  if (aa === null) return null;
  const stays = u.uav.status === 'flying' && u.uav.center === hex;
  return h(
    'p',
    { class: 'aawarn', attrs: { role: 'note' } },
    icon('warn', 16),
    `${stays ? 'UAV in danger: in AA range' : 'Danger: next area in AA range'} · ${pct(aa)} a turn`,
  );
}

/** Recon wing orders and its mission (DESIGN.md 6.3, 6.15), in a wave and in planning. */
function reconOrders(c: GameController, u: ReconView): Child[] {
  const v = c.view;
  const { uav, order } = u;
  const recon = v.rules.units.recon;
  const out: Child[] = [nextStepLine(c, u), outOfRangeLine(v, u), dangerLine(v, u)];
  if (uav.status === 'recharging') {
    // Charging: a progress bar instead of a Launch button it cannot use.
    const r = rechargeProgress(uav.turnsLeft, recon.rechargeTurns);
    out.push(
      h(
        'div',
        {
          class: 'recharge',
          attrs: {
            role: 'progressbar',
            'aria-valuemin': 0,
            'aria-valuemax': r.total,
            'aria-valuenow': r.step,
          },
        },
        h(
          'span',
          { class: 'rbar' },
          h('i', { attrs: { style: `width:${(100 * r.step) / r.total}%` } }),
        ),
        h('span', { class: 'rtxt' }, rechargeText(r.step, r.total, uav.turnsLeft, v)),
      ),
    );
  } else if (lastFlightTurn(uav, v.phase)) {
    out.push(
      h(
        'p',
        { class: 'line lastturn' },
        tag('Last turn', 'warn'),
        'The UAV returns to recharge after this turn',
      ),
    );
  }

  const act = (type: 'launchMission' | 'toggleMissionHold' | 'cancelUavOrder'): Action => ({
    type,
    unitId: u.id,
  });
  const btns: Child[] = [];
  const hasMission = u.mission.length > 0;
  const onHold = u.plan.kind === 'watch' || u.plan.kind === 'paused';
  if (c.check(act('launchMission')) === null) {
    btns.push(
      button('Launch mission', {
        key: 'launch-mission',
        tier: 'primary',
        icon: 'play',
        onClick: () => c.dispatch(act('launchMission')),
      }),
    );
  } else if (onHold) {
    btns.push(
      button('Continue route', {
        key: 'continue-route',
        tier: 'primary',
        icon: 'play',
        onClick: () => c.dispatch(act('toggleMissionHold')),
      }),
    );
  }
  btns.push(
    button(hasMission ? 'Edit mission' : 'Plan mission', {
      key: 'plan-mission',
      tier: hasMission || uav.status !== 'ready' ? 'secondary' : 'primary',
      icon: 'route',
      disabledReason:
        u.destination === v.warehouse
          ? c.reasonText({ type: 'addMissionPoint', unitId: u.id, hex: u.hex })
          : null,
      onClick: () => {
        c.beginPlan(u.id);
      },
    }),
  );
  if (uav.status === 'flying') {
    btns.push(
      button('Change area', {
        key: 'retask',
        icon: 'edit',
        disabledReason: c.legalActions().some((a) => a.type === 'retaskUav' && a.unitId === u.id)
          ? null
          : c.reasonText({ type: 'retaskUav', unitId: u.id, hex: u.hex }),
        onClick: () => {
          c.beginAim(u.id);
        },
      }),
    );
  } else if (uav.status === 'lost') {
    const crates = recon.replacementCrates;
    btns.push(
      button('Order new UAV', {
        key: 'order-uav',
        icon: 'plus',
        sub: `${plural(crates, 'crate')} · ${crates * v.rules.logistics.crateCost} supply`,
        disabledReason: c.reasonText({ type: 'orderUav', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'orderUav', unitId: u.id }),
      }),
    );
  }
  if (order !== null) {
    btns.push(
      button('Cancel order', {
        key: 'cancel-order',
        tier: 'quiet',
        icon: 'cancel',
        onClick: () => c.dispatch(act('cancelUavOrder')),
      }),
    );
  }
  if (u.plan.kind === 'move') {
    btns.push(
      button('Stay here', {
        key: 'stay-here',
        tier: 'quiet',
        icon: 'pause',
        onClick: () => c.dispatch(act('toggleMissionHold')),
      }),
    );
  }
  if (uav.status === 'flying') {
    btns.push(
      button('Recall', {
        key: 'recall-uav',
        tier: 'quiet',
        icon: 'recall',
        disabledReason: c.reasonText({ type: 'recallUav', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'recallUav', unitId: u.id }),
      }),
    );
  }
  out.push(h('div', { class: 'btnrow' }, btns));
  if (hasMission) out.push(...missionSettings(c, u));
  return out;
}

/** The mission's two settings: how it launches and what it does on contact. */
function missionSettings(c: GameController, u: ReconView): Child[] {
  return [
    choice(
      'Launch',
      [
        { key: 'launch-auto', label: 'Auto', icon: 'loop', on: u.autoLaunch },
        { key: 'launch-hand', label: 'By hand', icon: 'hand', on: !u.autoLaunch },
      ],
      () => c.dispatch({ type: 'toggleAutoLaunch', unitId: u.id }),
    ),
    choice(
      'On contact',
      [
        { key: 'contact-watch', label: 'Watch', icon: 'eye', on: u.watchContacts },
        { key: 'contact-fly', label: 'Keep flying', icon: 'route', on: !u.watchContacts },
      ],
      () => c.dispatch({ type: 'toggleWatchContacts', unitId: u.id }),
    ),
  ];
}

function reconSheet(c: GameController, u: ReconView): SheetContent {
  const v = c.view;
  const ready = readinessText(c, u);
  const body: Child[] = reconOrders(c, u);
  if (u.uav.status === 'lost') body.push(priorityToggle(c, u));
  body.push(autoOrderToggle(c, u));
  return {
    kind: 'recon',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: c.name(u.id),
      frag: ready ?? uavFlightText(u),
      info: ['Recon wing', ruleText('recon', v.rules)],
      close: closer(c),
    }),
    body,
  };
}

/** `Watching 2 enemy units · 4 turns left`, or the plain UAV status. */
function uavFlightText(u: ReconView): string {
  if (u.plan.kind !== 'watch' || u.uav.status !== 'flying') return uavStatusText(u.uav);
  return `Watching ${plural(u.plan.enemyIds.length, 'enemy unit')} · ${plural(u.uav.turnsLeft, 'turn')} left`;
}

/** Auto-order UAV (DESIGN.md 6.10): a lost UAV is reordered at End turn. */
function autoOrderToggle(c: GameController, u: ReconView): HTMLButtonElement {
  const rules = c.view.rules;
  const cost = rules.units.recon.replacementCrates * rules.logistics.crateCost;
  return toggle('Auto-order UAV', u.autoOrder, {
    key: 'auto-order',
    sub: u.supplyWait
      ? `new UAV waits for supply (${cost})`
      : u.autoOrder
        ? u.uav.status === 'lost' && !u.uav.ordered
          ? `orders a new UAV at ${c.view.phase === 'planning' ? 'Start wave' : 'End turn'} · ${cost} supply`
          : `a lost UAV is reordered at End turn · ${cost} supply`
        : 'order a lost UAV by hand',
    disabledReason: c.reasonText({ type: 'toggleAutoOrder', unitId: u.id }),
    onClick: () => c.dispatch({ type: 'toggleAutoOrder', unitId: u.id }),
  });
}

function holdToggle(c: GameController, u: UnitOf<'outpost'>): HTMLButtonElement {
  return toggle('Hold fire', u.holdFire, {
    key: 'hold',
    sub: u.revealed
      ? 'not while revealed · move it to hide it again'
      : u.holdFire
        ? 'hidden, only watches · it stops nobody'
        : 'pins and shoots adjacent enemy units · reveals itself',
    disabledReason: c.reasonText({ type: 'toggleHold', unitId: u.id }),
    onClick: () => c.dispatch({ type: 'toggleHold', unitId: u.id }),
  });
}

function outpostSheet(c: GameController, u: UnitOf<'outpost'>): SheetContent {
  const v = c.view;
  const op = v.rules.units.outpost;
  const ready = readinessText(c, u);
  const targets = c.strikeTargets(u.id);
  return {
    kind: 'outpost',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: c.name(u.id),
      frag: ready ?? [
        pipRow(u.hp, op.maxHp, 'hp'),
        ` ${u.hp}/${op.maxHp} · ${u.revealed ? 'revealed' : 'hidden'} · ${terrainAt(v, u.hex)}`,
      ],
      info: ['Outpost', ruleText('outpost', v.rules)],
      close: closer(c),
    }),
    body: [
      notReady(u) ? note('Not ready: it watches and fires once it has arrived and dug in.') : null,
      u.revealed ? h('p', { class: 'line bad' }, status('Revealed to the enemy', 'bad')) : null,
      targets.length > 0
        ? [sectionLabel('Surprise attack · reveals it'), targetList(c, u.id, targets)]
        : null,
      holdToggle(c, u),
    ],
  };
}

// ---------------------------------------------------------------------------
// Planning: deployment orders (DESIGN.md 6.6)
// ---------------------------------------------------------------------------

function planningUnitSheet(c: GameController, u: UnitView): SheetContent {
  const v = c.view;
  const cost = unitCost(v, u.kind);
  const home = u.destination === v.warehouse;
  const turns = unitTravelTurns(v, u.kind, u.route);
  const rows: Child[] = [];
  const canMove = c.legalActions().some((a) => a.type === 'moveUnit' && a.unitId === u.id);
  const reserve = u.deploy === 'reserve';
  let moveTag: string;
  if (u.destination !== null && !home) moveTag = moveTimingText(turns, !reserve);
  else moveTag = reserve ? 'free' : 'pack 1 · travel · dig in 1';
  rows.push(
    optionRow({
      key: 'move-unit',
      icon: icon(reserve ? 'edit' : 'move', 18),
      label: reserve
        ? 'Change hex'
        : u.destination !== null && !home
          ? 'Change destination'
          : 'Move',
      tag: moveTag,
      disabledReason: canMove
        ? null
        : c.reasonText({ type: 'moveUnit', unitId: u.id, hex: v.buildable[0] ?? v.warehouse }),
      onClick: () => {
        c.beginMove(u.id);
      },
    }),
  );
  if (u.destination !== null) {
    rows.push(
      optionRow({
        key: 'cancel-unit-order',
        icon: icon('cancel', 18),
        tier: 'quiet',
        label: 'Cancel order',
        tag: reserve ? `free · +${cost} back` : 'free',
        disabledReason: c.reasonText({ type: 'cancelUnitOrder', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'cancelUnitOrder', unitId: u.id }),
      }),
    );
  }
  if (!reserve && !home) {
    const preview = c.preview({ type: 'returnUnit', unitId: u.id });
    const back = preview?.units.find((x) => x.id === u.id);
    const backTurns = back ? unitTravelTurns(v, u.kind, back.route) : null;
    rows.push(
      optionRow({
        key: 'return-unit',
        icon: icon('recall', 18),
        tier: 'quiet',
        label: 'Return to base',
        tag: returnTimingText(backTurns, cost),
        disabledReason: c.reasonText({ type: 'returnUnit', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'returnUnit', unitId: u.id }),
      }),
    );
  } else if (home) {
    rows.push(h('p', { class: 'line' }, tag(returnTimingText(turns, cost), 'good')));
  }
  const extras: Child[] = [];
  if (u.kind === 'fpv') extras.push(priorityToggle(c, u));
  if (u.kind === 'outpost') extras.push(holdToggle(c, u));
  if (u.kind === 'recon') extras.push(...reconOrders(c, u));
  const status = deployStatusText(u, v.warehouse) ?? `ready · ${terrainAt(v, u.hex)}`;
  return {
    kind: 'planning-unit',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: c.name(u.id),
      frag: status,
      info: [
        unitKindName(u.kind, v.rules),
        `${unitDescription(u.kind, v.rules)} ${ruleText('deploy', v.rules)}`,
      ],
      close: closer(c),
    }),
    body: [h('div', { class: 'orows' }, rows), ...extras],
  };
}

// ---------------------------------------------------------------------------
// Trucks, the warehouse and plain hexes
// ---------------------------------------------------------------------------

/** One-line route summary of a truck: `4 hexes · arrives in 2 turns`. */
export function truckEta(c: GameController, t: TruckView): string | null {
  if (t.status === 'idle') return null;
  if (t.route === null) return 'no safe route · waiting';
  const turns = truckTravelTurns(c.view, t.route);
  const hexes = plural(t.route.length, 'hex', 'hexes');
  if (turns === null) return hexes;
  const verb = t.status === 'outbound' ? 'arrives' : 'home';
  return `${hexes} · ${verb} in ${plural(turns, 'turn')}`;
}

function truckSheet(c: GameController, t: TruckView): SheetContent {
  const v = c.view;
  const ctx = textContext([v], c.labels);
  const cap = v.rules.logistics.truckCapacity;
  const eta = truckEta(c, t);
  return {
    kind: 'truck',
    head: sheetHead({
      glyph: miniTile('truck', 28),
      title: c.name(t.id),
      frag: truckStatusText(t, ctx),
      info: ['Trucks', ruleText('trucks', v.rules)],
      close: closer(c),
    }),
    body: [
      h(
        'p',
        { class: 'line' },
        h(
          'span',
          { class: 'crates', attrs: { role: 'img', 'aria-label': `${t.cargo} of ${cap} crates` } },
          Array.from({ length: cap }, (_, i) =>
            h('i', { class: `crate${i < t.cargo ? ' full' : ''}` }),
          ),
        ),
        h('span', null, `${plural(t.cargo, 'crate')}${eta ? ` · ${eta}` : ''}`),
      ),
      h(
        'div',
        { class: 'btnrow' },
        t.status === 'outbound'
          ? button('Recall', {
              key: `recall-truck-${t.id}`,
              tier: 'quiet',
              icon: 'recall',
              disabledReason: c.reasonText({ type: 'recallTruck', truckId: t.id }),
              onClick: () => c.dispatch({ type: 'recallTruck', truckId: t.id }),
            })
          : null,
        button('All trucks', {
          key: 'all-trucks',
          icon: 'list',
          onClick: () => {
            c.togglePanel('trucks');
          },
        }),
      ),
    ],
  };
}

function warehouseSheet(c: GameController): SheetContent {
  const v = c.view;
  return {
    kind: 'warehouse',
    head: sheetHead({
      glyph: miniTile('warehouse', 28),
      title: 'Warehouse',
      frag: `${v.warehouseHits}/${v.warehouseMaxHits} hits left · +${v.income} a turn`,
      info: ['Warehouse', ruleText('warehouse', v.rules)],
      close: closer(c),
    }),
    body: [
      h(
        'p',
        { class: 'line' },
        pipRow(v.warehouseHits, v.warehouseMaxHits, 'ok'),
        h(
          'span',
          null,
          `Supply ${v.supply}/${v.supplyCap} · +${v.rules.economy.waveBonus} per cleared wave`,
        ),
      ),
      h(
        'div',
        { class: 'btnrow' },
        button(`Trucks ${v.fleet.idle}/${v.fleet.trucks} idle`, {
          key: 'open-trucks',
          icon: 'truck',
          onClick: () => {
            c.togglePanel('trucks');
          },
        }),
      ),
    ],
  };
}

function hexSheet(c: GameController, hex: number): SheetContent {
  const v = c.view;
  const id = v.terrain[hex] ?? 'field';
  const def = (
    v.rules.terrain as Readonly<Partial<Record<string, (typeof v.rules.terrain)['field']>>>
  )[id];
  const facts: string[] = [];
  if (def && !def.passable) {
    facts.push('impassable');
  } else if (def) {
    facts.push(`UAV spot ${pct(def.uavSpotChance)}`);
    const vehicle = def.moveCost.vehicle;
    facts.push(vehicle === null ? 'no trucks' : `truck cost ${vehicle}`);
  }
  const lines: Child[] = [];
  const cov = v.coverage[hex] ?? 0;
  lines.push(
    h(
      'p',
      { class: 'line' },
      cov === 2 ? 'Observed by a UAV' : cov === 1 ? 'Observed by ground sensors' : 'Not observed',
    ),
  );
  const danger = v.danger[hex] ?? 0;
  if (danger > 0.05)
    lines.push(
      h('p', { class: 'line' }, `Enemy memory ${danger.toFixed(1)}: later waves avoid it`),
    );
  if (c.kindsInPlay.has('sapper') && v.recentTruckHexes.includes(hex)) {
    lines.push(
      h('p', { class: 'line warn' }, status('Sapper risk: your trucks used it recently', 'warn')),
    );
  }
  for (const m of v.lastSeen.filter((x) => x.hex === hex)) {
    lines.push(
      h(
        'p',
        { class: 'line' },
        `Last seen: ${enemyKindName(m.enemyKind, v.rules)}, ${plural(m.age, 'turn')} ago`,
      ),
    );
  }
  if (v.phase === 'planning') {
    lines.push(
      h(
        'p',
        { class: 'line' },
        v.buildable.includes(hex) ? status('Buildable', 'good') : status('Not buildable', 'bad'),
      ),
    );
  }
  return {
    kind: 'hex',
    head: sheetHead({
      title: terrainAt(v, hex),
      frag: facts.join(' · '),
      close: closer(c),
    }),
    body: lines,
  };
}
