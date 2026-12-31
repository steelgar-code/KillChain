/**
 * Overlays above the map:
 *
 * - The `Area cleared` card (docs/UI.md section 3): when a wave is cleared,
 *   a centred card styled unlike the regular sheets (a parchment-tinted
 *   header band in a brass double hairline frame) with the rewards from the
 *   wave-clear events and a stats line, then the next wave's intel (count,
 *   approach sides, NEW kinds with their picture, known kinds), and the buttons
 *   `Field log` and `Plan wave N`.
 * - The briefing a new game opens with (`briefing.ts`).
 * - The game-over overlay: result, statistics and New game; after a win on
 *   Hard also the question whether to go on in Survival (DESIGN.md 6.29).
 *
 * @module
 */
import type { GameController, WaveReport } from '../controller.ts';
import { enemyText } from '../glossary.ts';
import { txt } from '../i18n/index.ts';
import {
  capitalize,
  enemyKindName,
  enemyLetter,
  outcomeSummary,
  outcomeTitle,
  sectorName,
  statLines,
} from '../text.ts';
import { h, type Child } from './dom.ts';
import { newGameBriefing } from './briefing.ts';
import { miniDiamond } from './icons.ts';
import { enemyPicture } from './piece-picture.ts';
import { button, planLine, rich } from './widgets.ts';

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
      v.canContinue
        ? h(
            'div',
            { class: 'goon' },
            h('h3', null, txt.over.goOn),
            h('p', null, txt.over.goOnText(v.wave + 1)),
            button(txt.over.goOnYes, {
              key: 'go-on',
              tier: 'primary',
              class: 'big',
              icon: 'play',
              onClick: () => {
                c.continueSurvival();
              },
            }),
          )
        : null,
      h(
        'div',
        { class: 'btnrow' },
        button(txt.over.log, {
          key: 'over-log',
          icon: 'list',
          onClick: () => {
            c.togglePanel('log');
          },
        }),
        button(txt.over.newGame, {
          key: 'new-game-overlay',
          tier: v.canContinue ? 'secondary' : 'primary',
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
  const { reward } = txt.wave;
  const out: string[] = [];
  if (r.bonus > 0) out.push(reward.supply(r.bonus));
  if (r.drones > 0) out.push(reward.drones(r.drones, r.restockCost));
  if (r.healed > 0) out.push(reward.healed(r.healed));
  if (r.trucksBack > 0) out.push(reward.trucks(r.trucksBack));
  if (r.uavsReady > 0) out.push(reward.uavs(r.uavsReady));
  if (r.newUavs > 0) out.push(reward.newUavs(r.newUavs));
  if (r.repaired) out.push(reward.repaired);
  return out;
}

/** The stats line of a cleared wave, or `null` when the client did not see it start. */
export function reportStats(r: WaveReport): string | null {
  if (r.stopped === null || r.losses === null) return null;
  return txt.wave.stats(r.stopped, r.losses);
}

/** The `Area cleared` card, or the briefing of a new game (shown while the panel is `brief`). */
export function renderBriefCard(c: GameController): Child[] {
  const v = c.view;
  if (c.panel !== 'brief' || v.phase !== 'planning') return [];
  const r = c.report;
  if (r === null) return [newGameBriefing(c)];
  const wave = v.wave;
  const it = v.intel;
  const fresh = new Set<string>(c.newKinds);
  const known = it.kinds.filter((k) => !fresh.has(k));
  const stats = reportStats(r);
  return [
    h(
      'div',
      {
        class: 'briefcard',
        attrs: { role: 'dialog', 'aria-labelledby': 'brief-title', 'data-testid': 'brief-card' },
      },
      h(
        'header',
        { class: 'bc-head' },
        h('h2', { attrs: { id: 'brief-title' } }, txt.wave.cleared(r.wave)),
      ),
      h(
        'div',
        { class: 'bc-body', attrs: { 'data-scroll': true } },
        h(
          'section',
          { class: 'bc-part' },
          h(
            'ul',
            { class: 'bc-rewards', attrs: { 'aria-label': txt.wave.rewards } },
            rewardPills(r).map((p) => h('li', null, p)),
          ),
          stats ? h('p', { class: 'bc-stats' }, stats) : null,
        ),
        h('hr', { class: 'bc-rule' }),
        h(
          'section',
          { class: 'bc-part' },
          h('div', { class: 'bc-label' }, txt.wave.intel(wave)),
          h(
            'p',
            { class: 'bc-count' },
            h('b', null, txt.wave.aboutUnits(it.estimatedCount)),
            it.sectors.length > 0 ? h('span', { class: 'mute' }, ` ${txt.wave.likelyFrom}`) : null,
          ),
          it.sectors.length > 0
            ? h(
                'ul',
                { class: 'bc-sides', attrs: { 'aria-label': txt.wave.sides } },
                it.sectors.map((s) => h('li', null, capitalize(sectorName(s)))),
              )
            : null,
          planLine(v, 'bc-plan'),
          it.kinds
            .filter((k) => fresh.has(k))
            .map((k) =>
              h(
                'div',
                { class: 'bc-new' },
                enemyPicture(k),
                h(
                  'span',
                  { class: 'ktxt' },
                  h('b', null, enemyKindName(k)),
                  h('small', null, rich(enemyText(k, v.rules))),
                ),
                h('span', { class: 'newtag' }, txt.wave.new),
              ),
            ),
          known.length > 0
            ? h(
                'p',
                { class: 'bc-known' },
                h('span', { class: 'mute' }, `${txt.wave.known} `),
                known.map((k) =>
                  h('span', { class: 'kk' }, miniDiamond(enemyLetter(k), 18), enemyKindName(k)),
                ),
              )
            : null,
        ),
      ),
      h(
        'footer',
        { class: 'btnrow' },
        button(txt.over.log, {
          key: 'brief-log',
          icon: 'list',
          onClick: () => {
            c.togglePanel('log');
          },
        }),
        button(txt.wave.plan(wave), {
          key: 'plan-wave',
          tier: 'primary',
          icon: 'chevRight',
          onClick: () => {
            c.closePanel();
          },
        }),
      ),
    ),
  ];
}
