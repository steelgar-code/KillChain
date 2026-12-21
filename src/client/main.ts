/**
 * Browser entry point: loads the bundled fonts and styles, creates the
 * controller (resuming the autosave), mounts the panels, starts the map
 * renderer and wires input and effects.
 *
 * Data flow: input / buttons -> {@link GameController} (engine `apply`) ->
 * `view` + visible events -> panels re-render, effects are scheduled, the
 * renderer redraws.
 *
 * A read-only debug handle `window.__KILLCHAIN__` exposes the player's view
 * and map coordinates for the end-to-end tests; it reveals nothing the
 * player cannot see.
 *
 * @module
 */
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './styles.css';
import type { HexIndex, PlayerView } from '../core/index.ts';
import { GameController, type UiMode } from './controller.ts';
import { DEFAULT_TIMING, EffectQueue, scheduleEffects } from './effects.ts';
import { attachInput } from './input.ts';
import { MapRenderer } from './render/renderer.ts';
import { browserStore } from './save.ts';
import { seedFromSearch } from './seed.ts';
import { applyCssVariables } from './theme.ts';
import { mountUi } from './ui/app.ts';

/** Read-only handle for tests and debugging (player-visible data only). */
export interface DebugHandle {
  view(): PlayerView;
  mode(): UiMode;
  /** Hexes a tap acts on in the current mode. */
  targets(): HexIndex[];
  /** Viewport coordinates of a hex centre. */
  hexToClient(hex: HexIndex): { x: number; y: number } | null;
}

declare global {
  interface Window {
    __KILLCHAIN__?: DebugHandle;
  }
}

function boot(): void {
  const root = document.getElementById('app');
  if (!root) throw new Error('Missing #app element');
  applyCssVariables(document.documentElement);

  const controller = new GameController({
    store: browserStore(),
    seed: seedFromSearch(location.search),
  });
  const ui = mountUi(root, controller);
  const effects = new EffectQueue();
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let hover: HexIndex | null = null;

  const renderer = new MapRenderer({
    canvas: ui.canvas,
    container: ui.stage,
    effects,
    reducedMotion: () => motionQuery.matches,
    maxHeight: () => window.innerHeight,
    frame: () => ({
      view: controller.view,
      mode: controller.mode,
      selection: controller.selection,
      showMemory: controller.showMemory,
      showSapperRisk: controller.showSapperRisk,
      targets: controller.targets(),
      hover,
    }),
  });

  controller.onChange(() => {
    renderer.invalidate();
  });
  controller.onEvents((events, before, after) => {
    if (before.seed !== after.seed) effects.clear();
    effects.push(
      scheduleEffects(events, after, performance.now(), {
        ...DEFAULT_TIMING,
        reducedMotion: motionQuery.matches,
      }),
    );
    renderer.invalidate();
  });

  attachInput(ui.canvas, renderer, {
    tap: (hex) => {
      controller.tapHex(hex);
    },
    hover: (hex) => {
      if (hex !== hover) {
        hover = hex;
        renderer.invalidate();
      }
    },
    escape: () => undefined,
  });
  window.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    if (ui.key(ev)) ev.preventDefault();
  });
  window.addEventListener('resize', () => {
    renderer.resize();
  });
  motionQuery.addEventListener('change', () => {
    renderer.invalidate();
  });

  renderer.start();
  // Canvas text needs the bundled fonts: redraw once they are ready.
  void document.fonts.ready.then(() => {
    renderer.invalidate();
  });

  window.__KILLCHAIN__ = {
    view: () => controller.view,
    mode: () => controller.mode,
    targets: () => [...controller.targets()],
    hexToClient: (hex) => renderer.clientPointOf(hex),
  };
}

boot();
