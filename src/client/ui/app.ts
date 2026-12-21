/**
 * The page shell: builds the static layout once and re-renders every panel
 * from the controller after each change.
 *
 * Layout (phone-first, one column in this order): header stats, map with its
 * hint line, action card, selection card, logistics card, field log, "How to
 * play" and the footer with the seed. From 900 px wide the map sits left and
 * the cards form a 380 px side panel (CSS grid in `styles.css`).
 *
 * @module
 */
import type { GameController } from '../controller.ts';
import { shortUnitName, unitName } from '../text.ts';
import { renderActionCard, type ActionCardHooks } from './action-card.ts';
import { h, renderInto, type Child } from './dom.ts';
import { renderStats } from './header.ts';
import { renderHelp } from './help.ts';
import { renderLog } from './log.ts';
import { renderLogisticsCard } from './logistics-card.ts';
import { renderOverlay } from './overlay.ts';
import { renderSelectionCard } from './selection-card.ts';
import { BLOCKED_EVENT, button } from './widgets.ts';

/** Handles of the mounted shell. */
export interface UiShell {
  /** The map canvas (the renderer draws here; input listens here). */
  readonly canvas: HTMLCanvasElement;
  /** The map's container (its width drives the map size). */
  readonly mapbox: HTMLElement;
  /** The header (its height limits the map on wide screens). */
  readonly header: HTMLElement;
  /** Re-renders every panel from the controller. */
  render(): void;
}

/** How long a notice stays, in ms. */
export const NOTICE_MS = 3500;

/** Builds the page inside `root` and keeps it in sync with the controller. */
export function mountUi(root: HTMLElement, c: GameController): UiShell {
  const stats = h('div', { class: 'stats', attrs: { 'aria-label': 'Game status' } });
  const header = h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'hd' },
      h(
        'div',
        { class: 'brand' },
        h('h1', null, 'Kill ', h('i', null, 'Chain')),
        h('p', { class: 'tag' }, 'Spot it, reach it, keep the drones coming.'),
      ),
      stats,
    ),
  );
  const canvas = h('canvas', {
    class: 'map',
    attrs: {
      role: 'img',
      'aria-label': 'Battle map. Tap a hex to select it; details appear in the panel.',
    },
  });
  const over = h('div', { class: 'over' });
  const mapbox = h('div', { class: 'mapbox' }, canvas, over);
  const hint = h('div', { class: 'hint', attrs: { 'aria-live': 'polite' } });
  const act = h('section', { class: 'card', attrs: { 'aria-label': 'Orders' } });
  const sel = h('section', { class: 'card', attrs: { 'aria-label': 'Selection' } });
  const fleet = h('section', { class: 'card', attrs: { 'aria-label': 'Logistics' } });
  const log = h('ol', { class: 'log', attrs: { role: 'log', 'aria-label': 'Field log' } });
  const help = h('section', { class: 'help' });
  const footer = h('footer', { class: 'foot' });

  const main = h(
    'main',
    { class: 'game' },
    h('section', { class: 'mapcol' }, mapbox, hint),
    h(
      'aside',
      { class: 'side' },
      act,
      sel,
      fleet,
      h('section', { class: 'card' }, h('h2', null, 'Field log'), log),
    ),
  );
  renderInto(root, header, main, help, footer);
  root.addEventListener(BLOCKED_EVENT, (ev) => {
    if (ev instanceof CustomEvent && typeof ev.detail === 'string') c.explain(ev.detail);
  });
  renderInto(help, renderHelp(c.view));

  const reducedMotion = (): boolean =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hooks: ActionCardHooks = {
    revealMap: () => {
      const r = mapbox.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight + 40) {
        mapbox.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    },
  };

  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let noticeShown = -1;
  let confirmNew = false;
  let confirmTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSeed = c.seed;

  const renderHint = (): Child[] => {
    const out: Child[] = [];
    const n = c.notice;
    if (n) {
      out.push(
        h(
          'p',
          { class: `notice ${n.tone}` },
          h('span', { attrs: { 'aria-hidden': 'true' } }, '! '),
          n.text,
        ),
      );
      if (n.id !== noticeShown) {
        noticeShown = n.id;
        if (noticeTimer) clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => {
          c.clearNotice(n.id);
        }, NOTICE_MS);
      }
    }
    const mode = c.mode;
    if (mode.kind !== 'none') {
      const v = c.view;
      let text: string;
      if (mode.kind === 'build') {
        const cost = (v.rules.units as unknown as Record<string, { cost: number }>)[mode.unit]
          ?.cost;
        const price = cost !== undefined ? ` (${cost} supply)` : '';
        text = `Tap a marked hex to place the ${shortUnitName(mode.unit, v.rules)}${price}.`;
      } else if (mode.kind === 'move') {
        const unit = v.units.find((u) => u.id === mode.unitId);
        const name = unit ? unitName(unit, v.rules) : 'the unit';
        text =
          unit?.deploy === 'reserve'
            ? `Tap a marked hex to place ${name} there instead (free).`
            : `Tap a marked hex to send ${name} there. It packs up when the wave starts.`;
      } else {
        const unit = v.units.find((u) => u.id === mode.unitId);
        const when = v.phase === 'planning' ? 'when the wave starts' : 'at End turn';
        text = `Tap a highlighted hex to plan where the UAV of ${unit ? unitName(unit, v.rules) : 'the recon wing'} goes (within ${v.rules.units.recon.uavRange} hexes). It moves ${when}.`;
      }
      out.push(
        h(
          'p',
          { class: 'mode' },
          h('span', null, text),
          button('Cancel', { key: 'cancel-mode', size: 'sm', onClick: () => c.cancelMode() }),
        ),
      );
    }
    return out;
  };

  const renderFooter = (): Child[] => [
    h('span', null, 'Seed ', h('code', { attrs: { 'data-testid': 'seed' } }, c.seed)),
    button(confirmNew ? 'Tap again to start over' : 'New game', {
      key: 'new-game',
      size: 'sm',
      variant: confirmNew ? 'danger' : 'plain',
      onClick: () => {
        if (confirmNew || c.view.phase === 'over') {
          confirmNew = false;
          if (confirmTimer) clearTimeout(confirmTimer);
          c.newGame();
          return;
        }
        confirmNew = true;
        confirmTimer = setTimeout(() => {
          confirmNew = false;
          render();
        }, 4000);
        render();
      },
    }),
    h('span', { class: 'mute' }, 'Progress is saved in this browser.'),
  ];

  const render = (): void => {
    const v = c.view;
    if (c.seed !== lastSeed) {
      lastSeed = c.seed;
      renderInto(help, renderHelp(v));
    }
    renderInto(stats, renderStats(v));
    renderInto(act, renderActionCard(c, hooks));
    renderInto(sel, renderSelectionCard(c, hooks));
    renderInto(fleet, renderLogisticsCard(c));
    renderInto(log, renderLog(c.log));
    renderInto(hint, renderHint());
    renderInto(over, renderOverlay(c));
    over.classList.toggle('show', v.phase === 'over');
    mapbox.classList.toggle('aiming', c.mode.kind !== 'none');
    renderInto(footer, renderFooter());
  };

  c.onChange(render);
  render();
  return { canvas, mapbox, header, render };
}
