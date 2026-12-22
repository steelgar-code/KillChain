// @vitest-environment jsdom
/**
 * Map input (src/client/input.ts): a tap selects, a drag pans and never
 * taps, a two-finger pinch zooms around its midpoint, the wheel zooms
 * around the pointer.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  attachInput,
  blockPageZoom,
  PAN_THRESHOLD,
  wheelFactor,
  type MapNavigator,
} from '../../src/client/input.ts';

interface Calls {
  taps: number[];
  outside: number;
  pans: [number, number][];
  zooms: { f: number; at: { x: number; y: number } | undefined }[];
  hovers: (number | null)[];
  dragging: boolean[];
}

let el: HTMLElement;
let calls: Calls;

/** A navigator over a 10 px grid: hex = column, nothing below y = 500. */
const nav: MapNavigator = {
  hexAtClient: (x, y) => (y > 500 ? null : Math.floor(x / 10)),
  stagePoint: (x, y) => ({ x, y }),
  panBy: (dx, dy) => calls.pans.push([dx, dy]),
  zoomBy: (f, at) => calls.zooms.push({ f, at }),
};

function pointer(type: string, id: number, x: number, y: number, kind = 'touch'): void {
  el.dispatchEvent(
    new PointerEvent(type, {
      pointerId: id,
      pointerType: kind,
      clientX: x,
      clientY: y,
      button: 0,
      bubbles: true,
    }),
  );
}

beforeEach(() => {
  el = document.createElement('div');
  document.body.replaceChildren(el);
  calls = { taps: [], outside: 0, pans: [], zooms: [], hovers: [], dragging: [] };
  attachInput(el, nav, {
    tap: (hex) => calls.taps.push(hex),
    tapOutside: () => {
      calls.outside++;
    },
    hover: (hex) => calls.hovers.push(hex),
    dragging: (on) => calls.dragging.push(on),
  });
});

describe('map input', () => {
  it('taps the hex under a press that does not move', () => {
    pointer('pointerdown', 1, 55, 20);
    pointer('pointermove', 1, 57, 22);
    pointer('pointerup', 1, 57, 22);
    expect(calls.taps).toEqual([5]);
    expect(calls.pans).toEqual([]);
  });

  it('reports a tap outside the field', () => {
    pointer('pointerdown', 1, 55, 600);
    pointer('pointerup', 1, 55, 600);
    expect(calls.taps).toEqual([]);
    expect(calls.outside).toBe(1);
  });

  it('pans on a drag and does not tap', () => {
    pointer('pointerdown', 1, 100, 100);
    pointer('pointermove', 1, 100 + PAN_THRESHOLD + 4, 100);
    pointer('pointermove', 1, 130, 90);
    pointer('pointerup', 1, 130, 90);
    expect(calls.taps).toEqual([]);
    const total = calls.pans.reduce((a, [dx, dy]) => [a[0] + dx, a[1] + dy], [0, 0]);
    expect(total).toEqual([30, -10]);
    expect(calls.dragging).toEqual([true, false]);
  });

  it('pinches to zoom around the midpoint and never taps', () => {
    pointer('pointerdown', 1, 100, 200);
    pointer('pointerdown', 2, 200, 200);
    pointer('pointermove', 2, 300, 200);
    pointer('pointerup', 2, 300, 200);
    pointer('pointerup', 1, 100, 200);
    expect(calls.taps).toEqual([]);
    expect(calls.zooms).toHaveLength(1);
    expect(calls.zooms[0]?.f).toBeCloseTo(2);
    expect(calls.zooms[0]?.at).toEqual({ x: 200, y: 200 });
  });

  it('zooms with the wheel around the pointer', () => {
    el.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 100, clientX: 40, clientY: 60, cancelable: true }),
    );
    expect(calls.zooms).toHaveLength(1);
    expect(calls.zooms[0]?.f).toBeLessThan(1);
    expect(calls.zooms[0]?.at).toEqual({ x: 40, y: 60 });
    expect(wheelFactor(-100)).toBeCloseTo(1 / wheelFactor(100));
  });

  it('reports the hovered hex for a mouse', () => {
    pointer('pointermove', 1, 33, 10, 'mouse');
    pointer('pointerleave', 1, 33, 10, 'mouse');
    expect(calls.hovers).toEqual([3, null]);
  });

  it('stops the click a browser sends after a touch, so it cannot press a new button', () => {
    const end = new Event('touchend', { bubbles: true, cancelable: true });
    el.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
  });
});

describe('page zoom', () => {
  const fire = (ev: Event): boolean => {
    document.body.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  const wheel = (ctrlKey: boolean) =>
    new WheelEvent('wheel', { ctrlKey, deltaY: 40, bubbles: true, cancelable: true });
  const gesture = () => new Event('gesturestart', { bubbles: true, cancelable: true });

  it('is stopped outside the map too, while plain scrolling works', () => {
    const off = blockPageZoom(document);
    expect(fire(wheel(true))).toBe(true);
    expect(fire(gesture())).toBe(true);
    expect(fire(wheel(false))).toBe(false);
    expect(calls.zooms).toEqual([]);
    off();
    expect(fire(wheel(true))).toBe(false);
    expect(fire(gesture())).toBe(false);
  });
});
