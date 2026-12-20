/**
 * Reusable panel widgets: buttons (with engine-provided disabled reasons),
 * toggles, pip rows and key/value lists. Every widget carries its meaning in
 * text or shape as well as colour.
 *
 * @module
 */
import { h, type Child } from './dom.ts';

/** Options of {@link button}. */
export interface ButtonOptions {
  /** Stable key for focus restoration. */
  readonly key: string;
  readonly onClick: () => void;
  readonly variant?: 'primary' | 'danger' | 'plain';
  readonly size?: 'sm' | 'md' | 'big';
  /** When set, the button is disabled and this text explains why (tooltip). */
  readonly disabledReason?: string | null;
  /** Makes the button a toggle (`aria-pressed`). */
  readonly pressed?: boolean;
  /** Small second line under the label (e.g. a cost). */
  readonly sub?: string | undefined;
  /** Accessible label when the visible label is not enough. */
  readonly ariaLabel?: string;
}

/**
 * Name of the bubbling DOM event a disabled button fires when it is pressed;
 * `detail` is the reason. The app shell shows it as a notice, so the reason
 * is reachable on touch screens, where tooltips never appear.
 */
export const BLOCKED_EVENT = 'killchain-blocked';

/**
 * A button. A disabled button stays focusable (`aria-disabled`, the
 * accessible pattern for "disabled with a reason"): pressing it fires
 * {@link BLOCKED_EVENT} with the reason instead of acting, and the reason is
 * also its tooltip.
 */
export function button(label: Child, o: ButtonOptions): HTMLButtonElement {
  const classes = ['btn'];
  if (o.variant === 'primary') classes.push('pri');
  if (o.variant === 'danger') classes.push('red');
  if (o.size === 'sm') classes.push('sm');
  if (o.size === 'big') classes.push('big');
  if (o.pressed === true) classes.push('on');
  const reason = o.disabledReason ?? null;
  if (reason !== null) classes.push('off');
  return h(
    'button',
    {
      class: classes.join(' '),
      key: o.key,
      attrs: {
        type: 'button',
        'aria-disabled': reason !== null ? 'true' : undefined,
        title: reason ?? undefined,
        'aria-pressed': o.pressed === undefined ? undefined : String(o.pressed),
        'aria-label': o.ariaLabel,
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
    h('span', { class: 'lbl' }, label),
    o.sub !== undefined ? h('small', null, o.sub) : null,
  );
}

/** A row of pips (`n` of `max` filled) with a text alternative. */
export function pipRow(
  n: number,
  max: number,
  tone: 'good' | 'warn' | 'bad' | 'enemy',
): HTMLElement {
  const pips: HTMLElement[] = [];
  for (let k = 0; k < max; k++) {
    pips.push(h('i', { class: `pip ${k < n ? tone : 'x'}` }));
  }
  return h('span', { class: 'pips', attrs: { role: 'img', 'aria-label': `${n} of ${max}` } }, pips);
}

/** A key/value list (`<dl>`). */
export function kv(rows: readonly (readonly [string, Child] | null | false)[]): HTMLElement {
  const items: Child[] = [];
  for (const row of rows) {
    if (!row) continue;
    items.push(h('dt', null, row[0]), h('dd', null, row[1]));
  }
  return h('dl', { class: 'kv' }, items);
}

/** A row of action buttons. */
export function actions(...buttons: Child[]): HTMLElement {
  return h('div', { class: 'acts' }, buttons);
}

/** A muted explanatory paragraph. */
export function note(text: Child): HTMLElement {
  return h('p', { class: 'mute' }, text);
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
