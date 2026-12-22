/**
 * Overlays above the map:
 *
 * - The `Area cleared` card (docs/UI.md section 3): when a wave is cleared,
 *   a centred card styled unlike the regular sheets (a parchment-tinted
 *   header band in a brass double hairline frame) with the rewards from the
 *   wave-clear events and a stats line, then the next wave's intel (count,
 *   approach sides, NEW kinds with their role, known kinds), and the buttons
 *   `Field log` and `Plan wave N`. A new game opens the same card as the
 *   first wave's brief (`WAVE 1 BRIEF`).
 * - The game-over overlay: result, statistics and New game.
 *
 * @module
 */
import type { GameController, WaveReport } from '../controller.ts';
import {
  capitalize,
  enemyKindName,
  enemyLetter,
  enemyRole,
  outcomeSummary,
  outcomeTitle,
  plural,
  sectorName,
  statLines,
} from '../text.ts';
import { h, type Child } from './dom.ts';
import { miniDiamond } from './icons.ts';
import { button } from './widgets.ts';

/** Renders the overlay content (empty while the game runs). */
export function renderOverlay(c: GameController): Child[] {
  const v = c.view;
  if (v.phase !== 'over') return [];
  return [
    h(
      'div',
      {
        class: `overbox ${v.outcome ?? ''}`,
        attrs: { role: 'dialog', 'aria-labelledby': 'over-title' },
      },
      h('h2', { attrs: { id: 'over-title' } }, outcomeTitle(v.outcome)),
      h('p', null, outcomeSummary(v)),
      h(
        'dl',
        { class: 'stats' },
        statLines(v.stats).map(([k, val]) => [h('dt', null, k), h('dd', null, val)]),
      ),
      h(
        'div',
        { class: 'btnrow' },
        button('Field log', {
          key: 'over-log',
          icon: 'list',
          onClick: () => {
            c.togglePanel('log');
          },
        }),
        button('New game', {
          key: 'new-game-overlay',
          tier: 'primary',
          icon: 'plus',
          onClick: () => {
            c.togglePanel('newGame');
          },
        }),
      ),
    ),
  ];
}

/** The reward pills of a cleared wave (only the ones that happened, supply first). */
export function rewardPills(r: WaveReport): string[] {
  const out: string[] = [];
  if (r.bonus > 0) out.push(`+${r.bonus} supply`);
  if (r.drones > 0) out.push(`+${plural(r.drones, 'drone')} restocked`);
  if (r.healed > 0) out.push(`${plural(r.healed, 'outpost')} healed`);
  if (r.trucksBack > 0) out.push(`${plural(r.trucksBack, 'truck')} back`);
  if (r.uavsReady > 0) out.push(`${plural(r.uavsReady, 'UAV')} ready`);
  return out;
}

/** The stats line of a cleared wave, or `null` when the client did not see it start. */
export function reportStats(r: WaveReport): string | null {
  if (r.stopped === null || r.losses === null) return null;
  return `Enemy units stopped: ${r.stopped} · Your losses: ${r.losses}`;
}

/** The `Area cleared` card, or the first wave's brief (shown while the panel is `brief`). */
export function renderBriefCard(c: GameController): Child[] {
  const v = c.view;
  if (c.panel !== 'brief' || v.phase !== 'planning') return [];
  const r = c.report;
  const wave = v.wave;
  const it = v.intel;
  const fresh = new Set<string>(c.newKinds);
  const known = it.kinds.filter((k) => !fresh.has(k));
  const title = r ? `AREA CLEARED · WAVE ${r.wave}` : `WAVE ${wave} BRIEF`;
  const stats = r ? reportStats(r) : null;
  return [
    h(
      'div',
      {
        class: `briefcard${r ? ' cleared' : ''}`,
        attrs: { role: 'dialog', 'aria-labelledby': 'brief-title', 'data-testid': 'brief-card' },
      },
      h(
        'header',
        { class: 'bc-head' },
        h('h2', { attrs: { id: 'brief-title' } }, title),
        r ? null : h('small', null, `of ${v.totalWaves} · plan your defence`),
      ),
      h(
        'div',
        { class: 'bc-body' },
        r
          ? [
              h(
                'ul',
                { class: 'bc-rewards', attrs: { 'aria-label': 'Rewards' } },
                rewardPills(r).map((p) => h('li', null, p)),
              ),
              stats ? h('p', { class: 'bc-stats' }, stats) : null,
              h('hr', { class: 'bc-rule' }),
            ]
          : null,
        h('div', { class: 'bc-label' }, `Wave ${wave} intel`),
        h(
          'p',
          { class: 'bc-count' },
          h('b', null, `~${plural(it.estimatedCount, 'enemy unit')}`),
          it.sectors.length > 0 ? h('span', { class: 'mute' }, ' likely from') : null,
        ),
        it.sectors.length > 0
          ? h(
              'ul',
              { class: 'bc-sides', attrs: { 'aria-label': 'Likely approach sides' } },
              it.sectors.map((s) => h('li', null, capitalize(sectorName(s)))),
            )
          : null,
        it.kinds
          .filter((k) => fresh.has(k))
          .map((k) =>
            h(
              'div',
              { class: 'bc-new' },
              miniDiamond(enemyLetter(k, v.rules), 24),
              h(
                'span',
                { class: 'ktxt' },
                h('b', null, enemyKindName(k, v.rules)),
                h('small', null, enemyRole(k) ?? ''),
              ),
              h('span', { class: 'newtag' }, 'NEW'),
            ),
          ),
        known.length > 0
          ? h(
              'p',
              { class: 'bc-known' },
              h('span', { class: 'mute' }, 'Known: '),
              known.map((k) =>
                h(
                  'span',
                  { class: 'kk' },
                  miniDiamond(enemyLetter(k, v.rules), 18),
                  enemyKindName(k, v.rules),
                ),
              ),
            )
          : null,
        h(
          'div',
          { class: 'btnrow' },
          button('Field log', {
            key: 'brief-log',
            icon: 'list',
            onClick: () => {
              c.togglePanel('log');
            },
          }),
          button(`Plan wave ${wave}`, {
            key: 'plan-wave',
            tier: 'primary',
            icon: 'chevRight',
            onClick: () => {
              c.closePanel();
            },
          }),
        ),
      ),
    ),
  ];
}
