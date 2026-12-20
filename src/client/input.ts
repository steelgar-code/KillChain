/**
 * Pointer, touch and keyboard input for the map.
 *
 * - A click or tap on the canvas becomes a tap on the hex under it (`click`
 *   fires for mouse, touch and pen alike; `touch-action: manipulation` in the
 *   CSS removes the double-tap zoom delay).
 * - A mouse moving over the canvas reports the hovered hex.
 * - Escape cancels build / aim mode, else clears the selection.
 *
 * @module
 */
import type { HexIndex } from '../core/index.ts';

/** Maps client coordinates to a hex (the renderer). */
export interface HexLocator {
  hexAtClient(clientX: number, clientY: number): HexIndex | null;
}

/** What input does. */
export interface InputHandlers {
  readonly tap: (hex: HexIndex) => void;
  readonly hover: (hex: HexIndex | null) => void;
  readonly escape: () => void;
}

/**
 * Wires the listeners.
 *
 * @returns a function that removes them.
 */
export function attachInput(
  canvas: HTMLElement,
  locator: HexLocator,
  handlers: InputHandlers,
  keyTarget: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  const onClick = (ev: MouseEvent): void => {
    const hex = locator.hexAtClient(ev.clientX, ev.clientY);
    if (hex !== null) handlers.tap(hex);
  };
  const onMove = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'mouse') return;
    handlers.hover(locator.hexAtClient(ev.clientX, ev.clientY));
  };
  const onLeave = (): void => {
    handlers.hover(null);
  };
  const onKey = (ev: Event): void => {
    const k = ev as KeyboardEvent;
    if (k.key === 'Escape') {
      handlers.escape();
    }
  };
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  keyTarget.addEventListener('keydown', onKey);
  return () => {
    canvas.removeEventListener('click', onClick);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerleave', onLeave);
    keyTarget.removeEventListener('keydown', onKey);
  };
}
