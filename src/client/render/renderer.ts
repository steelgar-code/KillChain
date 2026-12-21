/**
 * The map renderer: owns the canvas, fits the hex grid to its container
 * (ResizeObserver), respects `devicePixelRatio`, caches the static terrain
 * layer offscreen and draws the dynamic layers every frame they change.
 *
 * Layer order (bottom to top): terrain (cached) -> spawn sectors / intel ->
 * enemy memory -> fog of war -> sapper risk -> build / aim targets -> ranges
 * and threat rings -> UAV loiter areas -> planned UAV areas (pending orders)
 * -> truck routes -> deployment routes -> the selected FPV spot's targets
 * -> strike lines -> warehouse -> units (faded while not ready) -> trucks
 * -> last-seen markers -> ground enemies -> revealed mines -> airborne
 * enemies -> orbiting UAVs -> the selected FPV spot's hit chances ->
 * selection and hover -> deployment tags -> effects.
 *
 * The renderer reads a {@link RenderFrame} (the player's view plus UI state)
 * through a callback; it never sees the engine state. It redraws only when
 * marked dirty, while effects run, or while a UAV is orbiting (unless reduced
 * motion is on).
 *
 * @module
 */
import type { HexIndex, PlayerView } from '../../core/index.ts';
import { unitMapHex, type Selection, type UiMode } from '../controller.ts';
import { enemyKey, truckKey, type EffectQueue } from '../effects.ts';
import { strikeTargets } from '../targets.ts';
import { deployStatusText, enemyLetter, pct } from '../text.ts';
import { MAP } from '../theme.ts';
import { offscreenCanvas, type AnyCanvas } from './draw.ts';
import { drawEffects } from './fx.ts';
import {
  alongPath,
  fitLayout,
  hexCenter,
  pixelToHex,
  type HexLayout,
  type Point,
} from './layout.ts';
import {
  drawDeployRoutes,
  drawDeployTags,
  drawFog,
  drawHexOutline,
  drawMemory,
  drawPlannedUavAreas,
  drawRange,
  drawRoutes,
  drawSapperRisk,
  drawSectors,
  drawStrikeLines,
  drawStrikeOdds,
  drawStrikeTargets,
  drawTargets,
  drawThreats,
  drawUavAreas,
  drawUavs,
  makeHatchPattern,
  type StrikeTargetMark,
} from './overlays.ts';
import {
  AIR_LIFT,
  drawEnemy,
  drawLastSeen,
  drawMine,
  drawTruck,
  drawUnit,
  drawWarehouse,
  minePoint,
} from './symbols.ts';
import { drawTerrain } from './terrain.ts';

/** Everything the renderer draws in one frame. */
export interface RenderFrame {
  readonly view: PlayerView;
  readonly mode: UiMode;
  readonly selection: Selection | null;
  readonly showMemory: boolean;
  /** The "Sapper risk" overlay is on (optional; default off). */
  readonly showSapperRisk?: boolean;
  /** Hexes a tap would act on in the current mode. */
  readonly targets: ReadonlySet<HexIndex>;
  /** Hex under the mouse, or `null`. */
  readonly hover: HexIndex | null;
}

/** Options of {@link MapRenderer}. */
export interface RendererOptions {
  readonly canvas: HTMLCanvasElement;
  /** Element whose width the map fills (observed for resizes). */
  readonly container: HTMLElement;
  readonly frame: () => RenderFrame;
  readonly effects: EffectQueue;
  readonly reducedMotion: () => boolean;
  /** Largest map height in CSS px for the current viewport. */
  readonly maxHeight: () => number;
  /** Clock (default `performance.now`). */
  readonly now?: () => number;
}

/** Draws the map; see the module comment. */
export class MapRenderer {
  readonly #o: RendererOptions;
  readonly #ctx: CanvasRenderingContext2D | null;
  #layout: HexLayout | null = null;
  #dpr = 1;
  #terrain: AnyCanvas | null = null;
  #terrainKey = '';
  #hatch: CanvasPattern | null = null;
  #dirty = true;
  #raf = 0;
  #observer: ResizeObserver | null = null;

  constructor(options: RendererOptions) {
    this.#o = options;
    this.#ctx = options.canvas.getContext('2d');
  }

  /** Current layout (CSS px), or `null` before the first resize. */
  get layout(): HexLayout | null {
    return this.#layout;
  }

  /** Starts observing the container and the animation loop. */
  start(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.#observer = new ResizeObserver(() => {
        this.resize();
      });
      this.#observer.observe(this.#o.container);
    }
    this.resize();
    const loop = (): void => {
      this.#raf = requestAnimationFrame(loop);
      this.#tick();
    };
    this.#raf = requestAnimationFrame(loop);
  }

  /** Stops the loop and the observer. */
  stop(): void {
    cancelAnimationFrame(this.#raf);
    this.#observer?.disconnect();
  }

  /** Requests a redraw on the next frame. */
  invalidate(): void {
    this.#dirty = true;
  }

  /** Re-fits the map to its container and viewport. */
  resize(): void {
    const v = this.#o.frame().view;
    const style = getComputedStyle(this.#o.container);
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const availW = Math.max(120, this.#o.container.clientWidth - (padX || 0));
    const layout = fitLayout(v.width, v.height, availW, this.#o.maxHeight(), { pad: 8 });
    const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio || 1));
    const canvas = this.#o.canvas;
    const w = Math.round(layout.width * dpr);
    const h = Math.round(layout.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${layout.width}px`;
    canvas.style.height = `${layout.height}px`;
    if (dpr !== this.#dpr && this.#ctx) {
      this.#hatch = null;
    }
    this.#layout = layout;
    this.#dpr = dpr;
    this.#dirty = true;
  }

  /** The hex under a client (viewport) point, or `null`. */
  hexAtClient(clientX: number, clientY: number): HexIndex | null {
    const layout = this.#layout;
    if (!layout) return null;
    const r = this.#o.canvas.getBoundingClientRect();
    const sx = r.width > 0 ? layout.width / r.width : 1;
    const sy = r.height > 0 ? layout.height / r.height : 1;
    return pixelToHex(layout, (clientX - r.left) * sx, (clientY - r.top) * sy);
  }

  /** Client (viewport) coordinates of a hex centre (used by tests and scrolling). */
  clientPointOf(hex: HexIndex): Point | null {
    const layout = this.#layout;
    if (!layout) return null;
    const r = this.#o.canvas.getBoundingClientRect();
    const c = hexCenter(layout, hex);
    return {
      x: r.left + (c.x * r.width) / layout.width,
      y: r.top + (c.y * r.height) / layout.height,
    };
  }

  #tick(): void {
    const now = (this.#o.now ?? (() => performance.now()))();
    const frame = this.#o.frame();
    const animating =
      this.#o.effects.busy(now) ||
      (!this.#o.reducedMotion() &&
        frame.view.units.some((u) => u.kind === 'recon' && u.uav.status === 'flying'));
    if (!this.#dirty && !animating) return;
    this.#dirty = false;
    this.draw(frame, now);
  }

  /** Draws one frame. */
  draw(frame: RenderFrame, now: number): void {
    const ctx = this.#ctx;
    const layout = this.#layout;
    if (!ctx || !layout) return;
    const v = frame.view;
    if (v.width !== layout.cols || v.height !== layout.rows) {
      this.resize();
      return;
    }
    const dpr = this.#dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, layout.width, layout.height);
    ctx.drawImage(this.#terrainLayer(v, layout, dpr), 0, 0, layout.width, layout.height);
    this.#hatch ??= makeHatchPattern(ctx, dpr);

    const reduced = this.#o.reducedMotion();
    const effects = this.#o.effects;
    const s = layout.size;
    const sel = frame.selection;

    drawSectors(ctx, layout, v);
    if (frame.showMemory) drawMemory(ctx, layout, v);
    drawFog(ctx, layout, v, this.#hatch);
    if (frame.showSapperRisk === true) drawSapperRisk(ctx, layout, v.recentTruckHexes);
    if (frame.mode.kind !== 'none') drawTargets(ctx, layout, frame.targets, frame.mode.kind);

    // Range of the selected unit.
    const selUnit = sel?.kind === 'unit' ? v.units.find((u) => u.id === sel.id) : undefined;
    const selHex = selUnit ? unitMapHex(selUnit) : null;
    if (selUnit && selHex !== null && frame.mode.kind === 'none') {
      const r = v.rules;
      switch (selUnit.kind) {
        case 'fpv':
          drawRange(ctx, layout, selHex, r.units.fpv.range, MAP.range, 'rgba(91, 156, 255, 0.07)');
          break;
        case 'recon':
          drawRange(
            ctx,
            layout,
            selHex,
            r.units.recon.uavRange,
            'rgba(140, 185, 255, 0.6)',
            null,
            true,
          );
          break;
        case 'outpost':
          drawRange(
            ctx,
            layout,
            selHex,
            r.sensors.groundRange,
            'rgba(160, 220, 150, 0.8)',
            null,
            true,
          );
          break;
        default:
          break;
      }
    }
    drawThreats(ctx, layout, v);
    drawUavAreas(ctx, layout, v);
    drawPlannedUavAreas(ctx, layout, v);

    // Entity positions (tweens and stacking).
    const truckPos = this.#truckPositions(v, layout, now);
    const enemyPos = this.#enemyPositions(v, layout, now);
    drawRoutes(ctx, layout, v.trucks, new Map([...truckPos].map(([id, t]) => [id, t.p])));
    drawDeployRoutes(ctx, layout, v.units);

    // Unit-first striking (DESIGN.md 6.2): the selected FPV spot's targets.
    const fpvTargets: StrikeTargetMark[] = [];
    if (selUnit?.kind === 'fpv' && frame.mode.kind === 'none') {
      for (const t of strikeTargets(v, selUnit.id)) {
        let pos = hexCenter(layout, t.hex);
        if (t.kind === 'enemy') {
          const p = enemyPos.get(t.id) ?? pos;
          const kind = v.enemies.find((e) => e.id === t.id)?.kind ?? '';
          pos = flies(v, kind) ? { x: p.x, y: p.y - s * AIR_LIFT } : p;
        } else {
          pos = minePoint(pos, s);
        }
        fpvTargets.push({ hex: t.hex, pos, chance: t.chance });
      }
      drawStrikeTargets(ctx, layout, selUnit.hex, fpvTargets);
    }
    // Gold brackets: strikable by the selected spot, or by any spot when no spot is selected.
    const fpvId = selUnit?.kind === 'fpv' ? selUnit.id : null;
    if (sel?.kind === 'enemy') {
      const p = enemyPos.get(sel.id);
      const enemy = v.enemies.find((e) => e.id === sel.id);
      if (p && enemy) {
        const air = flies(v, enemy.kind);
        const target = air ? { x: p.x, y: p.y - s * AIR_LIFT } : p;
        drawStrikeLines(ctx, layout, v, enemy.strikers, target);
      }
    } else if (sel?.kind === 'mine') {
      const mine = v.mines.find((m) => m.hex === sel.hex);
      if (mine) {
        const target = minePoint(hexCenter(layout, mine.hex), s);
        drawStrikeLines(ctx, layout, v, mine.strikers, target);
      }
    }

    drawWarehouse(
      ctx,
      hexCenter(layout, v.warehouse),
      s,
      v.warehouseHits,
      v.warehouseMaxHits,
      v.fleet.idle,
    );
    const pc = {
      size: s,
      phase: v.phase,
      fpvMax: v.rules.units.fpv.maxStock,
      fpvLaunches: v.rules.units.fpv.launchesPerTurn,
      outpostMaxHp: v.rules.units.outpost.maxHp,
    };
    // A unit that is not ready (planned, packing, on the way, digging in)
    // is drawn faded and tagged with its state (DESIGN.md 6.6); units on
    // the way can share a hex, so later ones are drawn shifted.
    const unitPos = new Map<number, Point>();
    const perHex = new Map<HexIndex, number>();
    for (const u of v.units) {
      const hex = unitMapHex(u);
      const n = perHex.get(hex) ?? 0;
      perHex.set(hex, n + 1);
      const c = hexCenter(layout, hex);
      const p = n === 0 ? c : { x: c.x + s * 0.4 * n, y: c.y - s * 0.3 * n };
      unitPos.set(u.id, p);
      ctx.globalAlpha = u.deploy === 'ready' ? 1 : 0.55;
      drawUnit(ctx, u, p, pc);
    }
    ctx.globalAlpha = 1;
    const capacity = v.rules.logistics.truckCapacity;
    for (const t of v.trucks) {
      const pos = truckPos.get(t.id);
      if (pos) drawTruck(ctx, t, pos.p, s, pos.angle, capacity);
    }
    for (const m of v.lastSeen) {
      drawLastSeen(ctx, m, hexCenter(layout, m.hex), s, enemyLetter(m.enemyKind, v.rules));
    }
    // Ground enemies, then revealed mines (on top, so an enemy standing on
    // a mine does not hide it), then airborne enemies above everything.
    const paintEnemy = (e: (typeof v.enemies)[number], airborne: boolean): void => {
      const p = enemyPos.get(e.id);
      if (!p) return;
      drawEnemy(ctx, e, p, {
        size: s,
        letter: enemyLetter(e.kind, v.rules),
        selected: sel?.kind === 'enemy' && sel.id === e.id,
        strikable:
          fpvId !== null ? e.strikers.includes(fpvId) : v.phase === 'wave' && e.strikers.length > 0,
        airborne,
        minelayer: v.rules.enemies[e.kind].minelayer !== null,
      });
    };
    for (const e of v.enemies) if (!flies(v, e.kind)) paintEnemy(e, false);
    for (const m of v.mines) {
      drawMine(ctx, hexCenter(layout, m.hex), {
        size: s,
        selected: sel?.kind === 'mine' && sel.hex === m.hex,
        strikable:
          fpvId !== null ? m.strikers.includes(fpvId) : v.phase === 'wave' && m.strikers.length > 0,
        // With a spot selected, its own odds are drawn by drawStrikeOdds instead.
        odds: v.phase === 'wave' && fpvId === null ? pct(m.strikeChance) : null,
      });
    }
    for (const e of v.enemies) if (flies(v, e.kind)) paintEnemy(e, true);
    drawUavs(ctx, layout, v, now, reduced);
    drawStrikeOdds(ctx, layout, fpvTargets);

    // Selection and hover.
    if (frame.hover !== null && frame.mode.kind === 'none') {
      drawHexOutline(ctx, layout, frame.hover, MAP.hover, Math.max(1.5, s * 0.07));
    }
    if (frame.hover !== null && frame.mode.kind !== 'none' && frame.targets.has(frame.hover)) {
      drawHexOutline(ctx, layout, frame.hover, MAP.select, Math.max(2, s * 0.12));
    }
    if (sel) {
      let hex: HexIndex | null = null;
      if (sel.kind === 'unit') hex = selHex;
      else if (sel.kind === 'warehouse') hex = v.warehouse;
      else if (sel.kind === 'hex') hex = sel.hex;
      if (hex !== null) drawHexOutline(ctx, layout, hex, MAP.select, Math.max(2, s * 0.13));
      if (sel.kind === 'truck') {
        const p = truckPos.get(sel.id)?.p;
        if (p) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, s * 0.62, 0, Math.PI * 2);
          ctx.strokeStyle = MAP.select;
          ctx.lineWidth = Math.max(2, s * 0.1);
          ctx.stroke();
        }
      }
    }

    drawDeployTags(ctx, layout, v.units, (u) => deployStatusText(u, v.warehouse), unitPos);
    drawEffects(ctx, layout, effects.active(now), now, reduced);
  }

  /** The cached terrain layer, redrawn when the map, size or pixel ratio changes. */
  #terrainLayer(v: PlayerView, layout: HexLayout, dpr: number): AnyCanvas {
    const key = `${String(v.seed)}|${v.width}x${v.height}|${layout.size.toFixed(3)}|${dpr}|${v.terrain.join('')}`;
    if (this.#terrain && key === this.#terrainKey) {
      return this.#terrain;
    }
    const w = Math.round(layout.width * dpr);
    const h = Math.round(layout.height * dpr);
    const { canvas, ctx } = offscreenCanvas(w, h);
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawTerrain(ctx, layout, { terrain: v.terrain, seed: String(v.seed) });
    }
    this.#terrain = canvas;
    this.#terrainKey = key;
    return canvas;
  }

  /** Where each truck in transit is drawn and which way it faces. */
  #truckPositions(
    v: PlayerView,
    layout: HexLayout,
    now: number,
  ): Map<number, { p: Point; angle: number }> {
    const out = new Map<number, { p: Point; angle: number }>();
    const s = layout.size;
    const occupied = new Set<HexIndex>(v.units.map(unitMapHex));
    occupied.add(v.warehouse);
    const perHex = new Map<HexIndex, number>();
    for (const t of v.trucks) {
      const move = this.#o.effects.movement(truckKey(t.id), now);
      if (t.status === 'idle' && !move) continue;
      if (move) {
        const p = alongPath(layout, move.path, move.t) ?? hexCenter(layout, t.hex);
        out.set(t.id, { p, angle: pathAngle(layout, move.path, move.t) });
        continue;
      }
      const n = perHex.get(t.hex) ?? 0;
      perHex.set(t.hex, n + 1);
      const c = hexCenter(layout, t.hex);
      const shift = occupied.has(t.hex) ? 1 : n > 0 ? 0.6 : 0;
      const p = {
        x: c.x + s * 0.5 * shift + n * s * 0.3,
        y: c.y + s * 0.48 * shift - n * s * 0.25,
      };
      const next = t.route?.[0];
      let angle = 0;
      if (next !== undefined) {
        const q = hexCenter(layout, next);
        angle = Math.atan2(q.y - c.y, q.x - c.x);
      }
      out.set(t.id, { p, angle });
    }
    return out;
  }

  /**
   * The ground point of each detected enemy. Two ground enemies on a hex sit
   * side by side; airborne ones (not limited by stacking) fan out sideways
   * from the centre and are lifted when drawn.
   */
  #enemyPositions(v: PlayerView, layout: HexLayout, now: number): Map<number, Point> {
    const out = new Map<number, Point>();
    const key = (hex: HexIndex, air: boolean): string => `${hex}${air ? 'a' : 'g'}`;
    const counts = new Map<string, number>();
    for (const e of v.enemies) {
      const k = key(e.hex, flies(v, e.kind));
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    for (const e of v.enemies) {
      const move = this.#o.effects.movement(enemyKey(e.id), now);
      if (move) {
        out.set(e.id, alongPath(layout, move.path, move.t) ?? hexCenter(layout, e.hex));
        continue;
      }
      const c = hexCenter(layout, e.hex);
      const k = key(e.hex, flies(v, e.kind));
      const total = counts.get(k) ?? 1;
      const i = seen.get(k) ?? 0;
      seen.set(k, i + 1);
      const dx = total > 1 ? (i - (total - 1) / 2) * layout.size * 0.68 : 0;
      out.set(e.id, { x: c.x + dx, y: c.y });
    }
    return out;
  }
}

/** True if enemies of this kind fly (scout drones; DESIGN.md 5.27). */
function flies(v: PlayerView, kind: string): boolean {
  const defs = v.rules.enemies as Readonly<Partial<Record<string, { movement: string }>>>;
  return defs[kind]?.movement === 'air';
}

/** Direction of travel at fraction `t` of a hex path (radians, 0 = east). */
function pathAngle(layout: HexLayout, path: readonly HexIndex[], t: number): number {
  if (path.length < 2) return 0;
  const f = Math.max(0, Math.min(1, t)) * (path.length - 1);
  const i = Math.min(path.length - 2, Math.floor(f));
  const a = hexCenter(layout, path[i] ?? 0);
  const b = hexCenter(layout, path[i + 1] ?? 0);
  return Math.atan2(b.y - a.y, b.x - a.x);
}
