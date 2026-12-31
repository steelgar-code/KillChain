/**
 * Map overlays drawn every frame above the terrain (docs/UI.md section 4):
 * spawn sectors and intel, the enemy memory heat map, fog of war, the
 * "Sapper risk" hexes, build / move / aim targets, the reach of the selected
 * game unit, contextual threat rings (AA when a recon wing or an AA team is
 * selected, EW when an FPV spot is selected or acting), UAV areas (current
 * and next turn) and mission routes, truck routes (dashed Cartography Blue), deployment routes
 * of planned orders (dashed white), the action line (dashed Signal Brass),
 * the no-route rim (pulsing Alert Orange), selection and hover outlines, and
 * the approach glow at the screen edges.
 *
 * Every overlay reads only the {@link PlayerView} (plus UI state), so nothing
 * hidden can be drawn. Overlays that cover many hexes take the list of hexes
 * on screen, so a large map costs only what is visible.
 *
 * @module
 */
import {
  type HexIndex,
  type PlayerView,
  type TruckView,
  type UnitKind,
  type UnitView,
} from '../../core/index.ts';
import type { FlightEffect } from '../effects.ts';
import { txt } from '../i18n/index.ts';
import {
  aaThreatAt,
  followedBy,
  nextArea,
  nextAreaMark,
  uavReach,
  type ReconView,
} from '../missions.ts';
import { unitReach } from '../site.ts';
import { enemyKindName } from '../text.ts';
import { LAND, MAP } from '../theme.ts';
import {
  addHex,
  hexPath,
  hexSetOutline,
  offscreenCanvas,
  roundRectPath,
  type Ctx2D,
} from './draw.ts';
import { hexCenter, SQRT3, type HexLayout, type Point } from './layout.ts';
import type { Rect } from './camera.ts';
import { pieceSize } from './pieces.ts';
import { uavShape } from './symbols.ts';

/** A dark halo under a line, then the line itself. */
function haloStroke(ctx: Ctx2D, color: string, width: number, dash: readonly number[]): void {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);
  ctx.lineWidth = width + 3;
  ctx.strokeStyle = 'rgba(12, 16, 13, 0.6)';
  ctx.stroke();
  ctx.setLineDash(dash);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineCap = 'butt';
}

/**
 * A route or planned area of a UAV: a thin light blue line with a soft edge,
 * lighter than the routes of trucks and game units on the ground.
 */
function routeStroke(ctx: Ctx2D, color: string, width: number, dash: readonly number[]): void {
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  ctx.lineWidth = width + 1.6;
  ctx.strokeStyle = 'rgba(12, 16, 13, 0.35)';
  ctx.stroke();
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
}

/** A map label: condensed caps with a dark outline, centred on (x, y). */
export function mapLabel(ctx: Ctx2D, x: number, y: number, text: string, color: string): void {
  ctx.font = `700 12px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = MAP.textShadow;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** A small tag (dark pill, coloured text) centred on (x, y). */
export function mapTagCanvas(
  ctx: Ctx2D,
  x: number,
  y: number,
  text: string,
  color: string,
  dashed = false,
): void {
  ctx.font = `700 12px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 14;
  roundRectPath(ctx, x - w / 2, y - 10, w, 20, 10);
  ctx.fillStyle = MAP.halo;
  ctx.fill();
  ctx.lineWidth = 1;
  if (dashed) ctx.setLineDash([3, 2]);
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 0.5);
}

/**
 * Spawn sectors: small inward chevrons on every spawn hex; during planning
 * the sectors named by intel are tinted crimson.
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
      const col = h % layout.cols;
      const row = Math.floor(h / layout.cols);
      const a =
        row === 0 ? Math.PI / 2 : col === 0 ? 0 : col === layout.cols - 1 ? Math.PI : Math.PI / 2;
      const r = s * 0.2;
      ctx.save();
      ctx.translate(c.x - Math.cos(a) * s * 0.55, c.y - Math.sin(a) * s * 0.55);
      ctx.rotate(a);
      ctx.fillStyle = likely.has(h) ? MAP.chevron : 'rgba(200, 70, 64, 0.5)';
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
    ctx.strokeStyle = 'rgba(232, 145, 138, 0.8)';
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    hexSetOutline(ctx, layout, likely, s * 0.04);
  }
}

/** Enemy memory heat map with the value written on strong hexes (not colour alone). */
export function drawMemory(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  hexes: readonly HexIndex[],
): void {
  const s = layout.size;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(9, Math.round(s * 0.42))}px ${txt.mapFont}`;
  for (const h of hexes) {
    const d = view.danger[h] ?? 0;
    if (d <= 0.05) continue;
    const c = hexCenter(layout, h);
    hexPath(ctx, c, s);
    ctx.fillStyle = `rgba(200, 70, 64, ${Math.min(0.6, d * 0.12).toFixed(3)})`;
    ctx.fill();
    if (d >= 0.5 && s >= 14) {
      const label = d >= 10 ? d.toFixed(0) : d.toFixed(1);
      ctx.lineWidth = 3;
      ctx.strokeStyle = MAP.textShadow;
      ctx.strokeText(label, c.x, c.y + s * 0.55);
      ctx.fillStyle = '#EBB5AB';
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

/** An area a searching drone has not reached yet: still in the fog, 1 = as dense as elsewhere. */
export interface Veil {
  readonly hexes: readonly HexIndex[];
  readonly density: number;
}

/**
 * Fog of war: unobserved hexes on screen are darkened and hatched (lighter
 * during planning). `veils` are areas where it is just lifting.
 */
export function drawFog(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  hatch: CanvasPattern | null,
  hexes: readonly HexIndex[],
  veils: readonly Veil[] = [],
): void {
  const cover = (list: readonly HexIndex[]): void => {
    if (list.length === 0) return;
    ctx.beginPath();
    for (const h of list) addHex(ctx, hexCenter(layout, h), layout.size + 0.6);
    ctx.fillStyle = view.phase === 'wave' ? LAND.fogWave : LAND.fogPlanning;
    ctx.fill();
    if (hatch && view.phase === 'wave') {
      ctx.fillStyle = hatch;
      ctx.fill();
    }
  };
  cover(hexes.filter((h) => view.coverage[h] === 0));
  for (const v of veils) {
    ctx.save();
    ctx.globalAlpha = v.density;
    cover(v.hexes.filter((h) => view.coverage[h] !== 0));
    ctx.restore();
  }
}

/**
 * Areas FPV drones searched this turn (DESIGN.md 6.24): light blue like the
 * area of a UAV, and out of the fog until the turn ends.
 */
export function drawSearchedAreas(
  ctx: Ctx2D,
  layout: HexLayout,
  areas: readonly (readonly HexIndex[])[],
): void {
  for (const area of areas) {
    ctx.beginPath();
    for (const h of area) addHex(ctx, hexCenter(layout, h), layout.size);
    ctx.fillStyle = MAP.uavArea;
    ctx.fill();
    drawAreaLine(ctx, layout, area);
  }
}

/** The thin dashed outline of a searched area, a wing's reach or an outpost's view. */
export function drawAreaLine(
  ctx: Ctx2D,
  layout: HexLayout,
  area: readonly HexIndex[],
  color: string = MAP.uavRing,
): void {
  const s = layout.size;
  ctx.lineJoin = 'round';
  ctx.setLineDash([Math.max(4, s * 0.25), Math.max(4, s * 0.3)]);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.2, s * 0.07);
  hexSetOutline(ctx, layout, new Set(area), s * 0.04);
  ctx.setLineDash([]);
}

/**
 * "Sapper risk": hexes the player's trucks used recently enough for sappers
 * to mine them (the view's `recentTruckHexes`; DESIGN.md 5.28), as dashed
 * insets with a light tint.
 */
export function drawSapperRisk(ctx: Ctx2D, layout: HexLayout, hexes: readonly HexIndex[]): void {
  if (hexes.length === 0) return;
  const s = layout.size;
  ctx.save();
  ctx.setLineDash([s * 0.22, s * 0.16]);
  ctx.lineWidth = Math.max(1.2, s * 0.07);
  for (const h of hexes) {
    hexPath(ctx, hexCenter(layout, h), s * 0.8);
    ctx.fillStyle = 'rgba(217, 138, 124, 0.14)';
    ctx.fill();
    ctx.strokeStyle = MAP.sapperRisk;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * While an area or mission points are chosen for a UAV: the map outside the
 * wing's `reach` is dimmed and the reach is outlined, so it is plain that the
 * map waits for a tap. Only hexes in `visible` are drawn.
 */
export function drawUavReach(
  ctx: Ctx2D,
  layout: HexLayout,
  reach: ReadonlySet<HexIndex>,
  visible: ReadonlySet<HexIndex>,
): void {
  const s = layout.size;
  ctx.beginPath();
  for (const h of visible) {
    if (!reach.has(h)) addHex(ctx, hexCenter(layout, h), s * 1.02);
  }
  ctx.fillStyle = MAP.outOfReach;
  ctx.fill();
  ctx.strokeStyle = MAP.uavRingPicked;
  ctx.lineWidth = Math.max(2, s * 0.1);
  hexSetOutline(
    ctx,
    layout,
    reach,
    s * 0.05,
    [...reach].filter((h) => visible.has(h)),
  );
}

/**
 * Marks the hexes a tap would place or move a game unit to with a white inset
 * rim. Only hexes in `visible` are drawn. The rims are `faint` while the reach
 * of the unit just placed is shown over them.
 */
export function drawTargets(
  ctx: Ctx2D,
  layout: HexLayout,
  targets: ReadonlySet<HexIndex>,
  visible: ReadonlySet<HexIndex>,
  faint = false,
): void {
  if (targets.size === 0) return;
  const s = layout.size;
  ctx.lineWidth = Math.max(1.2, s * 0.06);
  ctx.strokeStyle = faint ? MAP.buildFaint : MAP.build;
  for (const h of targets) {
    if (!visible.has(h)) continue;
    hexPath(ctx, hexCenter(layout, h), s * 0.86);
    ctx.fillStyle = 'rgba(244, 241, 232, 0.08)';
    ctx.fill();
    ctx.stroke();
  }
}

/** Outline of `hexes`: the reach of the selected game unit. */
function drawReachOf(
  ctx: Ctx2D,
  layout: HexLayout,
  hexes: readonly HexIndex[],
  color: string,
): void {
  const set = new Set(hexes);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, layout.size * 0.16);
  ctx.strokeStyle = 'rgba(12, 16, 13, 0.4)';
  hexSetOutline(ctx, layout, set, layout.size * 0.04);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, layout.size * 0.08);
  hexSetOutline(ctx, layout, set, layout.size * 0.04);
}

/**
 * What a game unit of `kind` covers from `hex`: an FPV spot's range, where a
 * wing can send its UAV, or what an outpost sees. `filled` also tints it, for
 * the unit just placed (DESIGN.md 6.25).
 */
export function drawUnitReach(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  kind: UnitKind,
  hex: HexIndex,
  filled = false,
): void {
  const reach = unitReach(view, kind, hex);
  if (filled) {
    ctx.beginPath();
    for (const h of reach) addHex(ctx, hexCenter(layout, h), layout.size);
    ctx.fillStyle =
      kind === 'outpost' ? MAP.sightArea : kind === 'recon' ? MAP.uavArea : MAP.fpvArea;
    ctx.fill();
  }
  if (kind === 'fpv') drawReachOf(ctx, layout, reach, MAP.ink);
  else drawAreaLine(ctx, layout, reach, kind === 'recon' ? MAP.uavRing : MAP.sightRing);
}

/** Which threat rings to show (docs/UI.md section 4: only in context). */
export interface ThreatFilter {
  /** AA ranges (a recon wing or an AA team is selected, or a UAV area is being chosen). */
  readonly aa: boolean;
  /** EW cover (an FPV spot is selected or acting). */
  readonly ew: boolean;
  /** An enemy unit whose own rings always show (it is selected). */
  readonly enemyId: number | null;
}

/** AA and EW rings around detected enemy units, as asked by `filter`. */
export function drawThreats(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  filter: ThreatFilter,
): void {
  const s = layout.size;
  for (const e of view.enemies) {
    const def = view.rules.enemies[e.kind] as
      (typeof view.rules.enemies)[typeof e.kind] | undefined;
    if (!def) continue;
    const own = filter.enemyId === e.id;
    const c = hexCenter(layout, e.hex);
    const rings: [number, string, string][] = [];
    if (def.antiAir && (filter.aa || own)) {
      rings.push([def.antiAir.range, MAP.threat, txt.map.tag.aa(def.antiAir.range)]);
    }
    if (def.jammer && (filter.ew || own)) {
      rings.push([def.jammer.range, MAP.ew, txt.map.tag.ew(def.jammer.range)]);
    }
    for (const [range, color, label] of rings) {
      const radius = SQRT3 * s * (range + 0.45);
      ctx.beginPath();
      ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = color === MAP.ew ? 'rgba(185, 168, 230, 0.05)' : 'rgba(217, 138, 124, 0.06)';
      ctx.fill();
      ctx.setLineDash([Math.max(4, s * 0.24), Math.max(4, s * 0.2)]);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.4, s * 0.07);
      ctx.stroke();
      ctx.setLineDash([]);
      mapLabel(ctx, c.x + radius * 0.5, c.y - radius * 0.87 + 12, label, color);
    }
  }
}

/**
 * Current UAV areas: a faint dotted line from the wing, dashed light blue
 * circle, light fill. On a UAV's last turn of flight the circle is Alert
 * Orange and tagged `LAST TURN`; while the UAV follows an enemy unit it is gold
 * and tagged with its name, or `TARGET LOST` (DESIGN.md 6.27). While a recon wing is selected
 * (`selectedWing`), its ring is solid, brighter and filled, and the other
 * wings' areas are dimmed (docs/UI.md section 4).
 */
export function drawUavAreas(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  selectedWing: number | null = null,
  flights: ReadonlyMap<number, UavFlight> = new Map(),
): void {
  const s = layout.size;
  const fullRadius = SQRT3 * s * (view.rules.units.recon.loiterRadius + 0.35);
  for (const u of view.units) {
    if (u.kind !== 'recon' || u.uav.status !== 'flying') continue;
    // The area travels with the UAV and opens up as it takes off.
    const flight = flights.get(u.id);
    const radius = fullRadius * (flight?.orbit ?? 1);
    const last = view.phase === 'wave' && u.uav.turnsLeft === 1;
    const target = last ? null : followedBy(u);
    const watching = target?.ordered === false;
    const picked = selectedWing === u.id;
    const c = flight?.at ?? hexCenter(layout, u.uav.center);
    const w = hexCenter(layout, u.hex);
    ctx.save();
    if (selectedWing !== null && !picked) ctx.globalAlpha = 0.35;
    if (!picked) {
      ctx.beginPath();
      ctx.moveTo(w.x, w.y);
      ctx.lineTo(c.x, c.y);
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = 'rgba(156, 192, 226, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = last
      ? `rgba(226, 121, 59, ${picked ? 0.16 : 0.08})`
      : watching
        ? MAP.watchArea
        : picked
          ? MAP.uavAreaPicked
          : MAP.uavArea;
    ctx.fill();
    if (picked) {
      ctx.setLineDash([]);
      ctx.lineWidth = Math.max(3, s * 0.16);
      ctx.strokeStyle = 'rgba(12, 16, 13, 0.55)';
      ctx.stroke();
      ctx.lineWidth = Math.max(2, s * 0.11);
      ctx.strokeStyle = last ? MAP.orange : watching ? MAP.brass : MAP.uavRingPicked;
    } else {
      ctx.setLineDash([Math.max(4, s * 0.25), Math.max(4, s * 0.3)]);
      ctx.strokeStyle = last ? MAP.orange : watching ? MAP.brass : MAP.uavRing;
      ctx.lineWidth = Math.max(1.2, s * (last || watching ? 0.1 : 0.07));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (flight) {
      // No tag until it is there.
    } else if (last) mapTagCanvas(ctx, c.x, c.y + radius, txt.map.tag.lastTurn, MAP.orange);
    else if (watching) {
      const { targetLost, follows } = txt.map.tag;
      const text = target.lost ? targetLost : follows(enemyKindName(target.enemyKind));
      mapTagCanvas(ctx, c.x, c.y + radius, text, target.lost ? MAP.orange : MAP.brass);
    }
    ctx.restore();
  }
}

/**
 * Planned UAV areas of pending orders (DESIGN.md 6.3): a thin dashed blue ring
 * tagged `Next turn` (or `Wave start` in planning), with a dashed line from
 * where the UAV is now. A planned recall tags the current area `Recall`.
 * The next area of a mission is drawn the same way for the selected wing and
 * as a small ring for the others during a wave (DESIGN.md 6.15). `danger` lists the wings
 * whose next area lies in a known AA range: it is light brick instead. While
 * the selected wing's mission is planned (`planning`), {@link drawPointArea}
 * stands in for its next area.
 */
export function drawPlannedUavAreas(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  danger: ReadonlySet<number>,
  selectedWing: number | null = null,
  planning = false,
): void {
  const s = layout.size;
  const radius = SQRT3 * s * (view.rules.units.recon.loiterRadius + 0.35);
  const when = view.phase === 'planning' ? txt.map.tag.waveStart : txt.map.tag.nextTurn;
  for (const u of view.units) {
    if (u.kind !== 'recon' || (planning && u.id === selectedWing)) continue;
    const now = u.uav.status === 'flying' ? u.uav.center : null;
    if (u.order?.kind === 'recall') {
      if (now === null) continue;
      const c = hexCenter(layout, now);
      mapTagCanvas(ctx, c.x, c.y + radius, txt.map.tag.recall, MAP.ink, true);
      continue;
    }
    const hex = nextArea(u);
    const mark = nextAreaMark(view, u, selectedWing);
    if (hex === null || hex === now || mark === null) continue;
    // The line to the enemy unit it follows says the same.
    if (mark === 'small' && u.plan.kind === 'follow') continue;
    const color = danger.has(u.id) ? MAP.threat : MAP.uavRing;
    const c = hexCenter(layout, hex);
    const from = hexCenter(layout, now ?? u.hex);
    if (mark === 'small') {
      ctx.save();
      if (selectedWing !== null) ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(c.x, c.y);
      routeStroke(ctx, color, 1, [3, 5]);
      ctx.beginPath();
      ctx.arc(c.x, c.y, s * 0.4, 0, Math.PI * 2);
      routeStroke(ctx, color, 1.2, []);
      ctx.restore();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(c.x, c.y);
    routeStroke(ctx, color, 1.3, [5, 4]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = MAP.uavArea;
    ctx.fill();
    routeStroke(ctx, color, 1.3, [5, 4]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    mapTagCanvas(ctx, c.x, c.y - radius, when, color, true);
  }
}

/**
 * The area the UAV sees from the last point of a mission, while its points are
 * chosen: the circle follows every tap (DESIGN.md 6.21).
 */
export function drawPointArea(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  wing: ReconView,
): void {
  const hex = wing.mission.at(-1);
  if (hex === undefined) return;
  const c = hexCenter(layout, hex);
  ctx.beginPath();
  ctx.arc(
    c.x,
    c.y,
    SQRT3 * layout.size * (view.rules.units.recon.loiterRadius + 0.35),
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = MAP.uavArea;
  ctx.fill();
  routeStroke(ctx, aaThreatAt(view, hex) !== null ? MAP.threat : MAP.uavRing, 1.3, [5, 4]);
}

/** The line of a wing's mission through its points, back to the first (DESIGN.md 6.15). */
export function drawMissionLine(ctx: Ctx2D, layout: HexLayout, wing: ReconView): void {
  const pts = wing.mission.map((h) => hexCenter(layout, h));
  const first = pts[0];
  if (first === undefined || pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  if (pts.length > 2) ctx.closePath();
  routeStroke(ctx, MAP.uavRingPicked, 1.4, [6, 4]);
}

/**
 * The numbered points of a wing's mission: the next one is brass, points in a
 * known AA range have a light brick rim and a `!`, points out of the wing's
 * range are faint.
 */
export function drawMissionPoints(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  wing: ReconView,
): void {
  const reach = new Set(uavReach(view, wing));
  const next = wing.plan.kind === 'await' ? wing.plan.hex : nextArea(wing);
  const k = Math.min(Math.max(layout.size, 14), 40) / 26;
  wing.mission.forEach((hex, i) => {
    const c = hexCenter(layout, hex);
    const isNext = hex === next;
    const risky = aaThreatAt(view, hex) !== null;
    ctx.save();
    if (!reach.has(hex)) ctx.globalAlpha = 0.4;
    ctx.translate(c.x, c.y);
    ctx.scale(k, k);
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = isNext ? MAP.brass : MAP.halo;
    ctx.fill();
    ctx.lineWidth = risky ? 2.4 : 1.6;
    ctx.strokeStyle = risky ? MAP.threat : MAP.uavRingPicked;
    ctx.stroke();
    ctx.font = `700 13px ${txt.mapFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isNext ? MAP.brassInk : MAP.ink;
    ctx.fillText(String(i + 1), 0, 0.8);
    if (risky) dangerMark(ctx, 9, -9);
    ctx.restore();
  });
}

/** A UAV on its way between two hexes, as drawn in one frame. */
export interface UavFlight {
  /** The point it circles, moving along the way. */
  readonly at: Point;
  /** Size of its circle, 0 to 1: it grows at take-off and shrinks at landing. */
  readonly orbit: number;
  /** Direction of travel in radians, or `null` if it holds its place. */
  readonly heading: number | null;
  /** How far it flies straight on (1) rather than circles (0). */
  readonly straight: number;
}

/** Where a UAV is at progress `t` (0 to 1) of a flight, with a soft start and end. */
export function uavFlight(layout: HexLayout, f: FlightEffect, t: number): UavFlight {
  const a = hexCenter(layout, f.from);
  const b = hexCenter(layout, f.to);
  const e = t * t * (3 - 2 * t);
  return {
    at: { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e },
    orbit: f.leg === 'launch' ? e : f.leg === 'land' ? 1 - e : 1,
    heading: f.from === f.to ? null : Math.atan2(b.y - a.y, b.x - a.x),
    straight: Math.min(1, t / 0.2, (1 - t) / 0.3),
  };
}

/** The angle `w` (0 to 1) of the way from `a` to `b`, turning the shorter way round. */
function turnTowards(a: number, b: number, w: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * w;
}

/** Options of {@link drawUavs}. */
export interface UavMarkerOptions {
  /** The wing's number (`Wing 2` is 2), shown next to its UAV; `null` hides it. */
  readonly num: (unitId: number) => number | null;
  /** The selected recon wing: a tether runs from its base to its UAV. */
  readonly selectedWing: number | null;
  /** Drawn position of each game unit (stacked ones are offset). */
  readonly unitPos: ReadonlyMap<number, Point>;
  /** Wings whose UAV will be in range of a spotted AA team. */
  readonly danger?: ReadonlySet<number>;
  /** Drawn position of each enemy unit in sight. */
  readonly enemyPos?: ReadonlyMap<number, Point>;
  /** UAVs on their way (also those landing, which the view no longer shows in the air). */
  readonly flights?: ReadonlyMap<number, UavFlight>;
}

/**
 * Orbiting UAVs (static positions under reduced motion), each with its
 * wing's number, a line to the enemy unit it follows, which carries an eye with
 * that number (DESIGN.md 6.27), and a `!` in danger from AA (6.15); the selected wing's UAV is tethered to the wing
 * and the others are dimmed (docs/UI.md section 4).
 */
export function drawUavs(
  ctx: Ctx2D,
  layout: HexLayout,
  view: PlayerView,
  now: number,
  reducedMotion: boolean,
  opts: UavMarkerOptions = { num: () => null, selectedWing: null, unitPos: new Map() },
): void {
  const s = layout.size;
  const r = SQRT3 * s * 1.1;
  const len = Math.max(16, pieceSize(s) * 1.45);
  for (const u of view.units) {
    if (u.kind !== 'recon') continue;
    const flight = opts.flights?.get(u.id);
    const center = flight?.at ?? (u.uav.status === 'flying' && hexCenter(layout, u.uav.center));
    const target = followedBy(u);
    const seen = target && !target.lost ? opts.enemyPos?.get(target.enemyId) : undefined;
    if (!center) {
      if (seen) followMark(ctx, seen, s, opts.num(u.id));
      continue;
    }
    const a = reducedMotion ? -Math.PI / 4 + u.id : now / 1500 + u.id;
    const x = center.x + Math.cos(a) * r * (flight?.orbit ?? 1);
    const y = center.y + Math.sin(a) * r * (flight?.orbit ?? 1);
    const picked = opts.selectedWing === u.id;
    ctx.save();
    if (opts.selectedWing !== null && !picked) ctx.globalAlpha = 0.45;
    if (picked) {
      const w = opts.unitPos.get(u.id) ?? hexCenter(layout, u.hex);
      ctx.beginPath();
      ctx.moveTo(w.x, w.y);
      ctx.lineTo(x, y);
      routeStroke(ctx, MAP.uavRingPicked, 1.2, []);
    }
    if (target && !flight) {
      const to = seen ?? hexCenter(layout, target.at);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(to.x, to.y);
      routeStroke(ctx, MAP.brass, 1.3, target.ordered || target.lost ? [4, 4] : []);
      if (seen) followMark(ctx, seen, s, opts.num(u.id));
    }
    // Heading is tangential (counter-clockwise on screen means +90 degrees).
    // The shape points up at angle 0, so a direction is that angle plus 90 degrees.
    const circling = a + Math.PI;
    const angle =
      flight?.heading === undefined || flight.heading === null
        ? circling
        : turnTowards(circling, flight.heading + Math.PI / 2, flight.straight);
    uavShape(ctx, x, y, angle, len, MAP.ink);
    const n = opts.num(u.id);
    if (n !== null) uavNumber(ctx, x + len * 0.42, y - len * 0.42, String(n), picked);
    if (opts.danger?.has(u.id) === true && !flight) {
      ctx.globalAlpha = 1;
      ctx.translate(x - len * 0.42, y + len * 0.42);
      dangerMark(ctx, 0, 0);
    }
    ctx.restore();
  }
}

/** A brass pill with an eye and the wing's number, on the enemy unit at `p` that it follows. */
function followMark(ctx: Ctx2D, p: Point, size: number, num: number | null): void {
  const w = num === null ? 20 : 32;
  const r = Math.max(12, pieceSize(size) * 0.42);
  const x = p.x + r;
  const y = p.y - r;
  roundRectPath(ctx, x - w / 2, y - 9, w, 18, 9);
  ctx.fillStyle = MAP.brass;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = MAP.halo;
  ctx.stroke();
  const eye = num === null ? x : x - 6;
  ctx.beginPath();
  ctx.moveTo(eye - 5.5, y);
  ctx.quadraticCurveTo(eye, y - 6, eye + 5.5, y);
  ctx.quadraticCurveTo(eye, y + 6, eye - 5.5, y);
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = MAP.brassInk;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(eye, y, 1.7, 0, Math.PI * 2);
  ctx.fillStyle = MAP.brassInk;
  ctx.fill();
  if (num === null) return;
  ctx.font = `700 13px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), x + 7, y + 0.8);
}

/** A light brick triangle with `!`: in range of a spotted AA team. */
function dangerMark(ctx: Ctx2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - 7.5);
  ctx.lineTo(x + 8, y + 6);
  ctx.lineTo(x - 8, y + 6);
  ctx.closePath();
  ctx.fillStyle = MAP.threat;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = MAP.brassInk;
  ctx.stroke();
  ctx.fillStyle = MAP.brassInk;
  ctx.fillRect(x - 0.9, y - 3, 1.8, 4.6);
  ctx.fillRect(x - 0.9, y + 2.7, 1.8, 1.8);
}

/** The wing number badge next to a UAV marker: a small dark disc with a light blue numeral. */
function uavNumber(ctx: Ctx2D, x: number, y: number, text: string, picked: boolean): void {
  const rad = 7.5;
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fillStyle = MAP.halo;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = picked ? MAP.uavRingPicked : MAP.uavRing;
  ctx.stroke();
  ctx.font = `700 11px ${txt.mapFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = picked ? MAP.ink : MAP.uavRing;
  ctx.fillText(text, x, y + 0.5);
}

/** Truck routes: dashed Cartography Blue outbound, quiet grey returning, with an end dot. */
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
    const w = Math.max(2, Math.min(3.5, s * 0.11));
    haloStroke(ctx, outbound ? MAP.routeTruck : MAP.routeBack, w, [w * 2.2, w * 1.6]);
    const end = hexCenter(layout, t.route[t.route.length - 1] ?? t.hex);
    ctx.beginPath();
    ctx.arc(end.x, end.y, Math.max(2.5, s * 0.12), 0, Math.PI * 2);
    ctx.fillStyle = outbound ? MAP.routeTruck : MAP.routeBack;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = MAP.edge;
    ctx.stroke();
  }
}

/**
 * Deployment routes (DESIGN.md 6.6): for every game unit with a
 * destination, a dashed white line from where it is now (the warehouse for
 * a planned unit) along the route it would drive, ending in a dashed hex
 * rim on its destination. Units without a route get no line.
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
    const w = Math.max(1.8, Math.min(3.2, s * 0.1));
    haloStroke(ctx, MAP.ink, w, [w * 2, w * 1.6]);
    if (u.deploy !== 'reserve') {
      hexPath(ctx, hexCenter(layout, u.destination), s * 0.84);
      haloStroke(ctx, MAP.ink, Math.max(1.4, s * 0.06), [5, 4]);
    }
  }
}

/** The action line from the acting game unit to its target: dashed Signal Brass. */
export function drawActionLine(ctx: Ctx2D, from: Point, to: Point, k: number): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const a = Math.min(18 * k, len / 3);
  const b = Math.min(22 * k, len / 3);
  ctx.beginPath();
  ctx.moveTo(from.x + (dx / len) * a, from.y + (dy / len) * a);
  ctx.lineTo(to.x - (dx / len) * b, to.y - (dy / len) * b);
  ctx.lineCap = 'butt';
  ctx.lineWidth = 7 * k;
  ctx.strokeStyle = 'rgba(12, 16, 13, 0.7)';
  ctx.stroke();
  ctx.setLineDash([5 * k, 4 * k]);
  ctx.lineWidth = 3.4 * k;
  ctx.strokeStyle = MAP.brass;
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Faint brass lines from the FPV spots that can reach the selected target. */
export function drawStrikeLines(
  ctx: Ctx2D,
  froms: readonly Point[],
  targetPos: Point,
  k: number,
): void {
  for (const p of froms) {
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(targetPos.x, targetPos.y);
    ctx.setLineDash([4 * k, 4 * k]);
    ctx.strokeStyle = 'rgba(212, 160, 57, 0.6)';
    ctx.lineWidth = Math.max(1.2, 1.8 * k);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** The selection outline: a light fill, a dark halo and a white rim. */
export function drawHexSelection(ctx: Ctx2D, layout: HexLayout, hex: HexIndex): void {
  const r = layout.size - 1.5;
  hexPath(ctx, hexCenter(layout, hex), r);
  ctx.fillStyle = 'rgba(244, 241, 232, 0.12)';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, layout.size * 0.2);
  ctx.strokeStyle = 'rgba(12, 16, 13, 0.5)';
  ctx.stroke();
  ctx.lineWidth = Math.max(1.6, layout.size * 0.1);
  ctx.strokeStyle = MAP.ink;
  ctx.stroke();
}

/** A thin outline around a hex (hover, or the hex a tap would act on). */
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

/**
 * The no-route rim: an Alert Orange hex rim on a game unit that no truck
 * can reach, with an outer ring that pulses (`pulse` 0..1; constant under
 * reduced motion).
 */
export function drawNoRouteRim(ctx: Ctx2D, c: Point, size: number, pulse: number): void {
  const k = Math.min(Math.max(size, 8), 40) / 26;
  hexPath(ctx, c, (29 + pulse * 3) * k);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.2 * k;
  ctx.strokeStyle = `rgba(226, 121, 59, ${(0.6 - pulse * 0.45).toFixed(3)})`;
  ctx.stroke();
  hexPath(ctx, c, 24 * k);
  ctx.fillStyle = 'rgba(226, 121, 59, 0.16)';
  ctx.fill();
  ctx.lineWidth = 5.5 * k;
  ctx.strokeStyle = 'rgba(12, 16, 13, 0.7)';
  ctx.stroke();
  ctx.lineWidth = 2.6 * k;
  ctx.strokeStyle = MAP.orange;
  ctx.stroke();
}

/** A screen edge where enemy units approach, and how far along it. */
export interface ApproachSide {
  readonly side: 'left' | 'right' | 'top';
  /** Where the edge is: x for left/right, y for top. */
  readonly at: number;
  /** Span along the edge in CSS px (y for left/right, x for top). */
  readonly from: number;
  readonly to: number;
  readonly label: string;
}

/**
 * The approach glow (docs/UI.md section 2, zone C): a crimson gradient along
 * each screen edge where intel says enemy units enter, with two inward
 * chevrons and the side's name. Drawn in screen space; the names along the top
 * stay inside `rect` (the part of the screen the chrome leaves free).
 */
export function drawApproach(ctx: Ctx2D, rect: Rect, sides: readonly ApproachSide[]): void {
  const top = sides.filter((a) => a.side === 'top').sort((a, b) => a.from - b.from);
  ctx.font = `700 12px ${txt.mapFont}`;
  const starts = topLabelStarts(
    top.map((a) => ({ at: (a.from + a.to) / 2, width: ctx.measureText(a.label).width })),
    FEED_TOGGLE_END,
    rect.x + rect.w - 6,
  );
  for (const a of sides) {
    const len = a.to - a.from;
    if (len < 24) continue;
    ctx.save();
    const chev = (x: number, y: number, rot: number, alpha: number): void => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-3, -6);
      ctx.lineTo(3, 0);
      ctx.lineTo(-3, 6);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = MAP.chevron;
      ctx.stroke();
      ctx.restore();
    };
    if (a.side === 'top') {
      const y = a.at;
      const g = ctx.createLinearGradient(0, y, 0, y + 34);
      g.addColorStop(0, MAP.glow);
      g.addColorStop(1, 'rgba(200, 70, 64, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(a.from, y, len, 34);
      const cx = (a.from + a.to) / 2;
      chev(cx, y + 9, Math.PI / 2, 1);
      chev(cx, y + 16, Math.PI / 2, 0.6);
      mapLabelAt(ctx, starts[top.indexOf(a)] ?? cx + 12, y + 14, a.label, 'left');
    } else {
      const left = a.side === 'left';
      const x0 = left ? a.at : a.at - 28;
      const g = ctx.createLinearGradient(left ? x0 : x0 + 28, 0, left ? x0 + 28 : x0, 0);
      g.addColorStop(0, MAP.glow);
      g.addColorStop(1, 'rgba(200, 70, 64, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x0, a.from, 28, len);
      // Chevrons and name stay inside a short span.
      const cy = Math.max(a.from + 10, Math.min((a.from + a.to) / 2, a.to - 28));
      const ex = left ? a.at + 9 : a.at - 9;
      chev(ex, cy, left ? 0 : Math.PI, 1);
      chev(ex + (left ? 7 : -7), cy, left ? 0 : Math.PI, 0.6);
      mapLabelAt(ctx, left ? a.at + 5 : a.at - 5, cy + 20, a.label, left ? 'left' : 'right');
    }
    ctx.restore();
  }
}

/** Where the event feed toggle at the top left ends, with some space, in px. */
const FEED_TOGGLE_END = 104;

/**
 * Where the labels of the top edge start: right of their arrows (`at`, sorted
 * from left to right), else left of them near the right end, inside
 * [`lo`, `hi`] and never over the label before.
 */
export function topLabelStarts(
  labels: readonly { readonly at: number; readonly width: number }[],
  lo: number,
  hi: number,
): number[] {
  let free = lo;
  return labels.map(({ at, width }) => {
    const right = Math.max(at + 12, free);
    const x = right + width <= hi ? right : Math.max(free, Math.min(at - 12, hi) - width);
    free = x + width + 10;
    return x;
  });
}

function mapLabelAt(ctx: Ctx2D, x: number, y: number, text: string, align: 'left' | 'right'): void {
  ctx.font = `700 12px ${txt.mapFont}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = MAP.textShadow;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = MAP.chevron;
  ctx.fillText(text, x, y);
}
