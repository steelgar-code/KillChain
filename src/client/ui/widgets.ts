/**
 * Reusable widgets of the sheets and the chrome: buttons in the three tiers
 * of docs/UI.md section 6 (primary, secondary, quiet; STRIKE is the crimson
 * primary), toggles, pip rows, chips and the (i) rule button. Every widget
 * carries its meaning in text or shape as well as colour.
 *
 * @module
 */
import type { PlayerView } from '../../core/index.ts';
import { txt } from '../i18n/index.ts';
import { h, type Child } from './dom.ts';
import { icon, type IconName } from './icons.ts';

/** Button tiers (docs/UI.md section 6). */
export type Tier = 'primary' | 'strike' | 'secondary' | 'quiet';

/** Options of {@link button}. */
export interface ButtonOptions {
  /** Stable key for focus restoration. */
  readonly key: string;
  readonly onClick: () => void;
  /** Tier; default `secondary`. */
  readonly tier?: Tier;
  /** Extra CSS classes. */
  readonly class?: string;
  /** Icon before the label. */
  readonly icon?: IconName | undefined;
  /** When set, the button is disabled and this text explains why (tooltip). */
  readonly disabledReason?: string | null;
  /** Makes the button a toggle (`aria-pressed`). */
  readonly pressed?: boolean;
  /** Small second line under the label (e.g. a cost or timing tag). */
  readonly sub?: Child;
  /** Accessible label when the visible label is not enough. */
  readonly ariaLabel?: string;
  /** Keyboard shortcut shown in the tooltip (desktop), e.g. `Enter`. */
  readonly shortcut?: string;
}

/**
 * Name of the bubbling DOM event a disabled button fires when it is pressed;
 * `detail` is the reason. The app shell shows it as a notice, so the reason
 * is reachable on touch screens, where tooltips never appear.
 */
export const BLOCKED_EVENT = 'killchain-blocked';

/**
 * Name of the bubbling DOM event an (i) button fires; `detail` is an
 * {@link InfoDetail}. The app shell shows the text in a popover.
 */
export const INFO_EVENT = 'killchain-info';

/** What an (i) popover shows. */
export interface InfoDetail {
  readonly title: string;
  readonly text: string;
}

/**
 * A button. A disabled button stays focusable (`aria-disabled`, the
 * accessible pattern for "disabled with a reason"): pressing it fires
 * {@link BLOCKED_EVENT} with the reason instead of acting, and the reason is
 * also its tooltip.
 */
export function button(label: Child, o: ButtonOptions): HTMLButtonElement {
  const classes = ['btn', o.tier ?? 'secondary'];
  if (o.class) classes.push(o.class);
  if (o.pressed === true) classes.push('on');
  const reason = o.disabledReason ?? null;
  if (reason !== null) classes.push('off');
  const title = reason ?? (o.shortcut ? txt.aria.key(o.shortcut) : undefined);
  return h(
    'button',
    {
      class: classes.join(' '),
      key: o.key,
      attrs: {
        type: 'button',
        'aria-disabled': reason !== null ? 'true' : undefined,
        title,
        'aria-pressed': o.pressed === undefined ? undefined : String(o.pressed),
        'aria-label': o.ariaLabel,
        'aria-keyshortcuts': o.shortcut,
      },
      onClick: (ev) => {
        if (reason === null) {
          o.onClick();
        } else if (ev.currentTarget instanceof HTMLElement) {
          ev.currentTarget.dispatchEvent(
            new CustomEvent<string>(BLOCKED_EVENT, { bubbles: true, detail: reason }),
          );
        }
      },
    },
    o.icon ? icon(o.icon, 18) : null,
    h(
      'span',
      { class: 'txt' },
      h('span', { class: 'lbl' }, label),
      o.sub !== undefined && o.sub !== null && o.sub !== false ? h('small', null, o.sub) : null,
    ),
  );
}

/** The round red button for the one big action of the turn; `label` is read out, not shown. */
export function roundButton(
  key: string,
  label: string,
  content: readonly Child[],
  onClick: () => void,
): HTMLButtonElement {
  return h(
    'button',
    { class: 'roundbtn', key, attrs: { type: 'button', 'aria-label': label }, onClick },
    content,
  );
}

/** A square icon-only button (close, menu, map): 40 x 40 px touch target. */
export function iconButton(
  name: IconName,
  label: string,
  o: { key: string; onClick: () => void; pressed?: boolean; class?: string; shortcut?: string },
): HTMLButtonElement {
  return h(
    'button',
    {
      class: `ibtn${o.pressed === true ? ' on' : ''}${o.class ? ` ${o.class}` : ''}`,
      key: o.key,
      attrs: {
        type: 'button',
        'aria-label': label,
        title: o.shortcut ? txt.aria.labelKey(label, o.shortcut) : label,
        'aria-pressed': o.pressed === undefined ? undefined : String(o.pressed),
        'aria-keyshortcuts': o.shortcut,
      },
      onClick: () => {
        o.onClick();
      },
    },
    icon(name, 19),
  );
}

/** The (i) button that opens a rule explanation in a popover. */
export function infoButton(title: string, text: string): HTMLButtonElement {
  return h(
    'button',
    {
      class: 'ibtn info',
      key: 'info',
      attrs: {
        type: 'button',
        'aria-label': txt.aria.howItWorks(title),
        title: txt.aria.howItWorksTip,
      },
      onClick: (ev) => {
        if (ev.currentTarget instanceof HTMLElement) {
          ev.currentTarget.dispatchEvent(
            new CustomEvent<InfoDetail>(INFO_EVENT, { bubbles: true, detail: { title, text } }),
          );
        }
      },
    },
    icon('info', 19),
  );
}

/** A switch (`role="switch"`) with a label and an optional second line. */
export function toggle(
  label: Child,
  on: boolean,
  o: { key: string; onClick: () => void; sub?: Child; disabledReason?: string | null },
): HTMLButtonElement {
  const reason = o.disabledReason ?? null;
  return h(
    'button',
    {
      class: `tgl${on ? ' on' : ''}${reason !== null ? ' off' : ''}`,
      key: o.key,
      attrs: {
        type: 'button',
        role: 'switch',
        'aria-checked': String(on),
        'aria-disabled': reason !== null ? 'true' : undefined,
        title: reason ?? undefined,
      },
      onClick: (ev) => {
        if (reason === null) {
          o.onClick();
        } else if (ev.currentTarget instanceof HTMLElement) {
          ev.currentTarget.dispatchEvent(
            new CustomEvent<string>(BLOCKED_EVENT, { bubbles: true, detail: reason }),
          );
        }
      },
    },
    h(
      'span',
      { class: 'txt' },
      h('span', { class: 'lbl' }, label),
      o.sub !== undefined ? h('small', null, o.sub) : null,
    ),
    h('i', { class: 'knob', attrs: { 'aria-hidden': 'true' } }),
  );
}

/** One choice of a {@link choice} row. */
export interface ChoiceOption {
  readonly key: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly on: boolean;
}

/** A labelled setting with a few choices side by side; the chosen one is lit. */
export function choice(
  label: string,
  options: readonly ChoiceOption[],
  onPick: (key: string) => void,
): HTMLElement {
  return h(
    'div',
    { class: 'choice', attrs: { role: 'radiogroup', 'aria-label': label } },
    h('span', { class: 'chlbl', attrs: { 'aria-hidden': 'true' } }, label),
    h(
      'span',
      { class: 'choptions' },
      options.map((o) =>
        h(
          'button',
          {
            class: o.on ? 'on' : '',
            key: o.key,
            attrs: { type: 'button', role: 'radio', 'aria-checked': String(o.on) },
            onClick: () => {
              if (!o.on) onPick(o.key);
            },
          },
          o.icon ? icon(o.icon, 16) : null,
          h('span', null, o.label),
        ),
      ),
    ),
  );
}

/**
 * A row of stock pips (`n` of `max` filled). `ok`: filled green circles (a
 * truck can reach the unit); `cut`: hollow orange circles with a slash (no
 * truck route); `hp`: light bars. Shape and colour both differ.
 */
export function pipRow(n: number, max: number, kind: 'ok' | 'cut' | 'hp' = 'ok'): HTMLElement {
  const pips: HTMLElement[] = [];
  for (let k = 0; k < max; k++) {
    pips.push(h('i', { class: `pip ${kind}${k < n ? ' full' : ''}` }));
  }
  return h(
    'span',
    { class: `pips ${kind}`, attrs: { role: 'img', 'aria-label': txt.aria.ofMax(n, max) } },
    pips,
  );
}

/** A small rounded tag (timing tags, `free`, `+8 on arrival`). */
export function tag(
  text: Child,
  tone: 'plain' | 'good' | 'warn' | 'bad' | 'ew' = 'plain',
): HTMLElement {
  return h('span', { class: `tag ${tone}` }, text);
}

/** A section label in small caps (`REQUEST QUEUE`). */
export function sectionLabel(text: string, extra?: Child): HTMLElement {
  return h('div', { class: 'seclbl' }, h('span', null, text), extra ?? null);
}

/**
 * The likely attack plan of a wave and what it means (DESIGN.md 6.30), or
 * `null` when it has none.
 */
export function planLine(view: PlayerView, className: string): HTMLElement | null {
  const { plan } = view.intel;
  if (plan === null) return null;
  return h(
    'p',
    { class: className, attrs: { 'data-testid': 'plan' } },
    h('span', { class: 'mute' }, `${txt.wave.likelyPlan} `),
    h('span', null, h('b', null, txt.names.plan[plan]), ` · ${txt.wave.planText[plan]}`),
  );
}

/** A muted explanatory line. */
export function note(text: Child): HTMLElement {
  return h('p', { class: 'note' }, text);
}

/** Text with a status word that is coloured and also marked by a glyph. */
export function status(text: string, tone: 'good' | 'warn' | 'bad'): HTMLElement {
  const glyph = tone === 'good' ? '✓' : tone === 'warn' ? '!' : '✕';
  return h(
    'span',
    { class: `status ${tone}` },
    h('span', { attrs: { 'aria-hidden': 'true' } }, `${glyph} `),
    text,
  );
}

const MARKUP = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/;

/** Text with light markup: `**strong**`, `*the name of a control*` and `` `key` ``. */
export function rich(text: string): Child[] {
  return text.split(MARKUP).map((part) => {
    if (part.startsWith('**')) return h('b', null, part.slice(2, -2));
    if (part.startsWith('*')) return h('em', null, part.slice(1, -1));
    if (part.startsWith('`')) return h('kbd', null, part.slice(1, -1));
    return part;
  });
}
