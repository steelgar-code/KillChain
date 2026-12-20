/**
 * A tiny DOM toolkit for the panels: {@link h} builds elements (text is
 * always set as text, never parsed as HTML) and {@link renderInto} replaces a
 * container's children while keeping keyboard focus on the element with the
 * same `data-key`, so re-rendering after every action does not lose focus.
 *
 * @module
 */

/** Anything {@link h} accepts as a child. Falsy values are skipped. */
export type Child = Node | string | number | null | undefined | false | readonly Child[];

/** Element properties understood by {@link h}. */
export interface Props {
  /** CSS class names. */
  readonly class?: string;
  /** Stable key (`data-key`) used to restore focus after a re-render. */
  readonly key?: string;
  /** Attributes; `false`, `null` and `undefined` remove the attribute, `true` sets it empty. */
  readonly attrs?: Readonly<Record<string, string | number | boolean | null | undefined>>;
  /** Click handler. */
  readonly onClick?: (ev: MouseEvent) => void;
}

/** Creates an element with properties and children. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    if (props.class) el.className = props.class;
    if (props.key) el.dataset['key'] = props.key;
    if (props.attrs) {
      for (const [name, value] of Object.entries(props.attrs)) {
        if (value === false || value === null || value === undefined) continue;
        el.setAttribute(name, value === true ? '' : String(value));
      }
    }
    if (props.onClick) {
      const fn = props.onClick;
      el.addEventListener('click', (ev) => {
        fn(ev as MouseEvent);
      });
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: readonly Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) {
      append(el, c as readonly Child[]);
    } else if (typeof c === 'string' || typeof c === 'number') {
      el.appendChild(document.createTextNode(String(c)));
    } else {
      el.appendChild(c as Node);
    }
  }
}

/**
 * Replaces the children of `parent`. If focus was on an element with a
 * `data-key` inside it, focus moves to the new element with the same key.
 */
export function renderInto(parent: HTMLElement, ...children: Child[]): void {
  const active = document.activeElement;
  const key =
    active instanceof HTMLElement && parent.contains(active) ? active.dataset['key'] : undefined;
  const frag = document.createDocumentFragment();
  append(frag, children);
  parent.replaceChildren(frag);
  if (key !== undefined) {
    for (const el of parent.querySelectorAll<HTMLElement>('[data-key]')) {
      if (el.dataset['key'] === key) {
        el.focus({ preventScroll: true });
        break;
      }
    }
  }
}
