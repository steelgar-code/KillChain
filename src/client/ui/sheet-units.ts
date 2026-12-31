/**
 * Bottom-sheet states for things selected on the map (docs/UI.md section 3):
 *
 * - FPV spot in a wave: targets in reach with their hit chances; choosing
 *   one opens the target panel with that spot previewed.
 * - The target panel (DESIGN.md 6.9), for an enemy unit or revealed mine
 *   however it was reached: its info, one chip per FPV spot in reach and
 *   the STRIKE button naming the previewed spot.
 * - Recon wing: what the UAV does now or next, its battery, a warning when
 *   that area lies in a known AA range, Launch or Resume mission, Go to spot,
 *   Plan / Edit mission, Recall, and the mission's settings (DESIGN.md 6.3,
 *   6.15).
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
  UnitRank,
  UnitView,
} from '../../core/index.ts';
import {
  chanceAgainst,
  orderPending,
  outpostRisk,
  ownChance,
  recallRechargeTurns,
  withCover,
} from '../../core/index.ts';
import type { GameController } from '../controller.ts';
import { txt, type RuleTopic } from '../i18n/index.ts';
import { aaThreatAt, followedBy, nextArea, uavReach, type ReconView } from '../missions.ts';
import { truckTravelTurns, unitBadgeText, unitTravelTurns } from '../orders.ts';
import { isHiddenOutpost } from '../render/symbols.ts';
import {
  bestSpot,
  rankPoints,
  spotOptions,
  targetOdds,
  type SpotOption,
  type StrikeTarget,
  type TargetRef,
} from '../targets.ts';
import {
  chevrons,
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
  returnTimingText,
  ruleText,
  streakStatusText,
  strikeLabel,
  terrainName,
  supplyStatusText,
  textContext,
  truckStatusText,
  unitDescription,
  unitKindName,
} from '../text.ts';
import { terrainEffects } from '../site.ts';
import { h, type Child } from './dom.ts';
import { icon, miniDiamond, miniMine, miniTile, rankIcon } from './icons.ts';
import {
  closer,
  effectList,
  notReady,
  optionRow,
  sheetHead,
  siteLine,
  terrainAt,
  unitCost,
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
      // A unit still in reserve is only an order, during a wave too.
      if (v.phase === 'planning' || u.deploy === 'reserve') return planningUnitSheet(c, u);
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
  if (t.kind === 'mine') return txt.names.mine;
  const e = c.view.enemies.find((x) => x.id === t.id);
  return e ? enemyKindName(e.kind) : txt.names.enemyUnit;
}

/** Glyph of a strike target for the sheet. */
function targetGlyph(c: GameController, t: StrikeTarget, chosen: boolean): SVGSVGElement {
  if (t.kind === 'mine') return miniMine(22);
  const e = c.view.enemies.find((x) => x.id === t.id);
  return miniDiamond(e ? enemyLetter(e.kind) : '?', 22, chosen);
}

/**
 * The unit's rank and how far the next one is, then what the rank changes: its
 * chances in the open next to a Veteran's (DESIGN.md 6.32).
 */
function rankLines(v: PlayerView, u: UnitView): HTMLElement {
  const { rank, nextRank } = u;
  const say = txt.rank;
  return h(
    'div',
    { class: 'rankblock' },
    h(
      'p',
      { class: 'line rank' },
      rankIcon(chevrons(rank)),
      h('b', null, txt.names.rank[rank]),
      h(
        'span',
        null,
        nextRank === null
          ? say.top
          : say.progress(Math.floor(u.xp), nextRank.xp, txt.names.rank[nextRank.rank]),
      ),
    ),
    rank === 'veteran' ? null : note(rankEffect(v, u)),
  );
}

/** The chances of a unit in the open next to a Veteran's, and its landing accidents. */
function rankEffect(v: PlayerView, u: UnitView): string {
  const { rules } = v;
  const say = txt.rank;
  switch (u.kind) {
    case 'fpv': {
      const { hitChance } = rules.units.fpv;
      return say.fpv(ownChance(rules, u.rank, hitChance), hitChance);
    }
    case 'recon': {
      const { uav } = rules.terrain.field.spot.quiet;
      const { accident } = rules.experience.ranks[u.rank];
      const spots = say.recon(ownChance(rules, u.rank, uav), uav);
      return accident > 0 ? `${spots} · ${say.accident(accident)}` : spots;
    }
    case 'outpost': {
      const { hitChance } = rules.units.outpost;
      const own = ownChance(rules, u.rank, hitChance);
      const risk = (rank: UnitRank): number => outpostRisk(rules, 'infantry', 'field', rank);
      return say.outpost(own, risk(u.rank), hitChance, risk('veteran'));
    }
  }
}

/** The (i) text of a unit: what it does, and how it gains experience. */
function unitRules(v: PlayerView, topic: RuleTopic, kind: UnitView['kind']): string {
  return `${ruleText(topic, v.rules)} ${txt.rank.gains[kind](v.rules.experience)}`;
}

/** Supply line of a unit: pips and `3/4 drones · a truck can reach it`. */
function supplyLine(c: GameController, u: UnitView, have: number, max: number): HTMLElement {
  const ctx = textContext([c.view], c.labels);
  const ok = u.servedBy !== null || u.reachable;
  return h(
    'p',
    { class: `line${ok ? '' : ' warn'}` },
    pipRow(have, max, ok ? 'ok' : 'cut'),
    h('span', null, txt.fpv.supply(have, max, supplyStatusText(u, ctx))),
  );
}

/** The Priority switch of a unit (trucks serve priority units first). */
function priorityToggle(c: GameController, u: UnitView & { priority: boolean }): HTMLButtonElement {
  const rank = c.view.requests.findIndex((r) => r.unitId === u.id);
  return toggle(txt.trucks.priority, u.priority, {
    key: 'priority',
    sub: rank >= 0 ? txt.fpv.queue(rank + 1) : txt.fpv.queueNone,
    disabledReason: c.reasonText({ type: 'togglePriority', unitId: u.id }),
    onClick: () => c.dispatch({ type: 'togglePriority', unitId: u.id }),
  });
}

/** `on the way · ready T18` for a unit that is not ready, else `null`. */
function readinessText(c: GameController, u: UnitView): string | null {
  const v = c.view;
  const status = deployStatusText(u, v.warehouse);
  if (status === null) return null;
  if (v.phase !== 'wave') return status;
  const badge = unitBadgeText(v, u);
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
          glyph: miniDiamond(enemyLetter(enemy.kind), 26, chosen !== null),
          title: enemyKindName(enemy.kind),
          frag: [
            pipRow(enemy.hp, enemy.maxHp, 'hp'),
            ` ${enemy.hp}/${enemy.maxHp} · ${terrainAt(v, enemy.hex)}`,
          ],
          info: enemyInfo(c, enemy),
          close: closer(c),
        })
      : sheetHead({
          glyph: miniMine(24),
          title: txt.names.mine,
          frag: txt.target.clearChance(odds.strikeChance, terrainAt(v, odds.hex)),
          info: [txt.names.mine, ruleText('mine', v.rules)],
          close: closer(c),
        });
  const body: Child[] = [];
  if (odds.jammed) {
    body.push(h('p', { class: 'line ew' }, tag(txt.target.ew), txt.target.jammed));
  }
  if (odds.cover !== null) {
    const { hitChance, jammedHitChance } = v.rules.units.fpv;
    const open = odds.jammed ? jammedHitChance : hitChance;
    const points = open - withCover(v.rules, open, odds.cover);
    body.push(h('p', { class: 'line' }, txt.target.cover(terrainName(odds.cover), points)));
  }
  const points = spotId === null ? 0 : Math.round(rankPoints(v, spotId, ref) * 100);
  const shooter = v.units.find((u) => u.id === spotId);
  if (chosen !== null && points !== 0 && shooter !== undefined) {
    const line = txt.target.rank(txt.names.rank[shooter.rank], points);
    body.push(h('p', { class: 'line' }, line));
  }
  if (v.phase !== 'wave') return { kind: 'target', head, body };
  const options = spotOptions(v, ref);
  const follow = enemy === undefined ? null : followRow(c, enemy.id);
  if (options.length === 0) {
    const reasons = ref.kind === 'enemy' ? c.strikeReasons(ref.id) : c.mineStrikeReasons(ref.hex);
    body.push(note(noStrikeText(reasons, v.rules)), follow);
    return { kind: 'target', head, body };
  }
  body.push(
    h(
      'div',
      { class: 'spotchips', attrs: { role: 'group', 'aria-label': txt.target.inReach } },
      options.map((o) =>
        button(spotChipText(c.name(o.unitId), o), {
          key: `spot-${o.unitId}`,
          class: `spotchip${o.used ? ' used' : ''}`,
          pressed: o.unitId === spotId,
          disabledReason: o.used ? txt.target.launched(c.name(o.unitId)) : null,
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
          ? txt.target.attack(chosen.target.chance)
          : strikeLabel(chosen.target.chance),
        {
          key: 'strike',
          tier: 'strike',
          icon: 'target',
          class: 'strike',
          sub:
            spot?.kind === 'outpost'
              ? txt.target.attackSub(c.name(spotId))
              : txt.target.strikeSub(c.name(spotId), stock),
          shortcut: 'Space',
          onClick: () => {
            c.confirmStrike();
          },
        },
      ),
    );
  } else if (options.some((o) => o.surprise)) {
    body.push(note(txt.target.onlyOutpost));
  } else if (bestSpot(options) === null) {
    body.push(note(txt.target.none));
  } else {
    body.push(note(txt.target.pick));
  }
  body.push(follow);
  return { kind: 'target', head, body };
}

/**
 * `Follow with`: a chip for every wing that can follow this enemy unit with
 * its UAV (DESIGN.md 6.27). The chip of the wing that does, or will by order,
 * is pressed: another tap ends it. `null` if no wing can.
 */
function followRow(c: GameController, enemyId: number): Child {
  const chips: Child[] = [];
  for (const u of c.view.units) {
    if (u.kind !== 'recon') continue;
    const now = followedBy(u);
    const on = now?.enemyId === enemyId;
    const start: Action = { type: 'followEnemy', unitId: u.id, enemyId };
    if (!on && c.check(start) !== null) continue;
    const stop: Action = {
      type: now?.ordered === true ? 'cancelUavOrder' : 'toggleMissionHold',
      unitId: u.id,
    };
    chips.push(
      button(c.name(u.id), {
        key: `follow-${u.id}`,
        class: 'spotchip',
        pressed: on,
        onClick: () => c.dispatch(on ? stop : start),
      }),
    );
  }
  if (chips.length === 0) return null;
  return h(
    'div',
    { class: 'followrow', attrs: { role: 'group', 'aria-label': txt.target.followWith } },
    h('span', { class: 'lbl' }, icon('eye', 18), txt.target.followWith),
    h('div', { class: 'spotchips' }, chips),
  );
}

/**
 * Label of a spot chip: `FPV 4 · 75% · 3` (drones left), `FPV 4 · used`, or
 * `Outpost 2 · 75% · surprise`.
 */
export function spotChipText(name: string, o: SpotOption): string {
  if (o.used || o.chance === null) return txt.target.used(name);
  return `${name} · ${pct(o.chance)} · ${o.surprise ? txt.target.surprise : o.stock}`;
}

/** The (i) popover of an enemy unit: its name and what it does. */
function enemyInfo(c: GameController, e: EnemyView): [string, string] {
  const v = c.view;
  const name = enemyKindName(e.kind);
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
          info: [unitKindName(other.kind), unitDescription(other.kind, c.view.rules)],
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
            title: i < 9 ? txt.aria.key(String(i + 1)) : undefined,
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
        t.jammed ? tag(txt.target.ew, 'ew') : null,
        h('b', { class: 'pct' }, pct(t.chance)),
      ),
    ),
  );
}

function fpvSheet(c: GameController, u: UnitOf<'fpv'>): SheetContent {
  const v = c.view;
  const fpv = v.rules.units.fpv;
  const name = c.name(u.id);
  const info: [string, string] = [txt.names.unit.fpv, unitRules(v, 'strike', 'fpv')];
  const launched = u.launches >= fpv.launchesPerTurn;
  const targets = v.phase === 'wave' ? c.strikeTargets(u.id) : [];
  const streak = streakStatusText(u, v.rules);
  const ready = readinessText(c, u);
  const body: Child[] = [];
  if (targets.length > 0) {
    body.push(sectionLabel(txt.fpv.targets(targets.length)), targetList(c, u.id, targets));
  } else if (v.phase === 'wave') {
    body.push(
      note(
        notReady(u)
          ? txt.fpv.notReady
          : u.stock <= 0
            ? txt.fpv.empty
            : launched
              ? txt.fpv.launched
              : txt.fpv.noTarget,
      ),
    );
  }
  if (v.phase === 'wave') {
    const search = button(txt.fpv.search, {
      key: 'scout',
      tier: 'secondary',
      icon: 'search',
      sub: txt.fpv.searchSub,
      disabledReason: c.reasonText({ type: 'scout', unitId: u.id, hex: u.hex }),
      onClick: () => {
        c.beginScout(u.id);
      },
    });
    body.push(
      h('div', { class: 'btnrow' }, notReady(u) ? null : search, moveButtons(c, u)),
      truckNote(c, u),
    );
  }
  body.push(supplyLine(c, u, u.stock, fpv.maxStock));
  if (streak !== null)
    body.push(h('p', { class: 'line' }, u.streakBonus > 0 ? status(streak, 'good') : streak));
  body.push(rankLines(v, u));
  body.push(priorityToggle(c, u));
  return {
    kind: 'fpv',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: name,
      frag: ready ?? txt.fpv.frag(u.stock, fpv.maxStock, terrainAt(v, u.hex)),
      info,
      close: closer(c),
    }),
    body,
  };
}

/**
 * Move orders during a wave (DESIGN.md 6.31): Move, or Change destination for
 * a unit with an order or on its way, and Cancel order until it begins.
 */
function moveButtons(c: GameController, u: UnitView): Child[] {
  if (u.deploy === 'diggingIn') return [];
  const probe = c.view.buildable[0] ?? c.view.warehouse;
  const canMove = c.legalActions().some((a) => a.type === 'moveUnit' && a.unitId === u.id);
  return [
    button(u.destination === null ? txt.plan.move : txt.plan.changeDestination, {
      key: 'move-unit',
      icon: 'move',
      disabledReason: canMove
        ? null
        : (c.reasonText({ type: 'moveUnit', unitId: u.id, hex: probe }) ??
          txt.explain.noFreeHexMove),
      onClick: () => {
        c.beginMove(u.id);
      },
    }),
    orderPending(u)
      ? button(txt.plan.cancel, {
          key: 'cancel-unit-order',
          icon: 'cancel',
          onClick: () => c.dispatch({ type: 'cancelUnitOrder', unitId: u.id }),
        })
      : null,
  ];
}

/** The truck on its way to a unit that is about to leave turns back. */
function truckNote(c: GameController, u: UnitView): Child {
  if (!orderPending(u) || u.servedBy === null) return null;
  return note(txt.plan.truckBack(c.name(u.servedBy)));
}

/** `Point 2 of 4` of a wing's mission, or `its area` for another hex. */
function pointName(u: ReconView, hex: HexIndex): string {
  const i = u.mission.indexOf(hex);
  return i < 0 ? txt.recon.itsArea : txt.recon.point(i + 1, u.mission.length);
}

/** What a wing's UAV is doing: the line under its name, with a small tag. */
interface WingStatus {
  readonly text: string;
  readonly tag: string | null;
  readonly tone: 'plain' | 'good' | 'warn';
}

/** What the UAV does now or next, by order or by its mission (DESIGN.md 6.3, 6.15). */
function wingStatus(c: GameController, u: ReconView): WingStatus {
  const v = c.view;
  const { plan, uav } = u;
  const planning = v.phase === 'planning';
  const next = planning ? txt.recon.waveStart : txt.recon.nextTurn;
  const status = (
    text: string,
    label: string | null = null,
    tone: WingStatus['tone'] = 'plain',
  ): WingStatus => ({ text, tag: label, tone });
  // Set off, travelling or digging in: when the wing is ready.
  const ready = readinessText(c, u);
  if (ready !== null) return status(ready);
  const target = followedBy(u);
  const followed = target === null ? '' : enemyKindName(target.enemyKind);
  if (u.order !== null) {
    const what = {
      launch: txt.recon.launchOrdered,
      mission: txt.recon.launchOrdered,
      retask: txt.recon.spotOrdered,
      follow: txt.recon.followOrdered(followed),
      recall: txt.recon.recallOrdered,
    }[u.order.kind];
    return status(what, next, 'warn');
  }
  if (lastFlightTurn(uav, v.phase)) return status(txt.recon.toRecharge, txt.recon.lastTurn, 'warn');
  switch (plan.kind) {
    case 'launch':
      return status(txt.recon.launchesTo(pointName(u, plan.hex)), next, 'good');
    case 'await':
      return status(txt.recon.ready, txt.recon.waits, 'warn');
    case 'move':
      return status(txt.recon.fliesTo(pointName(u, plan.hex)), next);
    case 'stay':
      return status(txt.recon.staysPoint);
    case 'follow':
      return plan.lost
        ? status(txt.recon.searches(followed), txt.recon.targetLost, 'warn')
        : status(txt.recon.follows(followed));
    case 'paused':
      return status(txt.recon.staysSpot, txt.recon.paused, 'warn');
    case 'none':
      break;
  }
  switch (uav.status) {
    case 'ready':
      return u.mission.length === 0
        ? status(txt.recon.ready, txt.recon.noMission, 'warn')
        : status(txt.recon.ready);
    case 'flying':
      return status(txt.recon.inAir);
    case 'recharging':
      return status(txt.recon.recharging);
    case 'lost':
      if (u.supplyWait) return status(txt.recon.down, txt.recon.waitsSupply, 'warn');
      return status(txt.recon.down, uav.ordered ? txt.recon.ordered : null);
  }
}

/** The status line under a wing's name: {@link wingStatus} with its tag. */
function wingFrag(c: GameController, u: ReconView): Child[] {
  const now = wingStatus(c, u);
  return [now.text, now.tag === null ? null : tag(now.tag, now.tone)];
}

/** A hint on the first mission, or when a wing still on its way will launch. */
function missionHint(c: GameController, u: ReconView): Child {
  if (u.mission.length === 0) {
    return u.uav.status === 'ready' && u.destination !== c.view.warehouse
      ? note(txt.recon.hintPoints)
      : null;
  }
  if (!notReady(u) && u.destination === null) return null;
  return note(u.autoLaunch ? txt.recon.hintAuto : txt.recon.hintWait);
}

/** Points a move left out of the wing's range: the UAV skips them. */
function outOfRangeLine(v: PlayerView, u: ReconView): Child {
  const reach = new Set(uavReach(v, u));
  const out = u.mission.filter((hex) => !reach.has(hex)).length;
  return out === 0 ? null : note(txt.recon.skipped(out, u.mission.length));
}

/** The UAV will be in range of a spotted AA team: the player decides (DESIGN.md 6.15). */
function dangerLine(v: PlayerView, u: ReconView): Child {
  const hex = nextArea(u);
  const aa = hex === null ? null : aaThreatAt(v, hex);
  if (aa === null) return null;
  const chance = chanceAgainst(v.rules, u.rank, aa);
  const stays = u.uav.status === 'flying' && u.uav.center === hex;
  return h(
    'p',
    { class: 'aawarn', attrs: { role: 'note' } },
    icon('warn', 16),
    stays ? txt.recon.dangerNow(chance) : txt.recon.dangerNext(chance),
  );
}

/** One bar per turn, the first `n` of `total` lit. */
function turnBar(n: number, total: number, tone: 'flight' | 'last' | 'charge'): HTMLElement {
  return h(
    'span',
    {
      class: `turnbar ${tone}`,
      attrs: {
        role: 'progressbar',
        'aria-valuemin': 0,
        'aria-valuemax': total,
        'aria-valuenow': n,
      },
    },
    Array.from({ length: total }, (_, k) => h('i', { class: k < n ? 'full' : '' })),
  );
}

/**
 * The UAV's battery: turns left in the air and when it would be ready again
 * after a recall, or how far it has recharged.
 */
function batteryRow(c: GameController, u: ReconView): Child {
  const v = c.view;
  const { uav } = u;
  const recon = v.rules.units.recon;
  if (uav.status === 'recharging') {
    const r = rechargeProgress(uav.turnsLeft, recon.rechargeTurns);
    return h(
      'div',
      { class: 'battery' },
      turnBar(r.step, r.total, 'charge'),
      h(
        'span',
        { class: 'btxt' },
        icon('battery', 18),
        rechargeText(r.step, r.total, uav.turnsLeft, v),
      ),
    );
  }
  if (uav.status !== 'flying') return null;
  const last = lastFlightTurn(uav, v.phase);
  return h(
    'div',
    { class: 'battery' },
    turnBar(uav.turnsLeft, recon.flightTurns, last ? 'last' : 'flight'),
    h(
      'span',
      { class: 'btxt' },
      icon('battery', 18),
      txt.recon.turnsLeft(uav.turnsLeft, recon.flightTurns),
      last
        ? null
        : h(
            'span',
            { class: 'bnote' },
            txt.recon.recallReady(recallRechargeTurns(recon, uav.turnsLeft)),
          ),
    ),
  );
}

/**
 * Recon wing orders and its mission (DESIGN.md 6.3, 6.15), in a wave and in
 * planning. `more` are the wing's other buttons, in the same grid.
 */
function reconOrders(c: GameController, u: ReconView, more: readonly Child[] = []): Child[] {
  const v = c.view;
  const { uav, order, plan } = u;
  const recon = v.rules.units.recon;
  const act = (type: 'launchMission' | 'toggleMissionHold' | 'cancelUavOrder'): Action => ({
    type,
    unitId: u.id,
  });
  const btns: Child[] = [];
  const hasMission = u.mission.length > 0;
  // First the one button for what the UAV waits for, or to change its next step.
  if (c.check(act('launchMission')) === null) {
    btns.push(
      button(txt.recon.launch, {
        key: 'launch-mission',
        tier: 'primary',
        icon: 'play',
        onClick: () => c.dispatch(act('launchMission')),
      }),
    );
  } else if (plan.kind === 'follow' || plan.kind === 'paused') {
    // Following is what the UAV should do now: ending it is not the main button.
    btns.push(
      button(hasMission ? txt.recon.resume : txt.recon.stopFollow, {
        key: 'resume-mission',
        tier: plan.kind === 'paused' ? 'primary' : 'secondary',
        icon: hasMission ? 'play' : 'pause',
        onClick: () => c.dispatch(act('toggleMissionHold')),
      }),
    );
  } else if (plan.kind === 'move') {
    btns.push(
      button(txt.recon.stay, {
        key: 'stay-here',
        icon: 'pause',
        onClick: () => c.dispatch(act('toggleMissionHold')),
      }),
    );
  }
  if (order !== null) {
    btns.push(
      button(txt.recon.cancel, {
        key: 'cancel-order',
        icon: 'cancel',
        onClick: () => c.dispatch(act('cancelUavOrder')),
      }),
    );
  }
  if (uav.status === 'flying') {
    btns.push(
      button(txt.recon.goTo, {
        key: 'retask',
        icon: 'target',
        disabledReason: c.legalActions().some((a) => a.type === 'retaskUav' && a.unitId === u.id)
          ? null
          : c.reasonText({ type: 'retaskUav', unitId: u.id, hex: u.hex }),
        onClick: () => {
          c.beginAim(u.id);
        },
      }),
    );
  }
  btns.push(
    button(hasMission ? txt.recon.edit : txt.recon.plan, {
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
    const saved = recon.rechargeTurns - recallRechargeTurns(recon, uav.turnsLeft);
    btns.push(
      button(txt.recon.recall, {
        key: 'recall-uav',
        tier: 'quiet',
        icon: 'recall',
        sub: saved > 0 ? txt.recon.recallSaves(saved) : null,
        disabledReason: c.reasonText({ type: 'recallUav', unitId: u.id }),
        onClick: () => c.dispatch({ type: 'recallUav', unitId: u.id }),
      }),
    );
  }
  return [
    batteryRow(c, u),
    missionHint(c, u),
    outOfRangeLine(v, u),
    dangerLine(v, u),
    h('div', { class: 'btngrid' }, btns, more),
  ];
}

/**
 * The mission's two settings (what the UAV does on contact, and whether a
 * ready one launches by itself), then what happens when it is shot down: a
 * new one is always ordered (DESIGN.md 6.15).
 */
function wingSettings(c: GameController, u: ReconView): HTMLElement {
  return h(
    'div',
    { class: 'setblock' },
    u.mission.length === 0
      ? null
      : [
          choice(
            txt.recon.onContact,
            [
              { key: 'contact-watch', label: txt.recon.follow, icon: 'eye', on: u.watchContacts },
              { key: 'contact-fly', label: txt.recon.through, icon: 'plane', on: !u.watchContacts },
            ],
            () => c.dispatch({ type: 'toggleWatchContacts', unitId: u.id }),
          ),
          choice(
            txt.recon.whenReady,
            [
              { key: 'launch-auto', label: txt.recon.auto, icon: 'loop', on: u.autoLaunch },
              { key: 'launch-hand', label: txt.recon.wait, icon: 'hand', on: !u.autoLaunch },
            ],
            () => c.dispatch({ type: 'toggleAutoLaunch', unitId: u.id }),
          ),
        ],
    note(replacementText(c, u)),
    u.uav.status === 'lost' ? priorityToggle(c, u) : null,
  );
}

/** What happens to a lost UAV, before and after the loss. */
function replacementText(c: GameController, u: ReconView): string {
  const { rules, phase } = c.view;
  const cost = rules.units.recon.replacementCrates * rules.logistics.crateCost;
  if (u.uav.status !== 'lost') return txt.recon.ifLost(cost);
  if (u.supplyWait) return txt.recon.newWaits(cost);
  return u.uav.ordered ? txt.recon.newOnTruck : txt.recon.newOrdered(phase === 'planning', cost);
}

function reconSheet(c: GameController, u: ReconView): SheetContent {
  return {
    kind: 'recon',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: c.name(u.id),
      frag: wingFrag(c, u),
      stacked: true,
      info: [txt.names.unit.recon, unitRules(c.view, 'recon', 'recon')],
      close: closer(c),
    }),
    body: [
      ...reconOrders(c, u, moveButtons(c, u)),
      truckNote(c, u),
      rankLines(c.view, u),
      wingSettings(c, u),
    ],
  };
}

function holdToggle(c: GameController, u: UnitOf<'outpost'>): HTMLButtonElement {
  return toggle(txt.outpost.holdFire, u.holdFire, {
    key: 'hold',
    sub: u.revealed
      ? txt.outpost.holdRevealed
      : u.holdFire
        ? txt.outpost.holdOn
        : txt.outpost.holdOff,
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
        ` ${u.hp}/${op.maxHp} · ${u.revealed ? txt.outpost.revealed : txt.outpost.hidden} · ${terrainAt(v, u.hex)}`,
      ],
      info: [txt.names.unit.outpost, unitRules(v, 'outpost', 'outpost')],
      close: closer(c),
    }),
    body: [
      notReady(u) ? note(txt.outpost.notReady) : null,
      u.revealed ? h('p', { class: 'line bad' }, status(txt.outpost.isRevealed, 'bad')) : null,
      targets.length > 0
        ? [sectionLabel(txt.outpost.surprise), targetList(c, u.id, targets)]
        : null,
      holdToggle(c, u),
      h('div', { class: 'btngrid' }, moveButtons(c, u)),
      rankLines(v, u),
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
  else
    moveTag = reserve
      ? txt.timing.free
      : [txt.timing.pack, txt.timing.travelUnknown, txt.timing.digIn].join(' · ');
  rows.push(
    optionRow({
      key: 'move-unit',
      icon: icon(reserve ? 'edit' : 'move', 18),
      label: reserve
        ? txt.plan.changeHex
        : u.destination !== null && !home
          ? txt.plan.changeDestination
          : txt.plan.move,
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
        label: txt.plan.cancel,
        tag: reserve ? txt.timing.freeBack(cost) : txt.timing.free,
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
        label: txt.plan.return,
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
  if (u.kind === 'recon') extras.push(...reconOrders(c, u), wingSettings(c, u));
  const status = readinessText(c, u) ?? txt.plan.ready(terrainAt(v, u.hex));
  return {
    kind: 'planning-unit',
    head: sheetHead({
      glyph: unitGlyph(u),
      title: c.name(u.id),
      frag: u.kind === 'recon' ? wingFrag(c, u) : status,
      stacked: u.kind === 'recon',
      info: [
        unitKindName(u.kind),
        `${unitDescription(u.kind, v.rules)} ${ruleText('deploy', v.rules)}`,
      ],
      close: closer(c),
    }),
    body: [
      home ? null : siteLine(v, u.kind, u.destination ?? u.hex),
      h('div', { class: 'orows' }, rows),
      ...extras,
      rankLines(v, u),
    ],
  };
}

// ---------------------------------------------------------------------------
// Trucks, the warehouse and plain hexes
// ---------------------------------------------------------------------------

/** One-line route summary of a truck: `4 hexes · arrives in 2 turns`. */
export function truckEta(c: GameController, t: TruckView): string | null {
  if (t.status === 'idle') return null;
  if (t.route === null) return txt.trucks.noSafeRoute;
  const turns = truckTravelTurns(c.view, t.route);
  if (turns === null) return txt.trucks.route(t.route.length);
  return txt.trucks.eta(t.route.length, turns, t.status === 'outbound');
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
      info: [txt.trucks.title, ruleText('trucks', v.rules)],
      close: closer(c),
    }),
    body: [
      h(
        'p',
        { class: 'line' },
        h(
          'span',
          {
            class: 'crates',
            attrs: { role: 'img', 'aria-label': txt.trucks.cargoOf(t.cargo, cap) },
          },
          Array.from({ length: cap }, (_, i) =>
            h('i', { class: `crate${i < t.cargo ? ' full' : ''}` }),
          ),
        ),
        h('span', null, `${txt.trucks.cargo(t.cargo)}${eta ? ` · ${eta}` : ''}`),
      ),
      h(
        'div',
        { class: 'btnrow' },
        t.status === 'outbound'
          ? button(txt.trucks.recall, {
              key: `recall-truck-${t.id}`,
              tier: 'quiet',
              icon: 'recall',
              disabledReason: c.reasonText({ type: 'recallTruck', truckId: t.id }),
              onClick: () => c.dispatch({ type: 'recallTruck', truckId: t.id }),
            })
          : null,
        button(txt.trucks.all, {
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
  const eco = v.rules.economy;
  return {
    kind: 'warehouse',
    head: sheetHead({
      glyph: miniTile('warehouse', 28),
      title: txt.names.warehouse,
      frag: txt.warehouse.frag(v.warehouseHits, v.warehouseMaxHits, v.income),
      info: [txt.names.warehouse, ruleText('warehouse', v.rules)],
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
          txt.warehouse.supply(v.supply, v.supplyCap, eco.restock ? null : eco.waveBonus),
        ),
      ),
      h(
        'div',
        { class: 'btnrow' },
        button(txt.warehouse.trucks(v.fleet.idle, v.fleet.trucks), {
          key: 'open-trucks',
          icon: 'truck',
          onClick: () => {
            c.togglePanel('trucks');
          },
        }),
        v.phase === 'wave'
          ? button(txt.dock.unitsInfo, {
              key: 'open-units',
              icon: 'plus',
              onClick: () => {
                c.togglePanel('units');
              },
            })
          : null,
      ),
    ],
  };
}

function hexSheet(c: GameController, hex: number): SheetContent {
  const v = c.view;
  const lines: Child[] = [effectList(terrainEffects(v, hex))];
  const cov = v.coverage[hex] ?? 0;
  lines.push(
    h(
      'p',
      { class: 'line' },
      [txt.hex.unseen, txt.hex.byGround, txt.hex.byUav, txt.hex.bySearch][cov],
    ),
  );
  const danger = v.danger[hex] ?? 0;
  if (danger > 0.05) lines.push(h('p', { class: 'line' }, txt.hex.memory(danger.toFixed(1))));
  if (c.kindsInPlay.has('sapper') && v.recentTruckHexes.includes(hex)) {
    lines.push(h('p', { class: 'line warn' }, status(txt.hex.sapperRisk, 'warn')));
  }
  for (const m of v.lastSeen.filter((x) => x.hex === hex)) {
    lines.push(h('p', { class: 'line' }, txt.hex.lastSeen(enemyKindName(m.enemyKind), m.age)));
  }
  if (v.phase === 'planning') {
    lines.push(
      h(
        'p',
        { class: 'line' },
        v.buildable.includes(hex)
          ? status(txt.hex.buildable, 'good')
          : status(txt.hex.notBuildable, 'bad'),
      ),
    );
  }
  return {
    kind: 'hex',
    head: sheetHead({
      title: terrainAt(v, hex),
      close: closer(c),
    }),
    body: lines,
  };
}
