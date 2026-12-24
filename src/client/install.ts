/**
 * Installing the game as an app, and playing it offline (DESIGN.md 6.28).
 *
 * A browser that can install the game says so with a `beforeinstallprompt`
 * event, and only while it is not installed. {@link InstallOffer} keeps that
 * event for the Install button in the Menu, and on Android it asks the player
 * once.
 *
 * @module
 */
import type { KeyValueStore } from './save.ts';

/** Storage key: the player has been asked to install the game. */
export const INSTALL_KEY = 'killchain.install';

/** The browser's `beforeinstallprompt` event (not in the DOM types). */
export interface InstallEvent extends Event {
  /** Opens the browser's own install dialog; works once, and only after a tap. */
  prompt(): Promise<unknown>;
}

/** What the device can do and what the player has been asked. */
export class InstallOffer {
  readonly #store: KeyValueStore | null;
  readonly #android: boolean;
  #event: InstallEvent | null = null;
  #open = false;
  /** Called when something changed: draw the screen again. */
  onChange: () => void = () => undefined;

  /** @param store Remembers that the player was asked; without it nobody is asked. */
  constructor(store: KeyValueStore | null, android: boolean) {
    this.#store = store;
    this.#android = android;
  }

  /** The game can be installed now (and is not installed yet). */
  get available(): boolean {
    return this.#event !== null;
  }

  /** The player should be asked at the next quiet moment: on Android, once. */
  get due(): boolean {
    return (
      this.available &&
      !this.#open &&
      this.#android &&
      this.#store !== null &&
      this.#store.getItem(INSTALL_KEY) === null
    );
  }

  /** The question is on the screen. */
  get open(): boolean {
    return this.#open;
  }

  /** Puts the question on the screen; it never comes again by itself. */
  ask(): void {
    this.#open = true;
    try {
      this.#store?.setItem(INSTALL_KEY, 'asked');
    } catch {
      // Storage is full or blocked: the question may come once more.
    }
  }

  /** Yes: the browser's install dialog opens. Call it from a tap. */
  install(): void {
    const event = this.#event;
    // It works only once; the browser sends a new one if the player says no there.
    this.#event = null;
    this.#open = false;
    event?.prompt().catch(() => undefined);
    this.onChange();
  }

  /** Not now: the Menu keeps the Install button. */
  later(): void {
    this.#open = false;
    this.onChange();
  }

  /** Listens to what the browser says about installing the game. */
  listen(target: Pick<Window, 'addEventListener'>): void {
    target.addEventListener('beforeinstallprompt', (ev) => {
      // The game asks itself, at a quiet moment.
      ev.preventDefault();
      this.#event = ev as InstallEvent;
      this.onChange();
    });
    target.addEventListener('appinstalled', () => {
      this.#event = null;
      this.#open = false;
      this.onChange();
    });
  }
}

/** True on Android phones and tablets. */
export function isAndroid(userAgent: string): boolean {
  return /\bAndroid\b/i.test(userAgent);
}

/**
 * Registers the service worker that keeps the game on the device. Only in a
 * build (the dev server has none), and not inside another page's frame.
 */
export function startOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || window.top !== window) return;
  navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(() => {
    // Without it the game still plays online.
  });
}
