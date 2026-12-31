/**
 * The map renderer: a full-bleed canvas the size of the screen, a camera
 * that pans and zooms over a map of any size (DESIGN.md 6.7), the painted
 * terrain from a tile cache, and the dynamic layers drawn every frame they
 * change.
 *
 * Layer order (bottom to top): terrain (cached tiles) -> spawn sectors /
 * intel -> enemy memory -> fog of war -> sapper risk -> build / move / aim
 * targets -> the selected game unit's reach -> contextual threat rings ->
 * UAV areas (current, then next turn) -> truck routes -> deployment routes
 * -> faint lines from the FPV spots that can reach a selected target ->
 * no-route rims -> warehouse -> game units -> trucks -> last-seen markers ->
 * ground enemy units -> revealed mines -> airborne enemy units -> orbiting
 * UAVs -> the action line and target brackets -> selection and hover ->
 * effects -> the approach glow at the screen edges.
 *
 * Chips (hit chances, badges) and the off-screen arrows are DOM elements
 * (`ui/map-layer.ts`) so they are real buttons with 40 x 40 px targets; the
 * renderer reports where everything was drawn through `onScene` after each
 * frame.
 *
 * The renderer reads a {@link RenderFrame} (the player's view plus UI state)
 * through a callback; it never sees the engine state. It redraws only when
 * marked dirty, while effects or a camera move run, while terrain tiles are
 * still being painted, or while something pulses (unless reduced motion is
 * on; at a lower frame rate). Terrain is not painted while the player zooms,
 * and little while they pan, so the camera stays smooth (docs/RENDERING.md).
 *
 * @module
 */
import {
  getGrid,
  hexesWithin,
  type EnemyView,
  type HexIndex,
  type PlayerView,
  type TruckView,
  type UnitKind,
} from '../../core/index.ts';
import { unitMapHex, type ChosenTarget, type Selection, type UiMode } from '../controller.ts';
import { enemyKey, truckKey, unitKey, type EffectQueue } from '../effects.ts';
import { shortKind, type Labels } from '../labels.ts';
import { uavReach, uavsInDanger } from '../missions.ts';
import { searchArea } from '../scouting.ts';
import { strikeTargets, type StrikeTarget } from '../targets.ts';
import { txt } from '../i18n/index.ts';
import { enemyKindName, enemyLetter } from '../text.ts';
import { MAP } from '../theme.ts';
import {
  cameraLayout,
  centredOn,
  clampCamera,
  fieldBox,
  fieldOnScreen,
  fitCamera,
  freeRect,
  rightEdge,
  hexesInRange,
  hexWorld,
  NO_INSETS,
  openingCamera,
  revealHex,
  sameCamera,
  showHexes,
  toWorld,
  viewCentre,
  visibleRange,
  zoomAt,
  zoomLimits,
  type Camera,
  type Insets,
  type Rect,
  type Viewport,
} from './camera.ts';
import { diamondPath, roundRectPath } from './draw.ts';
import { drawEffects } from './fx.ts';
import {
  alongPath,
  hexCenter,
  pathDirection,
  pixelToHex,
  SQRT3,
  type HexLayout,
  type Point,
} from './layout.ts';
import {
  drawActionLine,
  drawApproach,
  drawDeployRoutes,
  drawFog,
  drawHexOutline,
  drawHexSelection,
  drawMemory,
  drawNoRouteRim,
  drawMissionLine,
  drawMissionPoints,
  drawPlannedUavAreas,
  drawPointArea,
  drawRoutes,
  drawAreaLine,
  drawSapperRisk,
  drawSearchedAreas,
  drawSectors,
  drawStrikeLines,
  drawTargets,
  drawThreats,
  drawUavAreas,
  drawUavReach,
  drawUavs,
  drawUnitReach,
  makeHatchPattern,
  uavFlight,
  type ApproachSide,
  type UavFlight,
} from './overlays.ts';
import { baseRadius, loadPieces, pieceSize } from './pieces.ts';
import {
  AIR_LIFT,
  brackets,
  drawEnemy,
  drawEnemyTags,
  drawLastSeen,
  drawMine,
  drawPlannedTag,
  drawPlannedUnit,
  drawTruck,
  drawTruckTags,
  drawUnit,
  drawUnitTags,
  drawWreck,
  drawWarehouse,
  drawWarehouseTags,
  minePoint,
  PAIR_SCALE,
  tokenHalf,
  tokenScale,
  type EnemyLook,
  type EnemyPaint,
} from './symbols.ts';
import { FrameStats } from './frame-stats.ts';
import { TerrainCache } from './terrain-cache.ts';

/** Everything the renderer draws in one frame. */
export interface RenderFrame {
  readonly view: PlayerView;
  readonly mode: UiMode;
  readonly selection: Selection | null;
  /** The target chosen for the selected FPV spot, or `null`. */
  readonly target?: ChosenTarget | null;
  /** Per-kind unit numbers (`FPV 4`); optional for tests. */
  readonly labels?: Labels;
  readonly showMemory: boolean;
  /** The "Sapper risk" overlay is on (optional; default off). */
  readonly showSapperRisk?: boolean;
  /** The game unit just placed or moved in planning, on its new hex, or `null`. */
  readonly placed?: { readonly kind: UnitKind; readonly hex: HexIndex } | null;
  /** Hexes a tap would act on in the current mode. */
  readonly targets: ReadonlySet<HexIndex>;
  /** Hex under the mouse, or `null`. */
  readonly hover: HexIndex | null;
  /** Hex of the terrain pill (outlined like a selection), or `null`. */
  readonly pill?: HexIndex | null;
}

/** Where things were drawn in the last frame, in CSS px of the stage. */
export interface MapScene {
  readonly camera: Camera;
  readonly viewport: Viewport;
  /** The part of the screen the chrome leaves free. */
  readonly free: Rect;
  readonly layout: HexLayout;
  /** Size of the pieces (1 at hex radius 26) and half the width of a base (chips sit outside it). */
  readonly k: number;
  readonly half: number;
  /** Drawn centre of each game unit, enemy unit (lifted if airborne), mine and truck. */
  readonly units: ReadonlyMap<number, Point>;
  readonly enemies: ReadonlyMap<number, Point>;
  readonly mines: ReadonlyMap<HexIndex, Point>;
  readonly trucks: ReadonlyMap<number, Point>;
  readonly warehouse: Point;
}

/** Options of {@link MapRenderer}. */
export interface RendererOptions {
  readonly canvas: HTMLCanvasElement;
  /** The stage the canvas fills (observed for resizes). */
  readonly container: HTMLElement;
  readonly frame: () => RenderFrame;
  readonly effects: EffectQueue;
  readonly reducedMotion: () => boolean;
  /** Screen space covered by the chrome now (default none). */
  readonly insets?: () => Insets;
  /** Called after every drawn frame with where things are. */
  readonly onScene?: (scene: MapScene) => void;
  /** Clock (default `performance.now`). */
  readonly now?: () => number;
}

/** A camera move in progress. */
interface CameraTween {
  readonly from: Camera;
  readonly to: Camera;
  readonly start: number;
  readonly ms: number;
}

/** Most device pixels per CSS pixel drawn; more costs time and is hard to see. */
export const MAX_DPR = 2;
/** The camera counts as moving until this long after its last change, in ms. */
export const SETTLE_MS = 140;
/** While panning, a terrain tile is painted at most this often, in ms. */
const PAN_PAINT_MS = 90;
/** Time between frames when only pulses, fires or orbiting UAVs move, in ms. */
const AMBIENT_MS = 30;

/** Draws the map; see the module comment. */
export class MapRenderer {
  readonly #o: RendererOptions;
  readonly #ctx: CanvasRenderingContext2D | null;
  #cam: Camera | null = null;
  #vp: Viewport = { width: 1, height: 1, insets: NO_INSETS };
  #mapKey = '';
  #dpr = 1;
  #terrain: TerrainCache | null = null;
  #hatch: CanvasPattern | null = null;
  #dirty = true;
  #tween: CameraTween | null = null;
  #raf = 0;
  #observer: ResizeObserver | null = null;
  #scene: MapScene | null = null;
  readonly #stats = new FrameStats();
  /** When the camera last zoomed and panned, a tile was last painted, a frame drawn. */
  #zoomedAt = -Infinity;
  #pannedAt = -Infinity;
  #paintedAt = -Infinity;
  #drawnAt = -Infinity;

  constructor(options: RendererOptions) {
    this.#o = options;
    this.#ctx = options.canvas.getContext('2d');
    loadPieces(() => {
      this.#dirty = true;
    });
  }

  /** The camera (CSS px), or `null` before the first resize. */
  get camera(): Camera | null {
    return this.#cam;
  }

  /** The screen and the chrome over it, as of the last frame. */
  get viewport(): Viewport {
    return this.#vp;
  }

  /** The layout of the camera (screen coordinates), or `null` before the first resize. */
  get layout(): HexLayout | null {
    const cam = this.#cam;
    if (!cam) return null;
    const v = this.#o.frame().view;
    return cameraLayout(v.width, v.height, cam, this.#vp.width, this.#vp.height);
  }

  /** Where things were drawn in the last frame. */
  get scene(): MapScene | null {
    return this.#scene;
  }

  /** The terrain cache (the minimap draws its overview). */
  get terrain(): TerrainCache | null {
    return this.#terrain;
  }

  /** Frame times of the last second (the menu's Speed readout). */
  get stats(): FrameStats {
    return this.#stats;
  }

  /** Starts observing the stage and the animation loop. */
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
      this.#stats.tick(this.#now());
      this.#tick();
    };
    this.#raf = requestAnimationFrame(loop);
  }

  /** Stops the loop and the observer. */
  stop(): void {
    cancelAnimationFrame(this.#raf);
    this.#observer?.disconnect();
  }

  /** Requests a redraw on the next frame (the chrome may have moved, too). */
  invalidate(): void {
    this.#dirty = true;
  }

  /** Sizes the canvas to the stage and keeps the map where it was. */
  resize(): void {
    const el = this.#o.container;
    const width = Math.max(1, el.clientWidth || window.innerWidth);
    const height = Math.max(1, el.clientHeight || window.innerHeight);
    const dpr = Math.max(1, Math.min(MAX_DPR, globalThis.devicePixelRatio || 1));
    const canvas = this.#o.canvas;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (dpr !== this.#dpr) this.#hatch = null;
    this.#dpr = dpr;
    const before = this.#vp;
    const cam = this.#cam;
    this.#vp = { width, height, insets: this.#insets() };
    if (cam) {
      // Keep the world point at the centre of the free area where it was.
      const centre = viewCentre(cam, before);
      this.#cam = this.#clamp(centredOn(centre, cam.size, this.#vp));
    }
    this.#dirty = true;
  }

  // ---- camera --------------------------------------------------------------

  /** Shows the whole map in the free area. */
  fit(): void {
    const v = this.#o.frame().view;
    this.#refreshViewport();
    this.#moveTo(fitCamera(v.width, v.height, this.#vp));
  }

  /** Zooms by `factor` around a stage point (default: the centre of the free area). */
  zoomBy(factor: number, at?: Point, animate = true): void {
    const cam = this.#cam;
    if (!cam) return;
    const v = this.#o.frame().view;
    const r = freeRect(this.#vp);
    const p = at ?? { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    const base = this.#tween?.to ?? cam;
    const next = this.#clamp(zoomAt(base, factor, p, zoomLimits(v.width, v.height, this.#vp)));
    if (animate) this.#moveTo(next);
    else this.#set(next);
  }

  /** Pans by a screen offset (drag). */
  panBy(dx: number, dy: number): void {
    const cam = this.#cam;
    if (!cam) return;
    this.#tween = null;
    this.#set(this.#clamp({ size: cam.size, x: cam.x + dx, y: cam.y + dy }));
  }

  /** Pans as little as needed so that a hex is clear of the chrome. */
  reveal(hex: HexIndex): void {
    const cam = this.#tween?.to ?? this.#cam;
    if (!cam) return;
    const v = this.#o.frame().view;
    this.#refreshViewport();
    const pad = Math.max(44, tokenHalf(cam.size) + 34);
    const next = this.#clamp(revealHex(cam, v.width, hex, this.#vp, pad));
    if (!sameCamera(next, cam)) this.#moveTo(next);
  }

  /** Brings a group of hexes into view, e.g. a wing's reach while its mission is planned. */
  showArea(hexes: readonly HexIndex[]): void {
    const cam = this.#tween?.to ?? this.#cam;
    if (!cam || hexes.length === 0) return;
    this.#refreshViewport();
    const next = this.#clamp(showHexes(cam, this.#o.frame().view.width, hexes, this.#vp));
    if (!sameCamera(next, cam)) this.#moveTo(next);
  }

  /** Centres the free area on a world point (hex radii), e.g. from the minimap. */
  centreOn(world: Point, animate = false): void {
    const cam = this.#cam;
    if (!cam) return;
    const next = this.#clamp(centredOn(world, cam.size, this.#vp));
    if (animate) this.#moveTo(next);
    else {
      this.#tween = null;
      this.#set(next);
    }
  }

  #set(cam: Camera): void {
    if (this.#cam && sameCamera(this.#cam, cam)) return;
    this.#moved(this.#cam, cam);
    this.#cam = cam;
    this.#dirty = true;
  }

  /** Notes a camera change: terrain painting waits until the camera settles. */
  #moved(from: Camera | null, to: Camera): void {
    if (from && from.size !== to.size) this.#zoomedAt = this.#now();
    else this.#pannedAt = this.#now();
  }

  /** Terrain tiles that may be painted in this frame. */
  #maxPaint(now: number): number {
    if (now - this.#zoomedAt < SETTLE_MS) return 0;
    if (now - this.#pannedAt < SETTLE_MS) return now - this.#paintedAt < PAN_PAINT_MS ? 0 : 1;
    return Infinity;
  }

  #moveTo(cam: Camera): void {
    const from = this.#cam;
    if (!from || this.#o.reducedMotion()) {
      this.#tween = null;
      this.#set(cam);
      return;
    }
    this.#tween = { from, to: cam, start: this.#now(), ms: 220 };
    this.#dirty = true;
  }

  #clamp(cam: Camera): Camera {
    const v = this.#o.frame().view;
    return clampCamera(cam, v.width, v.height, this.#vp);
  }

  #insets(): Insets {
    return this.#o.insets?.() ?? NO_INSETS;
  }

  #refreshViewport(): void {
    const i = this.#insets();
    const o = this.#vp.insets;
    if (
      i.top !== o.top ||
      i.right !== o.right ||
      i.bottom !== o.bottom ||
      i.left !== o.left ||
      i.gap?.from !== o.gap?.from ||
      i.gap?.to !== o.gap?.to
    ) {
      this.#vp = { ...this.#vp, insets: i };
    }
  }

  #now(): number {
    return (this.#o.now ?? (() => performance.now()))();
  }

  // ---- hit testing ---------------------------------------------------------

  /** The hex under a client (viewport) point, or `null`. */
  hexAtClient(clientX: number, clientY: number): HexIndex | null {
    const layout = this.layout;
    if (!layout) return null;
    const r = this.#o.canvas.getBoundingClientRect();
    return pixelToHex(layout, clientX - r.left, clientY - r.top);
  }

  /** A client point as a stage point. */
  stagePoint(clientX: number, clientY: number): Point {
    const r = this.#o.canvas.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  /** Client (viewport) coordinates of a hex centre (used by tests). */
  clientPointOf(hex: HexIndex): Point | null {
    const layout = this.layout;
    if (!layout) return null;
    const r = this.#o.canvas.getBoundingClientRect();
    const c = hexCenter(layout, hex);
    return { x: r.left + c.x, y: r.top + c.y };
  }

  // ---- frame ---------------------------------------------------------------

  #tick(): void {
    const now = this.#now();
    const frame = this.#o.frame();
    const reduced = this.#o.reducedMotion();
    const tw = this.#tween;
    if (tw) {
      const t = Math.min(1, (now - tw.start) / tw.ms);
      const e = 1 - (1 - t) ** 3;
      const from = this.#cam;
      this.#cam = {
        size: tw.from.size + (tw.to.size - tw.from.size) * e,
        x: tw.from.x + (tw.to.x - tw.from.x) * e,
        y: tw.from.y + (tw.to.y - tw.from.y) * e,
      };
      if (t >= 1) {
        this.#cam = tw.to;
        this.#tween = null;
      }
      this.#moved(from, this.#cam);
      this.#dirty = true;
    }
    const v = frame.view;
    const animating =
      this.#o.effects.busy(now) ||
      (!reduced &&
        now - this.#drawnAt >= AMBIENT_MS &&
        (v.wrecks.some((w) => w.fresh) ||
          v.units.some(
            (u) =>
              (u.kind === 'recon' && u.uav.status === 'flying') ||
              (!u.reachable && u.deploy === 'ready'),
          )));
    if (!this.#dirty && !animating) return;
    this.#drawnAt = now;
    this.#dirty = false;
    this.#refreshViewport();
    const start = this.#now();
    this.draw(frame, now);
    this.#stats.drew(this.#now() - start, this.#terrain?.paintedCount ?? 0);
  }

  /** Draws one frame. */
  draw(frame: RenderFrame, now: number): void {
    const ctx = this.#ctx;
    if (!ctx) return;
    const v = frame.view;
    const key = `${String(v.seed)}|${v.width}x${v.height}`;
    if (key !== this.#mapKey) {
      this.#terrain = new TerrainCache({
        cols: v.width,
        rows: v.height,
        terrain: v.terrain,
        seed: String(v.seed),
      });
    }
    if (key !== this.#mapKey || !this.#cam) {
      // A new map: open on the warehouse.
      this.#mapKey = key;
      this.#vp = { ...this.#vp, insets: this.#insets() };
      this.#tween = null;
      this.#cam = openingCamera(v.width, v.height, this.#vp, hexWorld(v.width, v.warehouse));
    }
    const cam = this.#cam;
    const { width, height } = this.#vp;
    const dpr = this.#dpr;
    const layout = cameraLayout(v.width, v.height, cam, width, height);
    const s = cam.size;
    const k = tokenScale(s);
    const reduced = this.#o.reducedMotion();
    const sel = frame.selection;
    const free = freeRect(this.#vp);

    // Terrain, in device px.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = MAP.backdrop;
    ctx.fillRect(0, 0, this.#o.canvas.width, this.#o.canvas.height);
    const terrain = this.#terrain;
    if (terrain) {
      const before = terrain.paintedCount;
      const maxPaint = this.#maxPaint(now);
      if (!terrain.draw(ctx, cam, width, height, dpr, { maxPaint })) this.#dirty = true;
      if (terrain.paintedCount > before) this.#paintedAt = now;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.#hatch ??= makeHatchPattern(ctx, dpr);
    const visibleList = hexesInRange(
      visibleRange(cam, v.width, v.height, width, height, 1),
      v.width,
    );
    const visible = new Set(visibleList);

    drawSectors(ctx, layout, v);
    if (frame.showMemory) drawMemory(ctx, layout, v, visibleList);
    const veils = this.#o.effects.veils(now);
    drawFog(ctx, layout, v, this.#hatch, visibleList, veils);
    if (veils.length === 0) {
      const searches = v.units.flatMap((u) =>
        u.kind === 'fpv' && u.searched !== null ? [searchArea(v, u.searched)] : [],
      );
      drawSearchedAreas(ctx, layout, searches);
    }
    if (frame.showSapperRisk === true) drawSapperRisk(ctx, layout, v.recentTruckHexes);
    const placed = frame.placed ?? null;
    if (frame.mode.kind === 'build' || frame.mode.kind === 'move') {
      drawTargets(ctx, layout, frame.targets, visible, placed !== null);
    }

    // The selected game unit's reach.
    const selUnit = sel?.kind === 'unit' ? v.units.find((u) => u.id === sel.id) : undefined;
    const selHex = selUnit ? unitMapHex(selUnit) : null;
    if (selUnit && selHex !== null && frame.mode.kind === 'none') {
      drawUnitReach(ctx, layout, v, selUnit.kind, selHex);
    } else if (placed !== null) {
      drawUnitReach(ctx, layout, v, placed.kind, placed.hex, true);
    }
    if (selHex !== null && frame.mode.kind === 'scout') {
      const grid = getGrid(v.width, v.height);
      const range = hexesWithin(grid, selHex, v.rules.units.fpv.range);
      drawUavReach(ctx, layout, new Set(range), visible);
      const { hex } = frame.mode;
      if (hex !== null) drawAreaLine(ctx, layout, searchArea(v, hex));
    }
    const wing = selUnit?.kind === 'recon' ? selUnit : null;
    if (wing && (frame.mode.kind === 'aim' || frame.mode.kind === 'plan')) {
      drawUavReach(ctx, layout, new Set(uavReach(v, wing)), visible);
    }
    const selEnemy = sel?.kind === 'enemy' ? v.enemies.find((e) => e.id === sel.id) : undefined;
    drawThreats(ctx, layout, v, {
      aa: wing !== null,
      ew: selUnit?.kind === 'fpv',
      enemyId: selEnemy?.id ?? null,
    });
    const wingId = wing?.id ?? null;
    const danger = uavsInDanger(v);
    if (wing) drawMissionLine(ctx, layout, wing);
    const flights = new Map<number, UavFlight>();
    for (const u of v.units) {
      if (u.kind !== 'recon') continue;
      const f = this.#o.effects.flight(u.id, now);
      if (f) flights.set(u.id, uavFlight(layout, f.flight, f.t));
    }
    drawUavAreas(ctx, layout, v, wingId, flights);
    const planned = frame.mode.kind === 'plan' ? wing : null;
    drawPlannedUavAreas(ctx, layout, v, danger, wingId, planned !== null);
    if (planned) drawPointArea(ctx, layout, v, planned);

    // Entity positions (tweens and stacking).
    // Destroyed enemy units stay until the hit lands (they are no targets).
    // Those spotted later in the turn are not shown yet.
    const ghosts = this.#o.effects.ghosts(now);
    const hidden = this.#o.effects.hidden(now);
    const shown = hidden.size > 0 ? v.enemies.filter((e) => !hidden.has(e.id)) : v.enemies;
    const enemies = ghosts.length > 0 ? [...shown, ...ghosts] : shown;
    // Lost game units and trucks stay until their moment, too.
    const lost = this.#o.effects.lost(now);
    const units = lost.units.length > 0 ? [...v.units, ...lost.units] : v.units;
    const trucks = lost.trucks.length > 0 ? [...v.trucks, ...lost.trucks] : v.trucks;
    const truckPos = this.#truckPositions(v, trucks, layout, now);
    const {
      at: enemyGround,
      paired,
      dir: enemyDir,
    } = this.#enemyPositions(v, enemies, layout, now);
    const enemyAt = new Map<number, Point>();
    for (const e of v.enemies) {
      const g = enemyGround.get(e.id);
      if (g) enemyAt.set(e.id, flies(v, e.kind) ? { x: g.x, y: g.y - s * AIR_LIFT } : g);
    }
    const mineAt = new Map<HexIndex, Point>();
    for (const m of v.mines) mineAt.set(m.hex, minePoint(hexCenter(layout, m.hex), s));
    drawRoutes(ctx, layout, v.trucks, new Map([...truckPos].map(([id, t]) => [id, t.p])));
    drawDeployRoutes(ctx, layout, v.units);

    // Units (positions first: lines below need them).
    const unitPos = new Map<number, Point>();
    const perHex = new Map<HexIndex, number>();
    for (const u of units) {
      const hex = unitMapHex(u);
      const n = perHex.get(hex) ?? 0;
      perHex.set(hex, n + 1);
      const c = hexCenter(layout, hex);
      const move = this.#o.effects.movement(unitKey(u.id), now);
      const moving = move ? alongPath(layout, move.path, move.t) : null;
      unitPos.set(u.id, moving ?? (n === 0 ? c : { x: c.x + 12 * k * n, y: c.y - 9 * k * n }));
    }

    // Unit-first striking (DESIGN.md 6.2): the targets of the selected spot (or
    // hidden outpost) and the chosen one.
    const strikerId = selUnit?.kind === 'fpv' || selUnit?.kind === 'outpost' ? selUnit.id : null;
    const inReach: StrikeTarget[] =
      strikerId !== null && frame.mode.kind === 'none' ? strikeTargets(v, strikerId) : [];
    const choosing = inReach.length > 0;
    const chosen = frame.target ?? null;
    const isChosenEnemy = (id: number): boolean => chosen?.kind === 'enemy' && chosen.id === id;
    if (selEnemy && strikerId === null) {
      const p = enemyAt.get(selEnemy.id);
      if (p) drawStrikeLines(ctx, strikerPoints(selEnemy.strikers, unitPos), p, k);
    } else if (sel?.kind === 'mine') {
      const m = v.mines.find((x) => x.hex === sel.hex);
      const p = mineAt.get(sel.hex);
      if (m && p) drawStrikeLines(ctx, strikerPoints(m.strikers, unitPos), p, k);
    }

    // Selection: a white rim under the tokens.
    let selected: HexIndex | null = null;
    if (sel?.kind === 'unit') selected = selHex;
    else if (sel?.kind === 'warehouse') selected = v.warehouse;
    else if (sel?.kind === 'hex' || sel?.kind === 'mine') selected = sel.hex;
    else if (sel?.kind === 'enemy') selected = selEnemy?.hex ?? null;
    else if (sel === null && frame.pill !== undefined && frame.pill !== null) selected = frame.pill;
    if (selected !== null) drawHexSelection(ctx, layout, selected);

    // No truck route: pulsing orange rim on the unit's hex.
    const pulse = reduced ? 0.5 : (Math.sin(now / 320) + 1) / 2;
    for (const u of v.units) {
      if (u.reachable || u.deploy !== 'ready') continue;
      drawNoRouteRim(ctx, hexCenter(layout, u.hex), s, pulse);
    }

    const warehouse = hexCenter(layout, v.warehouse);
    const num = (id: number): number | null => frame.labels?.get(id)?.n ?? null;
    const nameOf = (id: number, kind: string): string => frame.labels?.name(id) ?? shortKind(kind);
    const pc = {
      size: s,
      phase: v.phase,
      fpvMax: v.rules.units.fpv.maxStock,
      fpvLaunches: v.rules.units.fpv.launchesPerTurn,
      outpostMaxHp: v.rules.units.outpost.maxHp,
      rechargeTurns: v.rules.units.recon.rechargeTurns,
    };
    for (const w of v.wrecks) {
      if (w.fresh && lost.hexes.has(w.hex)) continue; // not destroyed yet
      drawWreck(ctx, w, hexCenter(layout, w.hex), s, reduced ? null : now);
    }
    for (const m of [...v.lastSeen, ...this.#o.effects.oldMarkers(now)]) {
      if (!visible.has(m.hex)) continue;
      drawLastSeen(ctx, m, hexCenter(layout, m.hex), s, enemyLetter(m.enemyKind));
    }
    // Pieces stand up from their bases, so everything on the ground is drawn
    // from the back of the map to the front, and all tags after it.
    const pieces: { y: number; body: () => void; tags: () => void }[] = [];
    pieces.push({
      y: warehouse.y,
      body: () => {
        drawWarehouse(ctx, warehouse, s);
      },
      tags: () => {
        drawWarehouseTags(ctx, warehouse, s, v.warehouseHits, v.warehouseMaxHits, v.fleet.idle);
      },
    });
    for (const u of units) {
      const p = unitPos.get(u.id);
      if (!p) continue;
      const paint = { ...pc, num: num(u.id), name: nameOf(u.id, u.kind) };
      pieces.push({
        y: p.y,
        body: () => {
          drawUnit(ctx, u, p, paint);
        },
        tags: () => {
          drawUnitTags(ctx, u, p, paint);
        },
      });
      // A ready unit with a move order (planning): a ghost on its destination.
      if (u.deploy === 'ready' && u.destination !== null && u.destination !== v.warehouse) {
        const to = hexCenter(layout, u.destination);
        pieces.push({
          y: to.y,
          body: () => {
            drawPlannedUnit(ctx, u, to, s);
          },
          tags: () => {
            drawPlannedTag(ctx, to, paint);
          },
        });
      }
    }
    for (const t of trucks) {
      const pos = truckPos.get(t.id);
      if (!pos) continue;
      const picked = sel?.kind === 'truck' && sel.id === t.id;
      pieces.push({
        y: pos.p.y + (pos.shared ? s : 0),
        body: () => {
          drawTruck(ctx, t, pos.p, s, pos.dir, picked);
        },
        tags: () => {
          drawTruckTags(ctx, t, pos.p, s, num(t.id), nameOf(t.id, 'truck'));
        },
      });
    }
    // Ground enemy units, then revealed mines (on top, so a unit standing on
    // a mine does not hide it), then airborne enemy units above everything.
    const lookOf = (id: number): EnemyLook => {
      if (isChosenEnemy(id)) return 'target';
      if (choosing && !inReach.some((t) => t.kind === 'enemy' && t.id === id)) return 'dim';
      return 'muted';
    };
    const enemyPaint = (e: (typeof v.enemies)[number]): EnemyPaint => ({
      size: s,
      letter: enemyLetter(e.kind),
      name: enemyKindName(e.kind),
      look: lookOf(e.id),
      airborne: flies(v, e.kind),
      paired: paired.has(e.id),
      dir: enemyDir.get(e.id) ?? null,
      minelayer: v.rules.enemies[e.kind].minelayer !== null,
    });
    for (const e of enemies) {
      const p = enemyGround.get(e.id);
      if (!p || flies(v, e.kind)) continue;
      const paint = enemyPaint(e);
      pieces.push({
        y: p.y,
        body: () => {
          drawEnemy(ctx, e, p, paint);
        },
        tags: () => {
          drawEnemyTags(ctx, e, p, paint);
        },
      });
    }
    pieces.sort((a, b) => a.y - b.y);
    for (const piece of pieces) piece.body();
    for (const m of v.mines) {
      drawMine(ctx, hexCenter(layout, m.hex), {
        size: s,
        dim: choosing && !inReach.some((t) => t.kind === 'mine' && t.hex === m.hex),
      });
    }
    for (const piece of pieces) piece.tags();
    for (const e of enemies) {
      const p = enemyGround.get(e.id);
      if (!p || !flies(v, e.kind)) continue;
      const paint = enemyPaint(e);
      drawEnemy(ctx, e, p, paint);
      drawEnemyTags(ctx, e, p, paint);
    }
    if (wing) drawMissionPoints(ctx, layout, v, wing);
    drawUavs(ctx, layout, v, now, reduced, {
      num,
      selectedWing: wingId,
      unitPos,
      enemyPos: enemyAt,
      danger,
      flights,
    });

    // The action line and brackets of the chosen target.
    if (strikerId !== null && chosen) {
      const from = unitPos.get(strikerId);
      const to = chosen.kind === 'enemy' ? enemyAt.get(chosen.id) : mineAt.get(chosen.hex);
      if (from && to) {
        drawActionLine(ctx, from, to, k);
        const r = baseRadius(s);
        if (chosen.kind === 'mine') brackets(ctx, to, 15 * k, k);
        else if (paired.has(chosen.id)) brackets(ctx, to, r * PAIR_SCALE * 1.1, k * PAIR_SCALE);
        else brackets(ctx, { x: to.x, y: to.y - r * 0.16 }, r * 1.12, k);
      }
    }

    // Hover.
    if (frame.hover !== null && frame.mode.kind === 'none') {
      drawHexOutline(ctx, layout, frame.hover, MAP.hover, Math.max(1.2, s * 0.05));
    }
    if (frame.hover !== null && frame.mode.kind !== 'none' && frame.targets.has(frame.hover)) {
      drawHexOutline(ctx, layout, frame.hover, MAP.brass, Math.max(2, s * 0.1));
    }
    drawEffects(ctx, layout, this.#o.effects.active(now), now, reduced);
    if (v.phase !== 'over') {
      // The glow hugs the map's edges where the map is smaller than the screen.
      const edge = fieldOnScreen(cam, v.width, v.height, this.#vp);
      const east = rightEdge(cam, v.width, v.height, this.#vp);
      drawApproach(ctx, edge, approachSides(v, layout, edge, east));
    }

    const scene: MapScene = {
      camera: cam,
      viewport: this.#vp,
      free,
      layout,
      k: pieceSize(s) / 26,
      half: tokenHalf(s),
      units: unitPos,
      enemies: enemyAt,
      mines: mineAt,
      trucks: new Map([...truckPos].map(([id, t]) => [id, t.p])),
      warehouse,
    };
    this.#scene = scene;
    this.#o.onScene?.(scene);
  }

  // ---- minimap -------------------------------------------------------------

  /**
   * Draws the minimap into `canvas`: the terrain overview, the player's game
   * units and warehouse, detected enemy units, and the free area as a frame.
   */
  drawMinimap(canvas: HTMLCanvasElement): void {
    const cam = this.#cam;
    const ov = this.#terrain?.overview();
    if (!cam || !ov) return;
    const v = this.#o.frame().view;
    const cssW = canvas.clientWidth || 140;
    const box = fieldBox(v.width, v.height, 1);
    const cssH = Math.round((cssW * box.h) / box.w);
    const dpr = this.#dpr;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.height = `${cssH}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.drawImage(ov.canvas, 0, 0, cssW, cssH);
    const unit = cssW / box.w;
    const at = (hex: HexIndex): Point => {
      const w = hexWorld(v.width, hex);
      return { x: (w.x - box.x) * unit, y: (w.y - box.y) * unit };
    };
    const dot = Math.max(1.6, Math.min(4, unit * 0.45));
    for (const u of v.units) {
      const p = at(unitMapHex(u));
      roundRectPath(ctx, p.x - dot, p.y - dot, dot * 2, dot * 2, 1);
      ctx.fillStyle = u.deploy === 'ready' ? MAP.tileLight : MAP.bases.idle.light;
      ctx.fill();
    }
    const w = at(v.warehouse);
    roundRectPath(ctx, w.x - dot * 1.3, w.y - dot * 1.3, dot * 2.6, dot * 2.6, 1.5);
    ctx.fillStyle = MAP.ink;
    ctx.fill();
    for (const e of v.enemies) {
      const p = at(e.hex);
      diamondPath(ctx, p.x, p.y, dot * 1.3);
      ctx.fillStyle = MAP.threat;
      ctx.fill();
    }
    // The free area as a frame.
    const r = freeRect(this.#vp);
    const tl = toWorld(cam, { x: r.x, y: r.y });
    const br = toWorld(cam, { x: r.x + r.w, y: r.y + r.h });
    const x0 = Math.max(0, (tl.x - box.x) * unit);
    const y0 = Math.max(0, (tl.y - box.y) * unit);
    const x1 = Math.min(cssW, (br.x - box.x) * unit);
    const y1 = Math.min(cssH, (br.y - box.y) * unit);
    ctx.fillStyle = 'rgba(244, 241, 232, 0.12)';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = MAP.ink;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }

  /** The world point (hex radii) under a minimap point given in its CSS px. */
  minimapToWorld(canvas: HTMLCanvasElement, x: number, y: number): Point {
    const v = this.#o.frame().view;
    const box = fieldBox(v.width, v.height, 1);
    const unit = (canvas.clientWidth || 140) / box.w;
    return { x: box.x + x / unit, y: box.y + y / unit };
  }

  // ---- positions -----------------------------------------------------------

  /**
   * Where each truck in transit is drawn and which way it drives on the
   * screen. One that shares its hex with a unit (`shared`) stands low in it, in
   * front of the pieces of the next row.
   */
  #truckPositions(
    v: PlayerView,
    trucks: readonly TruckView[],
    layout: HexLayout,
    now: number,
  ): Map<number, { p: Point; dir: Point | null; shared: boolean }> {
    const out = new Map<number, { p: Point; dir: Point | null; shared: boolean }>();
    const k = tokenScale(layout.size);
    const occupied = new Set<HexIndex>(v.units.map(unitMapHex));
    occupied.add(v.warehouse);
    const perHex = new Map<HexIndex, number>();
    for (const t of trucks) {
      const move = this.#o.effects.movement(truckKey(t.id), now);
      if (t.status === 'idle' && !move) continue;
      if (move) {
        out.set(t.id, {
          p: alongPath(layout, move.path, move.t) ?? hexCenter(layout, t.hex),
          dir: pathDirection(layout, move.path, move.t),
          shared: false,
        });
        continue;
      }
      const n = perHex.get(t.hex) ?? 0;
      perHex.set(t.hex, n + 1);
      const c = hexCenter(layout, t.hex);
      const shift = occupied.has(t.hex) ? 1 : n > 0 ? 0.6 : 0;
      out.set(t.id, {
        p: { x: c.x + 14 * k * shift + n * 10 * k, y: c.y + 18 * k * shift - n * 8 * k },
        dir: pathDirection(layout, [t.hex, ...(t.route ?? [])], 0),
        shared: shift === 1,
      });
    }
    return out;
  }

  /**
   * The ground point of each detected enemy unit, those that share a hex with
   * another ground unit (drawn smaller), and the direction of those that move.
   * A pair stands side by side, the second one nearer; airborne units fan out
   * sideways and are lifted when drawn.
   */
  #enemyPositions(
    v: PlayerView,
    enemies: readonly EnemyView[],
    layout: HexLayout,
    now: number,
  ): { at: Map<number, Point>; paired: Set<number>; dir: Map<number, Point> } {
    const at = new Map<number, Point>();
    const paired = new Set<number>();
    const dir = new Map<number, Point>();
    const key = (hex: HexIndex, air: boolean): string => `${hex}${air ? 'a' : 'g'}`;
    const counts = new Map<string, number>();
    for (const e of enemies) {
      const kk = key(e.hex, flies(v, e.kind));
      counts.set(kk, (counts.get(kk) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    const size = pieceSize(layout.size);
    for (const e of enemies) {
      const air = flies(v, e.kind);
      const kk = key(e.hex, air);
      const total = counts.get(kk) ?? 1;
      if (total > 1 && !air) paired.add(e.id);
      const move = this.#o.effects.movement(enemyKey(e.id), now);
      if (move) {
        const d = pathDirection(layout, move.path, move.t);
        if (d) dir.set(e.id, d);
        at.set(e.id, alongPath(layout, move.path, move.t) ?? hexCenter(layout, e.hex));
        continue;
      }
      const c = hexCenter(layout, e.hex);
      const i = seen.get(kk) ?? 0;
      seen.set(kk, i + 1);
      const side = total > 1 ? i - (total - 1) / 2 : 0;
      at.set(e.id, { x: c.x + side * size * 0.8, y: c.y + (air ? 0 : side * size * 0.4) });
    }
    return { at, paired, dir };
  }
}

/** True if enemy units of this kind fly (scout drones; DESIGN.md 5.27). */
function flies(v: PlayerView, kind: string): boolean {
  const defs = v.rules.enemies as Readonly<Partial<Record<string, { movement: string }>>>;
  return defs[kind]?.movement === 'air';
}

/** Drawn positions of the given FPV spots. */
function strikerPoints(ids: readonly number[], pos: ReadonlyMap<number, Point>): Point[] {
  const out: Point[] = [];
  for (const id of ids) {
    const p = pos.get(id);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Screen edges where intel says enemy units enter (the approach glow): north
 * sectors on the top edge, west and east on the side edges, placed along the
 * edge where the sector is (clamped to `free`: the free area, or the part of
 * it the map covers; the east side to `east`, see `rightEdge`).
 */
export function approachSides(
  v: PlayerView,
  layout: HexLayout,
  free: Rect,
  east: ReturnType<typeof rightEdge>,
): ApproachSide[] {
  const out: ApproachSide[] = [];
  const s = layout.size;
  for (const id of v.intel.sectors) {
    const hexes = v.sectors[id];
    if (hexes.length === 0) continue;
    const pts = hexes.map((h) => hexCenter(layout, h));
    const label = txt.names.sectorOnMap[id];
    if (id === 'W' || id === 'E') {
      const ys = pts.map((p) => p.y);
      const edge = id === 'E' ? east : { at: free.x, from: free.y, to: free.y + free.h };
      const span = clampSpan(Math.min(...ys) - s, Math.max(...ys) + s, edge.from, edge.to, 90);
      out.push({ side: id === 'W' ? 'left' : 'right', at: edge.at, ...span, label });
    } else {
      const xs = pts.map((p) => p.x);
      const span = clampSpan(
        Math.min(...xs) - s * SQRT3 * 0.5,
        Math.max(...xs) + s * SQRT3 * 0.5,
        free.x,
        free.x + free.w,
        90,
      );
      out.push({ side: 'top', at: free.y, ...span, label });
    }
  }
  return out;
}

/** A span clamped into [lo, hi], at least `min` long (pushed to the nearer end if outside). */
function clampSpan(
  a: number,
  b: number,
  lo: number,
  hi: number,
  min: number,
): { from: number; to: number } {
  let from = Math.max(lo, Math.min(hi, a));
  let to = Math.max(lo, Math.min(hi, b));
  if (to - from < min) {
    const mid = Math.max(lo + min / 2, Math.min(hi - min / 2, (a + b) / 2));
    from = Math.max(lo, mid - min / 2);
    to = Math.min(hi, mid + min / 2);
  }
  return { from, to };
}
