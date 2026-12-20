/**
 * The action card: during planning the wave intel, build buttons, Buy truck,
 * the Enemy memory toggle and Start wave; during a wave the visible and
 * still-arriving enemy counts, Buy truck, the Enemy memory and Sapper risk
 * toggles and End turn; after the game the result and New game.
 *
 * Buttons are enabled from the engine (`legalActions` / `checkAction`) and
 * disabled ones carry the engine's reject reason.
 *
 * @module
 */
import type { UnitKind } from '../../core/index.ts';
import { UNIT_KINDS } from '../../core/index.ts';
import type { GameController } from '../controller.ts';
import {
  enemyKindName,
  listOr,
  outcomeSummary,
  outcomeTitle,
  plural,
  sectorName,
  shortUnitName,
} from '../text.ts';
import { h, type Child } from './dom.ts';
import { actions, button, note } from './widgets.ts';

/** Callbacks the card needs from the app shell. */
export interface ActionCardHooks {
  /** Scrolls the map into view after entering a map-tap mode. */
  readonly revealMap: () => void;
}

function buyTruckButton(c: GameController): HTMLButtonElement {
  const v = c.view;
  const full = v.fleet.trucks + v.fleet.onOrder >= v.fleet.max;
  return button('Buy truck', {
    key: 'buy-truck',
    sub: full ? `fleet ${v.fleet.max}/${v.fleet.max}` : `${v.fleet.truckCost} supply`,
    disabledReason: c.reasonText({ type: 'buyTruck' }),
    onClick: () => c.dispatch({ type: 'buyTruck' }),
  });
}

function memoryToggle(c: GameController): HTMLButtonElement {
  return button('Enemy memory', {
    key: 'memory',
    size: 'sm',
    pressed: c.showMemory,
    onClick: () => {
      c.toggleMemory();
    },
  });
}

function sapperRiskToggle(c: GameController): HTMLButtonElement {
  return button('Sapper risk', {
    key: 'sapper-risk',
    size: 'sm',
    pressed: c.showSapperRisk,
    onClick: () => {
      c.toggleSapperRisk();
    },
  });
}

function buildButtons(c: GameController, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  const legal = c.legalActions();
  const reasons: string[] = [];
  let poor = 0;
  let cheapest = Infinity;
  const buttons = UNIT_KINDS.map((kind: UnitKind) => {
    const cost = (v.rules.units as unknown as Record<string, { cost: number }>)[kind]?.cost ?? 0;
    cheapest = Math.min(cheapest, cost);
    const can = legal.some((a) => a.type === 'place' && a.unit === kind);
    const probe = { type: 'place', unit: kind, hex: v.buildable[0] ?? v.warehouse } as const;
    const reason = can ? null : (c.reasonText(probe) ?? 'No free hex to build on.');
    if (reason) reasons.push(reason);
    if (!can && c.check(probe) === 'notEnoughSupply') poor++;
    const active = c.mode.kind === 'build' && c.mode.unit === kind;
    return button(shortUnitName(kind, v.rules), {
      key: `build-${kind}`,
      sub: `${cost} supply`,
      pressed: active,
      disabledReason: reason,
      onClick: () => {
        c.beginBuild(kind);
        if (c.mode.kind === 'build') hooks.revealMap();
      },
    });
  });
  let blocked: string | null = null;
  if (poor === UNIT_KINDS.length) {
    blocked = `Not enough supply: the cheapest unit costs ${cheapest}. Income arrives each turn.`;
  } else if (reasons.length === UNIT_KINDS.length) {
    blocked = reasons[0] ?? null;
  }
  return [h('div', { class: 'build' }, buttons), blocked !== null ? note(blocked) : null];
}

/** Renders the action card. */
export function renderActionCard(c: GameController, hooks: ActionCardHooks): Child[] {
  const v = c.view;
  if (v.phase === 'over') {
    return [
      h('h2', null, outcomeTitle(v.outcome)),
      note(outcomeSummary(v)),
      button('New game', {
        key: 'new-game-over',
        variant: 'primary',
        size: 'big',
        onClick: () => {
          c.newGame();
        },
      }),
    ];
  }
  if (v.phase === 'planning') {
    const it = v.intel;
    const kinds = it.kinds.map((k) => enemyKindName(k, v.rules)).join(', ');
    const sectors = listOr(it.sectors.map(sectorName));
    return [
      h('h2', null, `Wave ${v.wave} intel`),
      h('p', null, `About ${plural(it.estimatedCount, 'enemy', 'enemies')}. Signals: ${kinds}.`),
      h(
        'p',
        null,
        'Likely approach: ',
        h('b', null, sectors),
        h('span', { class: 'mute' }, ' (red edges on the map).'),
      ),
      buildButtons(c, hooks),
      actions(buyTruckButton(c), memoryToggle(c)),
      button(`Start wave ${v.wave}`, {
        key: 'start-wave',
        variant: 'primary',
        size: 'big',
        disabledReason: c.reasonText({ type: 'startWave' }),
        onClick: () => c.dispatch({ type: 'startWave' }),
      }),
    ];
  }
  const seen = v.enemies.length;
  return [
    h('h2', null, `Wave ${v.wave} · turn ${v.turn}`),
    note(`${plural(seen, 'enemy', 'enemies')} spotted · ${v.enemiesToArrive} more still to arrive`),
    actions(buyTruckButton(c), memoryToggle(c), sapperRiskToggle(c)),
    button('End turn', {
      key: 'end-turn',
      variant: 'primary',
      size: 'big',
      disabledReason: c.reasonText({ type: 'endTurn' }),
      onClick: () => c.dispatch({ type: 'endTurn' }),
    }),
  ];
}
