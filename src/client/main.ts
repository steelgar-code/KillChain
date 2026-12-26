/**
 * Browser entry point: loads the bundled fonts and styles, creates the
 * controller (resuming the autosave), mounts the panels, starts the map
 * renderer and wires input and effects. Then it stores the game on the device
 * for offline play (`install.ts`).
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
import '@fontsource/fira-sans-condensed/cyrillic-400.css';
import '@fontsource/fira-sans-condensed/latin-400.css';
import '@fontsource/fira-sans-condensed/cyrillic-500.css';
import '@fontsource/fira-sans-condensed/latin-500.css';
import '@fontsource/fira-sans-condensed/cyrillic-600.css';
import '@fontsource/fira-sans-condensed/latin-600.css';
import '@fontsource/fira-sans-extra-condensed/cyrillic-600.css';
import '@fontsource/fira-sans-extra-condensed/latin-600.css';
import '@fontsource/fira-sans-extra-condensed/cyrillic-700.css';
import '@fontsource/fira-sans-extra-condensed/latin-700.css';
import './styles.css';
import { getGrid, hexesWithin, type HexIndex, type PlayerView } from '../core/index.ts';
import {
  GameController,
  unitMapHex,
  type ChosenTarget,
  type Panel,
  type Selection,
  type UiMode,
} from './controller.ts';
import { EffectQueue, scheduleEffects, timingFor } from './effects.ts';
import { txt } from './i18n/index.ts';
import { attachInput, blockPageZoom } from './input.ts';
import { InstallOffer, isAndroid, startOffline } from './install.ts';
import { startLanguage, switchLanguage } from './language.ts';
import { reconWing, uavReach } from './missions.ts';
import type { Camera } from './render/camera.ts';
import { MapRenderer } from './render/renderer.ts';
import { browserStore } from './save.ts';
import { seedFromSearch } from './seed.ts';
import { targetOdds } from './targets.ts';
import { applyCssVariables } from './theme.ts';
import { mountUi } from './ui/app.ts';
import { mountMapLayer } from './ui/map-layer.ts';

/** Hexes around the warehouse that are in view when planning begins. */
const PLANNING_AREA = 2;

/** Read-only handle for tests and debugging (player-visible data only). */
export interface DebugHandle {
  view(): PlayerView;
  mode(): UiMode;
  /** The game seed. */
  seed(): string;
  /** What is selected, and the target chosen for a selected FPV spot. */
  selection(): Selection | null;
  target(): ChosenTarget | null;
  /** The panel open in the sheet when nothing is selected ('none' if closed). */
  panel(): Panel;
  /** Hexes a tap acts on in the current mode. */
  targets(): HexIndex[];
  /** Viewport coordinates of a hex centre. */
  hexToClient(hex: HexIndex): { x: number; y: number } | null;
  /** The map camera (hex radius and position in CSS px). */
  camera(): Camera | null;
  /** Pans so a hex is clear of the chrome (tests tap hexes that start off screen). */
  reveal(hex: HexIndex): void;
}

declare global {
  interface Window {
    __KILLCHAIN__?: DebugHandle;
  }
}

/** The hex the selection is on, if any (to keep it in view above the sheet). */
function selectionHex(v: PlayerView, sel: Selection | null): HexIndex | null {
  if (!sel) return null;
  switch (sel.kind) {
    case 'unit': {
      const u = v.units.find((x) => x.id === sel.id);
      return u ? unitMapHex(u) : null;
    }
    case 'enemy':
      return v.enemies.find((e) => e.id === sel.id)?.hex ?? null;
    case 'truck':
      return v.trucks.find((t) => t.id === sel.id)?.hex ?? null;
    case 'mine':
    case 'hex':
      return sel.hex;
    case 'warehouse':
      return v.warehouse;
  }
}

function boot(): void {
  const root = document.getElementById('app');
  if (!root) throw new Error('Missing #app element');
  applyCssVariables(document.documentElement);
  const store = browserStore();
  startLanguage(store, navigator.languages);
  document.documentElement.lang = txt.lang;

  const controller = new GameController({
    store,
    seed: seedFromSearch(location.search),
  });
  const install = new InstallOffer(store, isAndroid(navigator.userAgent));
  const ui = mountUi(root, controller, install);
  install.onChange = () => {
    ui.render();
  };
  install.listen(window);
  const effects = new EffectQueue();
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let hover: HexIndex | null = null;

  const renderer: MapRenderer = new MapRenderer({
    canvas: ui.canvas,
    container: ui.stage,
    effects,
    reducedMotion: () => motionQuery.matches || controller.animation === 'off',
    insets: () => ui.insets(),
    frame: () => ({
      view: controller.view,
      mode: controller.mode,
      selection: controller.selection,
      target: controller.target,
      labels: controller.labels,
      showMemory: controller.showMemory,
      showSapperRisk: controller.showSapperRisk,
      placed: controller.placed,
      targets: controller.targets(),
      hover,
      pill: controller.pill,
    }),
    onScene: (scene) => {
      layer.sync(scene);
      if (ui.minimapOpen) renderer.drawMinimap(ui.minimap);
    },
  });
  const layer = mountMapLayer(ui.chips, ui.edges, controller, {
    reveal: (hex) => {
      renderer.reveal(hex);
    },
  });
  ui.map = {
    fit: () => {
      renderer.fit();
    },
    zoom: (factor) => {
      renderer.zoomBy(factor);
    },
    reveal: (hex) => {
      renderer.reveal(hex);
    },
    minimap: () => {
      renderer.drawMinimap(ui.minimap);
    },
    playing: () => effects.playing(performance.now()),
    skip: skipPlayback,
  };

  /** Ends a turn or strike that still plays; false if nothing did. */
  function skipPlayback(): boolean {
    const now = performance.now();
    if (!effects.moving(now)) return false;
    effects.skip(now);
    renderer.invalidate();
    ui.tellResults();
    return true;
  }

  // Keep the selection clear of the sheet (docs/UI.md section 2): when it
  // changes, pan the least needed once the chrome has been laid out.
  let lastSel = '';
  let lastMode = controller.mode;
  let carded = controller.panel === 'brief';
  controller.onChange(() => {
    renderer.invalidate();
    const card = controller.panel === 'brief';
    if (carded && !card && controller.view.phase === 'planning') {
      // The Area cleared card or the briefing has closed and planning begins:
      // new units are placed around the warehouse, so show it (DESIGN.md 6.33).
      const { width, height, warehouse } = controller.view;
      const area = hexesWithin(getGrid(width, height), warehouse, PLANNING_AREA);
      requestAnimationFrame(() => {
        renderer.showArea(area);
      });
    }
    carded = card;
    const { mode } = controller;
    if (mode !== lastMode && (mode.kind === 'aim' || mode.kind === 'plan')) {
      // Choosing UAV points: show the wing's whole reach.
      const wing = reconWing(controller.view, mode.unitId);
      if (wing) {
        requestAnimationFrame(() => {
          renderer.showArea(uavReach(controller.view, wing));
        });
      }
    }
    if (mode !== lastMode && mode.kind === 'scout' && lastMode.kind !== 'scout') {
      // Choosing a hex to search: show the spot's whole reach.
      const { view } = controller;
      const spot = view.units.find((u) => u.id === mode.unitId);
      if (spot) {
        const grid = getGrid(view.width, view.height);
        const reach = hexesWithin(grid, spot.hex, view.rules.units.fpv.range);
        requestAnimationFrame(() => {
          renderer.showArea(reach);
        });
      }
    }
    lastMode = mode;
    const sel = controller.selection;
    const target = controller.target;
    const key = sel ? JSON.stringify([sel, target]) : '';
    if (key === lastSel) return;
    lastSel = key;
    // The target panel keeps its target in view (DESIGN.md 6.9).
    const hex =
      target !== null
        ? (targetOdds(controller.view, target)?.hex ?? null)
        : selectionHex(controller.view, sel);
    if (hex !== null) {
      requestAnimationFrame(() => {
        renderer.reveal(hex);
      });
    }
  });
  controller.onEvents((events, before, after) => {
    if (before.seed !== after.seed) effects.clear();
    const next = scheduleEffects(
      events,
      after,
      performance.now(),
      timingFor(controller.animation, motionQuery.matches),
      before,
    );
    // What the last action still plays would clash with the new positions.
    if (next.some((e) => e.kind !== 'text' && e.kind !== 'ping')) effects.skip(performance.now());
    effects.push(next);
    renderer.invalidate();
  });

  blockPageZoom(document);
  attachInput(ui.canvas, renderer, {
    // A tap ends a turn that still plays. It also acts if there is something
    // under it, so no tap on a game unit or enemy unit is lost.
    tap: (hex) => {
      if (skipPlayback() && controller.mode.kind === 'none' && !controller.occupied(hex)) return;
      controller.tapHex(hex);
    },
    tapOutside: () => {
      if (!skipPlayback()) controller.escape();
    },
    hover: (hex) => {
      if (hex !== hover) {
        hover = hex;
        renderer.invalidate();
      }
    },
    dragging: (on) => {
      ui.stage.classList.toggle('dragging', on);
    },
  });

  // The minimap: tap or drag to move the view there.
  let miniDown = false;
  const miniJump = (ev: PointerEvent): void => {
    const r = ui.minimap.getBoundingClientRect();
    renderer.centreOn(renderer.minimapToWorld(ui.minimap, ev.clientX - r.left, ev.clientY - r.top));
  };
  ui.minimap.addEventListener('pointerdown', (ev) => {
    miniDown = true;
    try {
      ui.minimap.setPointerCapture(ev.pointerId);
    } catch {
      // Capture is optional.
    }
    miniJump(ev);
  });
  ui.minimap.addEventListener('pointermove', (ev) => {
    if (miniDown) miniJump(ev);
  });
  const miniUp = (): void => {
    miniDown = false;
  };
  ui.minimap.addEventListener('pointerup', miniUp);
  ui.minimap.addEventListener('pointercancel', miniUp);

  window.addEventListener('keydown', (ev) => {
    const t = ev.target;
    // A slider keeps its own keys; Escape still closes its panel.
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
    if (typing && ev.key !== 'Escape') return;
    // Enter held down must not end turn after turn, nor answer the question it opened.
    if (ev.key === 'Enter' && ev.repeat) {
      ev.preventDefault();
      return;
    }
    if (ui.key(ev)) ev.preventDefault();
  });
  window.addEventListener('resize', () => {
    renderer.resize();
  });
  motionQuery.addEventListener('change', () => {
    renderer.invalidate();
  });

  renderer.start();
  // The Speed readout (Menu): the last second, twice a second.
  setInterval(() => {
    if (ui.readout.hidden) return;
    const s = renderer.stats.summary();
    ui.readout.textContent = txt.menu.readoutLine(s);
  }, 500);
  // Canvas text needs the bundled fonts: redraw once they are ready.
  const loadMapFont = (): void => {
    void document.fonts.load(`700 14px ${txt.mapFont}`, txt.menu.title).then(() => {
      renderer.invalidate();
    });
  };
  loadMapFont();
  ui.language = (id) => {
    switchLanguage(store, id);
    document.documentElement.lang = txt.lang;
    loadMapFont();
    renderer.invalidate();
  };
  void document.fonts.ready.then(() => {
    renderer.invalidate();
  });

  window.__KILLCHAIN__ = {
    view: () => controller.view,
    mode: () => controller.mode,
    seed: () => controller.seed,
    selection: () => controller.selection,
    target: () => controller.target,
    panel: () => controller.panel,
    targets: () => [...controller.targets()],
    hexToClient: (hex) => renderer.clientPointOf(hex),
    camera: () => renderer.camera,
    reveal: (hex) => {
      renderer.reveal(hex);
    },
  };
}

boot();
startOffline();
