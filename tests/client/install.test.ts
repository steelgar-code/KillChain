// @vitest-environment jsdom
/**
 * Installing the game (DESIGN.md 6.28): the one question on Android at a quiet
 * moment, and the Install button in the Menu.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameController } from '../../src/client/controller.ts';
import { INSTALL_KEY, InstallOffer, isAndroid } from '../../src/client/install.ts';
import { MemoryStore } from '../../src/client/save.ts';
import { mountUi } from '../../src/client/ui/app.ts';
import { scenario } from '../helpers/scenario.ts';

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});
afterEach(() => {
  root.remove();
});

/** The browser says that the game can be installed; returns its dialog. */
function canInstall(target: EventTarget): { prompt: ReturnType<typeof vi.fn>; ev: Event } {
  const prompt = vi.fn(() => Promise.resolve());
  const ev = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  target.dispatchEvent(ev);
  return { prompt, ev };
}

interface Game {
  readonly c: GameController;
  readonly target: EventTarget;
  readonly store: MemoryStore;
}

/** A wave with nothing open, on a device; `store` is what it remembers. */
function start(android = true, store = new MemoryStore()): Game {
  root.replaceChildren();
  const target = new EventTarget();
  const initialState = scenario({
    units: [{ kind: 'fpv', at: [5, 11] }],
    queue: [{ kind: 'infantry', sector: 'W' }],
  });
  const c = new GameController({ initialState, store: null });
  const offer = new InstallOffer(store, android);
  const ui = mountUi(root, c, offer);
  offer.onChange = () => {
    ui.render();
  };
  offer.listen(target);
  return { c, target, store };
}
const card = (): HTMLElement | null => root.querySelector('[data-testid="install"]');
const keyed = (key: string): HTMLElement | null => root.querySelector(`[data-key="${key}"]`);

describe('the question on Android', () => {
  it('comes once, and Install opens the dialog of the browser', () => {
    const { target, store } = start();
    expect(card()).toBeNull();
    const { prompt, ev } = canInstall(target);
    expect(ev.defaultPrevented).toBe(true);
    expect(card()?.textContent).toContain('works offline');
    keyed('install-go')?.click();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    // The player said no in the dialog: the browser offers it again, the game does not ask.
    canInstall(target);
    expect(card()).toBeNull();
    // Nor on the next visit.
    canInstall(start(true, store).target);
    expect(card()).toBeNull();
  });

  it('Not now closes it; the Menu keeps the Install button until it is installed', () => {
    const { c, target } = start();
    const { prompt } = canInstall(target);
    keyed('install-later')?.click();
    expect(card()).toBeNull();
    expect(prompt).not.toHaveBeenCalled();
    c.togglePanel('menu');
    keyed('install')?.click();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(keyed('install')).toBeNull();
    canInstall(target);
    expect(keyed('install')).not.toBeNull();
    target.dispatchEvent(new Event('appinstalled'));
    expect(keyed('install')).toBeNull();
  });

  it('waits until nothing is open or chosen', () => {
    const { c, target } = start();
    c.togglePanel('menu');
    canInstall(target);
    expect(card()).toBeNull();
    c.closePanel();
    expect(card()).not.toBeNull();

    const later = start();
    later.c.select({ kind: 'unit', id: 1 });
    canInstall(later.target);
    expect(card()).toBeNull();
    later.c.select(null);
    expect(card()).not.toBeNull();
  });

  it('a tap beside it does not answer it, and the game waits', () => {
    const { c, target } = start();
    canInstall(target);
    const layer = root.querySelector<HTMLElement>('.alertover');
    expect(layer?.hidden).toBe(false);
    layer?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(card()).not.toBeNull();
    expect(root.querySelector('.col')?.hasAttribute('inert')).toBe(true);
    keyed('install-later')?.click();
    expect(root.querySelector('.col')?.hasAttribute('inert')).toBe(false);
    expect(c.view.turn).toBe(1);
  });

  it('does not come where the answer cannot be remembered', () => {
    const offer = new InstallOffer(null, true);
    const target = new EventTarget();
    offer.listen(target);
    canInstall(target);
    expect(offer.available).toBe(true);
    expect(offer.due).toBe(false);
  });
});

it('other devices are not asked, but have the button in the Menu', () => {
  const { c, target, store } = start(false);
  canInstall(target);
  expect(card()).toBeNull();
  expect(store.getItem(INSTALL_KEY)).toBeNull();
  c.togglePanel('menu');
  expect(keyed('install')?.textContent).toContain('Install the game');
});

it('tells Android from other systems', () => {
  expect(isAndroid('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140')).toBe(true);
  expect(isAndroid('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(false);
  expect(isAndroid('Mozilla/5.0 (X11; Linux x86_64) Chrome/140')).toBe(false);
});
