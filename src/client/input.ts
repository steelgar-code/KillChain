/**
 * Pointer input for the map (docs/UI.md section 2, zone C): drag to pan,
 * pinch or mouse wheel to zoom, tap to select.
 *
 * - One pointer that moves more than {@link PAN_THRESHOLD} px pans the map;
 *   one that does not is a tap on the hex under it (or on empty ground,
 *   which clears the selection).
 * - Two pointers pinch: the distance between them zooms around their
 *   midpoint, and moving the midpoint pans. A gesture that ever had two
 *   pointers never ends in a tap.
 * - The mouse wheel (and a trackpad pinch, which browsers report as a wheel
 *   with Ctrl) zooms around the pointer.
 * - A mouse moving over the map reports the hovered hex.
 *
 * After a touch the browser also sends a mouse click to whatever is under the
 * finger by then. A tap may just have opened a sheet there, so that click is
 * suppressed; otherwise one tap could select a unit and press a button.
 *
 * The stage has `touch-action: none`, so the browser does not scroll or zoom
 * the page there; everywhere else `touch-action` allows scrolling only, and
 * {@link blockPageZoom} stops the gestures CSS does not cover. Keyboard
 * shortcuts live in `ui/app.ts`.
 *
 * @module
 */
import type { HexIndex } from '../core/index.ts';

/** A point in CSS px. */
interface Pt {
  readonly x: number;
  readonly y: number;
}

/** What input moves (the renderer). */
export interface MapNavigator {
  hexAtClient(clientX: number, clientY: number): HexIndex | null;
  /** A client point in stage coordinates. */
  stagePoint(clientX: number, clientY: number): Pt;
  panBy(dx: number, dy: number): void;
  zoomBy(factor: number, at?: Pt, animate?: boolean): void;
}

/** What taps and hovering do. */
export interface InputHandlers {
  readonly tap: (hex: HexIndex) => void;
  /** A tap outside the hex field. */
  readonly tapOutside?: () => void;
  readonly hover: (hex: HexIndex | null) => void;
  /** A pan or pinch started or ended (e.g. to change the cursor). */
  readonly dragging?: (active: boolean) => void;
}

/** Movement in CSS px after which a press becomes a pan. */
export const PAN_THRESHOLD = 6;

/** Zoom factor of one wheel step of `deltaY` px. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-300, Math.min(300, px)) * 0.0015);
}

/**
 * Keeps the page itself from zooming, so that only the map does: a trackpad
 * pinch or Ctrl + wheel over a panel, and Safari's own pinch gesture.
 * Browser zoom from the keyboard or the browser's menu still works.
 */
export function blockPageZoom(doc: Document): () => void {
  const onWheel = (ev: WheelEvent): void => {
    if (ev.ctrlKey && ev.cancelable) ev.preventDefault();
  };
  const onGesture = (ev: Event): void => {
    if (ev.cancelable) ev.preventDefault();
  };
  doc.addEventListener('wheel', onWheel, { passive: false });
  doc.addEventListener('gesturestart', onGesture, { passive: false });
  return () => {
    doc.removeEventListener('wheel', onWheel);
    doc.removeEventListener('gesturestart', onGesture);
  };
}

/**
 * Wires the listeners on `el` (the map canvas or stage).
 *
 * @returns a function that removes them.
 */
export function attachInput(
  el: HTMLElement,
  nav: MapNavigator,
  handlers: InputHandlers,
): () => void {
  const down = new Map<number, Pt>();
  let start: Pt | null = null;
  let panning = false;
  let multi = false;
  let pinch: { dist: number; mid: Pt } | null = null;

  const pair = (): { dist: number; mid: Pt } | null => {
    const [a, b] = [...down.values()];
    if (!a || !b) return null;
    return {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };
  const setDragging = (on: boolean): void => {
    if (panning === on) return;
    panning = on;
    handlers.dragging?.(on);
  };

  const onDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    down.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      // Not every environment supports capture; the gesture still works.
    }
    if (down.size === 1) {
      start = { x: ev.clientX, y: ev.clientY };
      multi = false;
      pinch = null;
    } else {
      multi = true;
      pinch = pair();
      setDragging(true);
    }
  };

  const onMove = (ev: PointerEvent): void => {
    const prev = down.get(ev.pointerId);
    if (!prev) {
      if (ev.pointerType === 'mouse') handlers.hover(nav.hexAtClient(ev.clientX, ev.clientY));
      return;
    }
    const cur = { x: ev.clientX, y: ev.clientY };
    down.set(ev.pointerId, cur);
    if (down.size >= 2) {
      const now = pair();
      if (now && pinch) {
        nav.zoomBy(now.dist / pinch.dist, nav.stagePoint(now.mid.x, now.mid.y), false);
        nav.panBy(now.mid.x - pinch.mid.x, now.mid.y - pinch.mid.y);
      }
      pinch = now;
      return;
    }
    if (!panning && start && Math.hypot(cur.x - start.x, cur.y - start.y) > PAN_THRESHOLD) {
      setDragging(true);
      nav.panBy(cur.x - start.x, cur.y - start.y);
      return;
    }
    if (panning) nav.panBy(cur.x - prev.x, cur.y - prev.y);
  };

  const onUp = (ev: PointerEvent): void => {
    if (!down.has(ev.pointerId)) return;
    down.delete(ev.pointerId);
    if (down.size === 1) {
      // One finger of a pinch lifted: carry on panning with the other.
      pinch = null;
      return;
    }
    if (down.size > 0) {
      pinch = pair();
      return;
    }
    const tapped = !panning && !multi && ev.type === 'pointerup';
    setDragging(false);
    start = null;
    pinch = null;
    if (!tapped) return;
    const hex = nav.hexAtClient(ev.clientX, ev.clientY);
    if (hex !== null) handlers.tap(hex);
    else handlers.tapOutside?.();
  };

  const onLeave = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && down.size === 0) handlers.hover(null);
  };

  const onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const f = wheelFactor(ev.ctrlKey ? ev.deltaY * 4 : ev.deltaY, ev.deltaMode);
    nav.zoomBy(f, nav.stagePoint(ev.clientX, ev.clientY), false);
  };

  /** No click after a touch on the map (see the module comment). */
  const onTouchEnd = (ev: TouchEvent): void => {
    if (ev.cancelable) ev.preventDefault();
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('pointerleave', onLeave);
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('touchend', onTouchEnd, { passive: false });
  return () => {
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
    el.removeEventListener('pointerleave', onLeave);
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('touchend', onTouchEnd);
  };
}
