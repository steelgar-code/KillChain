/**
 * Dynamic map overlays drawn every frame above the terrain layer: spawn
 * sectors and intel, the enemy memory heat map, fog of war, the "Sapper
 * risk" hexes, build / aim targets, the selected FPV spot's range and strike
 * targets, AA / EW threat rings of detected enemies, UAV loiter areas and
 * planned UAV areas (pending orders), truck routes, deployment routes and
 * tags of game units on the move (DESIGN.md 6.6) and strike lines.
 *
 * Every overlay reads only the {@link PlayerView} (plus UI state), so nothing
 * hidden can be drawn. Range rings use the player-visible rules; legal target
 * hexes come from the engine via the controller.
 *
 * @module
 */
import {
  getGrid,
  hexesWithin,
  type HexIndex,
  type PlayerView,
  type TruckView,
  type UnitView,
} from '../../core/index.ts';
import { MAP } from '../theme.ts';
import { hexPath, hexSetOutline, offscreenCanvas, type Ctx2D } from './draw.ts';
import { hexCenter, SQRT3, type HexLayout, type Point } from './layout.ts';
import { MAP_FONT, uavShape } from './symbols.ts';

/**
 * Spawn sectors: small inward chevrons on every spawn hex; during planning the
 * sectors named by intel are filled red with a hatched outline.
 */
export function drawSectors(ctx: Ctx2D, layout: HexLayout, view: PlayerView): void {
  const s = layout.size;
  const likely = new Set<HexIndex>();
  if (view.phase === 'planning') {
    for (const id of view.intel.sectors) {
      for (const h of view.sectors[id]) likely.add(h);
    }
  }
  for (const hexes of Object.values(view.sectors)) {
    for (const h of hexes) {
      const c = hexCenter(layout, h);
      if (likely.has(h)) {
        hexPath(ctx, c, s);
        ctx.fillStyle = MAP.intel;
        ctx.fill();
      }
      // Small arrowhead at the map edge pointing inward: "enemies enter here".
      const col = h % layout.cols;
      const row = Math.floor(h / layout.cols);
      const a =
        row === 0 ? Math.PI / 2 : col === 0 ? 0 : col === layout.cols - 1 ? Math.PI : Math.PI / 2;
      const r = s * 0.2;
      ctx.save();
      ctx.translate(c.x - Math.cos(a) * s * 0.55, c.y - Math.sin(a) * s * 0.55);
      ctx.rotate(a);
      ctx.fillStyle = likely.has(h) ? 'rgba(255, 225, 215, 0.95)' : MAP.spawnTick;
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.lineTo(-r * 0.7, -r);
      ctx.lineTo(-r * 0.3, 0);
      ctx.lineTo(-r * 0.7, r);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  if (likely.size > 0) {
    ctx.strokeStyle = 'rgba(255, 140, 120, 0.9)';
    ctx.lineWidth = Math.max(1.5, s * 0.09);
    hexSetOutline(ctx, layout, likely, s * 0.04);
  }
}

/** Enemy memory heat map with the value written on strong hexes (not colour alone). */
export function drawMemory(ctx: Ctx2D, layout: HexLayout, view: PlayerView): void {
  const s = layout.size;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(s * 0.42)}px ${MAP_FONT}`;
  for (let h = 0; h < view.danger.length; h++) {
    const d = view.danger[h] ?? 0;
    if (d <= 0.05) continue;
    const c = hexCenter(layout, h);
    hexPath(ctx, c, s);
    ctx.fillStyle = `rgba(200, 40, 20, ${Math.min(0.65, d * 0.13).toFixed(3)})`;
    ctx.fill();
    if (d >= 0.5) {
      const label = d >= 10 ? d.toFixed(0) : d.toFixed(1);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.strokeText(label, c.x, c.y + s * 0.55);
      ctx.fillStyle = '#ffd9cf';
      ctx.fillText(label, c.x, c.y + s * 0.55);
    }
  }
}

/** A small diagonal-hatch tile for fogged hexes (a pattern, so fog is not colour alone). */
export function makeHatchPattern(ctx: Ctx2D, dpr: number): CanvasPattern | null {
  const size = Math.max(4, Math.round(7 * dpr));
  const { canvas: tile, ctx: t } = offscreenCanvas(size, size);
  if (!t) return null;
  t.strokeStyle = MAP.fogHatch;
  t.lineWidth = Math.max(1, dpr);
  t.beginPath();
  t.moveTo(0, size);
  t.lineTo(size, 0);
  t.moveTo(-size / 2, size / 2);
  t.lineTo(size / 2, -size / 2);
  t.moveTo(size / 2, size * 1.5);
  t.lineTo(size * 1.5, size / 2);
  t.stroke();
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern?.setTransform(new DOMMatrix([1 / dpr, 0, 0, 1 / dpr, 0, 0]));
  return pattern;
}

/** Fog of war: unobserved hexes are darkened and hatched (lighter during planning). */
export function drawFog(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  hatch: CanvasPattern | null,
): void {
  const s = layout.size;
  ctx.beginPath();
  let any = false;
  for (let h = 0; h < view.coverage.length; h++) {
    if (view.coverage[h] !== 0) continue;
    any = true;
    const c = hexCenter(layout, h);
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 180) * (60 * k - 30);
      const x = c.x + (s + 0.6) * Math.cos(a);
      const y = c.y + (s + 0.6) * Math.sin(a);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  if (!any) return;
  ctx.fillStyle = view.phase === 'wave' ? MAP.fogWave : MAP.fogPlanning;
  ctx.fill();
  if (hatch && view.phase === 'wave') {
    ctx.fillStyle = hatch;
    ctx.fill();
  }
}

/**
 * "Sapper risk": hexes your trucks used recently enough for sappers to mine
 * them (the view's `recentTruckHexes`; DESIGN.md 5.28), as orange dashed
 * insets with a light tint.
 */
export function drawSapperRisk(ctx: Ctx2D, layout: HexLayout, hexes: readonly HexIndex[]): void {
  if (hexes.length === 0) return;
  const s = layout.size;
  ctx.save();
  ctx.setLineDash([s * 0.22, s * 0.16]);
  ctx.lineWidth = Math.max(1.2, s * 0.08);
  for (const h of hexes) {
    const c = hexCenter(layout, h);
    hexPath(ctx, c, s * 0.8);
    ctx.fillStyle = 'rgba(232, 163, 60, 0.16)';
    ctx.fill();
    ctx.strokeStyle = MAP.sapperRisk;
    ctx.stroke();
  }
  ctx.restore();
}

/** Marks the hexes a tap would act on (placements, move orders or UAV targets). */
export function drawTargets(
  ctx: Ctx2D,
  layout: HexLayout,
  targets: ReadonlySet<HexIndex>,
  kind: 'build' | 'aim' | 'move',
): void {
  if (targets.size === 0) return;
  const s = layout.size;
  if (kind === 'aim') {
    for (const h of targets) {
      hexPath(ctx, hexCenter(layout, h), s);
      ctx.fillStyle = MAP.aim;
      ctx.fill();
    }
    ctx.strokeStyle = MAP.range;
    ctx.lineWidth = Math.max(1.5, s * 0.09);
    hexSetOutline(ctx, layout, targets, s * 0.05);
    return;
  }
  ctx.strokeStyle = MAP.build;
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.setLineDash([s * 0.22, s * 0.14]);
  for (const h of targets) {
    hexPath(ctx, hexCenter(layout, h), s * 0.8);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** Outline of every hex within `range` of `center`, with a light fill. */
export function drawRange(
  ctx: Ctx2D,
  layout: HexLayout,
  center: HexIndex,
  range: number,
  color: string,
  fill: string | null,
  dashed = false,
): void {
  const grid = getGrid(layout.cols, layout.rows);
  const set = new Set(hexesWithin(grid, center, range));
  if (fill) {
    ctx.fillStyle = fill;
    for (const h of set) {
      hexPath(ctx, hexCenter(layout, h), layout.size);
      ctx.fill();
    }
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, layout.size * 0.09);
  if (dashed) ctx.setLineDash([layout.size * 0.3, layout.size * 0.2]);
  hexSetOutline(ctx, layout, set, layout.size * 0.05);
  ctx.setLineDash([]);
}

/** AA and EW threat rings around detected enemies (only detected ones are in the view). */
export function drawThreats(ctx: Ctx2D, layout: HexLayout, view: PlayerView): void {
  const s = layout.size;
  for (const e of view.enemies) {
    const def = view.rules.enemies[e.kind] as
      (typeof view.rules.enemies)[typeof e.kind] | undefined;
    if (!def) continue;
    const c = hexCenter(layout, e.hex);
    const rings: [number, string, string][] = [];
    if (def.antiAir) rings.push([def.antiAir.range, MAP.aaThreat, 'AA']);
    if (def.jammer) rings.push([def.jammer.range, MAP.ewThreat, 'EW']);
    for (const [range, color, label] of rings) {
      const radius = SQRT3 * s * (range + 0.45);
      ctx.beginPath();
      ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
      ctx.setLineDash([s * 0.18, s * 0.22]);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.2, s * 0.07);
      ctx.stroke();
      ctx.setLineDash([]);
      const lx = c.x;
      const ly = c.y - radius;
      ctx.font = `700 ${Math.round(s * 0.42)}px ${MAP_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const w = ctx.measureText(label).width + s * 0.3;
      ctx.fillStyle = 'rgba(16, 12, 10, 0.85)';
      ctx.fillRect(lx - w / 2, ly - s * 0.26, w, s * 0.52);
      ctx.fillStyle = color;
      ctx.fillText(label, lx, ly + 1);
    }
  }
}

/** Loiter areas of flying UAVs: tether from the wing, dashed circle, light fill. */
export function drawUavAreas(ctx: Ctx2D, layout: HexLayout, view: PlayerView): void {
  const s = layout.size;
  const radius = SQRT3 * s * (view.rules.units.recon.loiterRadius + 0.35);
  for (const u of view.units) {
    if (u.kind !== 'recon' || u.uav.status !== 'flying') continue;
    const c = hexCenter(layout, u.uav.center);
    const w = hexCenter(layout, u.hex);
    ctx.beginPath();
    ctx.moveTo(w.x, w.y);
    ctx.lineTo(c.x, c.y);
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = 'rgba(140, 185, 255, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = MAP.uavArea;
    ctx.fill();
    ctx.setLineDash([s * 0.25, s * 0.3]);
    ctx.strokeStyle = MAP.uavRing;
    ctx.lineWidth = Math.max(1.2, s * 0.08);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, s * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = MAP.uavRing;
    ctx.fill();
  }
}

/** A small dark tag with coloured text centred on (x, y). */
function tag(ctx: Ctx2D, x: number, y: number, text: string, color: string, s: number): void {
  ctx.font = `700 ${Math.round(s * 0.4)}px ${MAP_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + s * 0.3;
  ctx.fillStyle = 'rgba(16, 12, 10, 0.85)';
  ctx.fillRect(x - w / 2, y - s * 0.26, w, s * 0.52);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 1);
}

/**
 * Planned UAV areas of pending orders (DESIGN.md 6.3), distinct from the
 * active (blue, filled) areas: a warm ghost ring with long dashes and no
 * fill, a dashed line from where the UAV is now (or its wing) to the planned
 * centre, and a "PLANNED" tag. A planned recall tags the current area
 * "RECALL".
 */
export function drawPlannedUavAreas(ctx: Ctx2D, layout: HexLayout, view: PlayerView): void {
  const s = layout.size;
  const radius = SQRT3 * s * (view.rules.units.recon.loiterRadius + 0.35);
  for (const u of view.units) {
    if (u.kind !== 'recon' || u.order === null) continue;
    const order = u.order;
    const now = u.uav.status === 'flying' ? u.uav.center : null;
    if (order.hex === null) {
      if (now === null) continue;
      const c = hexCenter(layout, now);
      tag(ctx, c.x, c.y + radius, 'RECALL', MAP.uavPlanned, s);
      continue;
    }
    const c = hexCenter(layout, order.hex);
    const from = hexCenter(layout, now ?? u.hex);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(c.x, c.y);
    ctx.setLineDash([s * 0.12, s * 0.2]);
    ctx.strokeStyle = MAP.uavPlanned;
    ctx.lineWidth = Math.max(1, s * 0.06);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
    ctx.setLineDash([s * 0.5, s * 0.3]);
    ctx.lineWidth = Math.max(1.5, s * 0.1);
    ctx.strokeStyle = 'rgba(16, 12, 10, 0.5)';
    ctx.stroke();
    ctx.lineWidth = Math.max(1, s * 0.06);
    ctx.strokeStyle = MAP.uavPlanned;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, s * 0.14, 0, Math.PI * 2);
    ctx.strokeStyle = MAP.uavPlanned;
    ctx.lineWidth = Math.max(1, s * 0.07);
    ctx.stroke();
    tag(ctx, c.x, c.y - radius, 'PLANNED', MAP.uavPlanned, s);
  }
}

/** A strike target of the selected FPV spot, where it is drawn, with that spot's odds. */
export interface StrikeTargetMark {
  readonly hex: HexIndex;
  /** Drawn position of the target (airborne enemies are lifted). */
  readonly pos: Point;
  /** Hit chance from the selected spot (shown odds, streak bonus included). */
  readonly chance: number;
}

/**
 * Unit-first striking (DESIGN.md 6.2): every target the selected FPV spot can
 * reach gets a gold hex and a dashed line from the spot. Drawn below the
 * entities; {@link drawStrikeOdds} adds the hit chances on top.
 */
export function drawStrikeTargets(
  ctx: Ctx2D,
  layout: HexLayout,
  from: HexIndex,
  targets: readonly StrikeTargetMark[],
): void {
  const s = layout.size;
  const p = hexCenter(layout, from);
  for (const t of targets) {
    hexPath(ctx, hexCenter(layout, t.hex), s);
    ctx.fillStyle = MAP.strikeTarget;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(t.pos.x, t.pos.y);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (targets.length > 0) {
    ctx.strokeStyle = MAP.select;
    ctx.lineWidth = Math.max(1.5, s * 0.08);
    hexSetOutline(ctx, layout, new Set(targets.map((t) => t.hex)), s * 0.05);
  }
}

/** Hit-chance tags under the selected FPV spot's targets (drawn above the entities). */
export function drawStrikeOdds(
  ctx: Ctx2D,
  layout: HexLayout,
  targets: readonly StrikeTargetMark[],
): void {
  const s = layout.size;
  for (const t of targets) {
    tag(ctx, t.pos.x, t.pos.y + s * 0.78, pctLabel(t.chance), MAP.select, s);
  }
}

/** A chance as a whole percentage. */
function pctLabel(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/** Orbiting UAVs (static positions under reduced motion). */
export function drawUavs(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  now: number,
  reducedMotion: boolean,
): void {
  const s = layout.size;
  const r = SQRT3 * s * 1.1;
  for (const u of view.units) {
    if (u.kind !== 'recon' || u.uav.status !== 'flying') continue;
    const c = hexCenter(layout, u.uav.center);
    const a = reducedMotion ? -Math.PI / 4 + u.id : now / 1500 + u.id;
    const x = c.x + Math.cos(a) * r;
    const y = c.y + Math.sin(a) * r;
    // Heading is tangential (counter-clockwise on screen means +90 degrees).
    uavShape(ctx, x, y, a + Math.PI, s * 0.42, MAP.symbol);
  }
}

/** Planned truck routes: dashed blue outbound, grey returning, with an end marker. */
export function drawRoutes(
  ctx: Ctx2D,
  layout: HexLayout,
  trucks: readonly TruckView[],
  positions: ReadonlyMap<number, Point>,
): void {
  const s = layout.size;
  for (const t of trucks) {
    if (t.status === 'idle' || !t.route || t.route.length === 0) continue;
    const start = positions.get(t.id) ?? hexCenter(layout, t.hex);
    const outbound = t.status === 'outbound';
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    for (const h of t.route) {
      const p = hexCenter(layout, h);
      ctx.lineTo(p.x, p.y);
    }
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, s * 0.2);
    ctx.strokeStyle = 'rgba(10, 14, 8, 0.45)';
    ctx.stroke();
    ctx.setLineDash([s * 0.32, s * 0.22]);
    ctx.lineWidth = Math.max(1.5, s * 0.1);
    ctx.strokeStyle = outbound ? MAP.routeOut : MAP.routeBack;
    ctx.stroke();
    ctx.setLineDash([]);
    const end = hexCenter(layout, t.route[t.route.length - 1] ?? t.hex);
    ctx.beginPath();
    ctx.arc(end.x, end.y, s * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = outbound ? MAP.routeOut : MAP.routeBack;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(10, 14, 8, 0.8)';
    ctx.stroke();
  }
}

/**
 * Deployment routes (DESIGN.md 6.6): for every unit with a destination, a
 * dotted friendly line from where it is now (the warehouse for a planned
 * unit) along the route it would drive, ending in a hex outline on its
 * destination. Units without a route (cut off) get no line.
 */
export function drawDeployRoutes(ctx: Ctx2D, layout: HexLayout, units: readonly UnitView[]): void {
  const s = layout.size;
  for (const u of units) {
    if (u.destination === null || !u.route || u.route.length === 0) continue;
    const start = hexCenter(layout, u.hex);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    for (const h of u.route) {
      const p = hexCenter(layout, h);
      ctx.lineTo(p.x, p.y);
    }
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, s * 0.18);
    ctx.strokeStyle = 'rgba(10, 14, 8, 0.4)';
    ctx.stroke();
    ctx.setLineDash([s * 0.08, s * 0.18]);
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, s * 0.1);
    ctx.strokeStyle = MAP.friendlyLight;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';
    hexPath(ctx, hexCenter(layout, u.destination), s * 0.82);
    ctx.lineWidth = Math.max(1.5, s * 0.08);
    ctx.strokeStyle = MAP.friendlyLight;
    ctx.stroke();
  }
}

/**
 * Tags under game units that are not ready or have an order (DESIGN.md
 * 6.6), e.g. "PLANNED" or "EN ROUTE". `tagOf` gives the text (or `null`) and
 * `positions` where each unit is drawn.
 */
export function drawDeployTags(
  ctx: Ctx2D,
  layout: HexLayout,
  units: readonly UnitView[],
  tagOf: (u: UnitView) => string | null,
  positions: ReadonlyMap<number, Point>,
): void {
  const s = layout.size;
  for (const u of units) {
    const text = tagOf(u);
    const p = positions.get(u.id);
    if (text === null || !p) continue;
    tag(ctx, p.x, p.y + s * 0.72, text, MAP.friendlyLight, s);
  }
}

/**
 * Dashed gold lines from the FPV spots that can strike the selected target
 * (enemy or mine) to `targetPos`; the first striker's line is brighter.
 */
export function drawStrikeLines(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  strikers: readonly number[],
  targetPos: Point,
): void {
  strikers.forEach((id, i) => {
    const u = view.units.find((x) => x.id === id);
    if (!u) return;
    const p = hexCenter(layout, u.hex);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(targetPos.x, targetPos.y);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = i === 0 ? 'rgba(255, 209, 102, 0.95)' : 'rgba(255, 209, 102, 0.45)';
    ctx.lineWidth = i === 0 ? 2 : 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
  });
}

/** Gold outline around a hex (selection) or a light one (hover). */
export function drawHexOutline(
  ctx: Ctx2D,
  layout: HexLayout,
  hex: HexIndex,
  color: string,
  width: number,
): void {
  hexPath(ctx, hexCenter(layout, hex), layout.size - width / 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}
