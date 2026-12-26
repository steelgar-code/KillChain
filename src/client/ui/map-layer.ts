/**
 * The DOM layer over the map canvas (docs/UI.md section 4): hit-chance
 * chips, timing badges and the off-screen arrows.
 *
 * - **Hit-chance chips:** while an FPV spot is selected in a wave, every
 *   target it can reach gets a chip with its hit chance, centred above its
 *   token (below when there is no room), as a button with a 40 x 40 px touch
 *   target that chooses the target. The chosen one is crimson. Chips that
 *   would cover each other move to the other side.
 * - **Timing badges:** `ready T18`, `digging in`, or in planning the order's
 *   timing tag (`pack 1 · travel 3 · dig in 1`), under the selected game
 *   unit, and under every unit that is not ready when the map is zoomed in.
 * - **Terrain pill:** a plain terrain tap shows the terrain's name and its
 *   effects at the hex, one per line with an icon, and a Details chevron that
 *   opens the full terrain sheet.
 * - **Off-screen arrows:** detected enemy units outside the free part of
 *   the screen are grouped per screen edge into one button with the nearest
 *   unit's letter and a count; it pans to and selects the nearest. The
 *   warehouse gets an arrow too when it is off screen.
 *
 * The renderer reports where everything was drawn after every frame
 * ({@link MapScene}); this layer only places elements. Elements are reused by
 * key, so a chip under the finger is never replaced between frames.
 *
 * @module
 */
import type { EnemyView, HexIndex, PlayerView, UnitView } from '../../core/index.ts';
import type { GameController } from '../controller.ts';
import { txt } from '../i18n/index.ts';
import { unitBadgeText, unitTravelTurns } from '../orders.ts';
import type { MapScene } from '../render/renderer.ts';
import type { Point } from '../render/layout.ts';
import type { Rect } from '../render/camera.ts';
import { searchOdds, searcherFor } from '../scouting.ts';
import { terrainEffects } from '../site.ts';
import { strikeTargets, type StrikeTarget } from '../targets.ts';
import { hexCenter } from '../render/layout.ts';
import { NAME_SIZE } from '../render/symbols.ts';
import { enemyLetter, moveTimingText, pct, returnTimingText, enemyKindName } from '../text.ts';
import { h } from './dom.ts';
import { icon, miniDiamond } from './icons.ts';
import { effectList, terrainAt, unitCost } from './sheet-kit.ts';

/** Zoom (hex radius) from which every unit that is not ready shows its badge. */
export const BADGE_ZOOM = 34;

/** What the layer asks of the map. */
export interface MapLayerHooks {
  /** Pan so a hex is in view. */
  reveal(hex: HexIndex): void;
}

/** The mounted layer. */
export interface MapLayer {
  /** Places chips, badges and arrows for a drawn frame. */
  sync(scene: MapScene): void;
}

/** One element to show this frame. */
interface Item {
  readonly key: string;
  readonly make: () => HTMLElement;
  /** Updates content that changes without a new key (text, class). */
  readonly update?: (el: HTMLElement) => void;
  readonly x: number;
  readonly y: number;
}

/** Keeps a container's children in step with a list of keyed items. */
class KeyedLayer {
  readonly #root: HTMLElement;
  readonly #els = new Map<string, HTMLElement>();

  constructor(root: HTMLElement) {
    this.#root = root;
  }

  set(items: readonly Item[]): void {
    const keep = new Set<string>();
    for (const it of items) {
      keep.add(it.key);
      let el = this.#els.get(it.key);
      if (!el) {
        el = it.make();
        this.#els.set(it.key, el);
        this.#root.appendChild(el);
      }
      it.update?.(el);
      el.style.left = `${Math.round(it.x)}px`;
      el.style.top = `${Math.round(it.y)}px`;
    }
    for (const [key, el] of this.#els) {
      if (keep.has(key)) continue;
      el.remove();
      this.#els.delete(key);
    }
  }
}

/** Mounts the layer into the stage's chip and edge containers. */
export function mountMapLayer(
  chips: HTMLElement,
  edges: HTMLElement,
  c: GameController,
  hooks: MapLayerHooks,
): MapLayer {
  const chipLayer = new KeyedLayer(chips);
  const edgeLayer = new KeyedLayer(edges);
  return {
    sync(scene) {
      const v = c.view;
      chipLayer.set([
        ...strikeChips(c, v, scene),
        ...findTags(c, v, scene),
        ...badges(c, v, scene),
        ...terrainPill(c, v, scene),
      ]);
      edgeLayer.set(edgeArrows(c, v, scene, hooks));
    },
  };
}

// ---------------------------------------------------------------------------
// Hit-chance chips
// ---------------------------------------------------------------------------

/** Half height of a chip's touch target, and the visible chip. */
const CHIP_HALF = 20;
const CHIP_VISIBLE = 13;

function strikeChips(c: GameController, v: PlayerView, scene: MapScene): Item[] {
  const sel = c.selection;
  if (v.phase !== 'wave' || c.mode.kind !== 'none' || sel?.kind !== 'unit') return [];
  const unit = v.units.find((u) => u.id === sel.id);
  if (unit?.kind !== 'fpv' && unit?.kind !== 'outpost') return [];
  const chosen = c.target;
  const free = scene.free;
  const placed: Rect[] = [];
  const out: Item[] = [];
  // Chips keep clear of other enemy tokens and of each other.
  const tokens: { id: number; r: Rect }[] = [];
  const tk = 18 * scene.k;
  for (const [id, p] of scene.enemies) {
    tokens.push({ id, r: { x: p.x - tk, y: p.y - tk, w: 2 * tk, h: 2 * tk } });
  }
  strikeTargets(v, unit.id).forEach((t, i) => {
    const at = t.kind === 'enemy' ? scene.enemies.get(t.id) : scene.mines.get(t.hex);
    if (!at) return;
    const self = t.kind === 'enemy' ? t.id : -1;
    const isChosen =
      chosen !== null &&
      (t.kind === 'enemy'
        ? chosen.kind === 'enemy' && chosen.id === t.id
        : chosen.kind === 'mine' && chosen.hex === t.hex);
    const reach = (t.kind === 'enemy' ? 24 : 9) * scene.k + 4 + CHIP_VISIBLE;
    const above = { x: at.x, y: at.y - reach };
    const below = { x: at.x, y: at.y + reach };
    const width = 64;
    const box = (p: Point): Rect => ({ x: p.x - width / 2, y: p.y - CHIP_HALF, w: width, h: 40 });
    const visible = (p: Point): Rect => ({
      x: p.x - width / 2 + 6,
      y: p.y - CHIP_VISIBLE,
      w: width - 12,
      h: 2 * CHIP_VISIBLE,
    });
    const fits = (p: Point): boolean =>
      p.y - CHIP_VISIBLE >= free.y &&
      p.y + CHIP_VISIBLE <= free.y + free.h &&
      !placed.some((r) => overlaps(r, box(p))) &&
      !tokens.some((o) => o.id !== self && overlaps(o.r, visible(p)));
    const side = { x: at.x + reach + width / 2 - CHIP_VISIBLE, y: at.y };
    const p = [above, below, side].find(fits) ?? above;
    if (!inside(free, p)) return;
    placed.push(box(p));
    const name = targetName(v, t);
    const text = pct(t.chance);
    out.push({
      key: `strike:${t.kind === 'enemy' ? `e${t.id}` : `m${t.hex}`}`,
      x: p.x,
      y: p.y,
      make: () =>
        h('button', {
          class: 'mchip',
          attrs: { type: 'button', 'data-testid': 'chance-chip' },
          onClick: () => {
            c.chooseStrike(
              unit.id,
              t.kind === 'enemy' ? { kind: 'enemy', id: t.id } : { kind: 'mine', hex: t.hex },
            );
          },
        }),
      update: (el) => {
        const label = txt.target.hitChance(name, text, t.jammed, isChosen);
        el.classList.toggle('chosen', isChosen);
        el.setAttribute('aria-label', label);
        el.setAttribute('aria-pressed', String(isChosen));
        el.setAttribute('aria-keyshortcuts', i < 9 ? String(i + 1) : '');
        const sig = `${text}|${t.jammed ? txt.target.ew : ''}`;
        if (el.dataset['sig'] === sig) return;
        el.dataset['sig'] = sig;
        el.replaceChildren(
          h('span', null, text, t.jammed ? h('span', { class: 'ewtag' }, txt.target.ew) : null),
        );
      },
    });
  });
  return out;
}

/** While a hex to search is chosen: the chance to find an enemy unit on each hex. */
function findTags(c: GameController, v: PlayerView, scene: MapScene): Item[] {
  const { mode } = c;
  if (mode.kind !== 'scout' || mode.hex === null) return [];
  const out: Item[] = [];
  for (const [hex, chance] of searchOdds(v, mode.unitId, mode.hex).find) {
    const p = hexCenter(scene.layout, hex);
    if (!inside(scene.free, p)) continue;
    const text = pct(chance);
    out.push({
      key: `find:${hex}`,
      x: p.x,
      y: p.y,
      make: () => h('div', { class: 'mtag find', attrs: { 'data-testid': 'find-chance' } }),
      update: (el) => {
        if (el.textContent !== text) el.textContent = text;
      },
    });
  }
  return out;
}

function targetName(v: PlayerView, t: StrikeTarget): string {
  if (t.kind === 'mine') return txt.names.mine;
  const e = v.enemies.find((x) => x.id === t.id);
  return e ? enemyKindName(e.kind) : txt.names.enemyUnit;
}

// ---------------------------------------------------------------------------
// Timing badges
// ---------------------------------------------------------------------------

/** The timing badge of a game unit, or `null`. */
export function badgeText(v: PlayerView, u: UnitView): string | null {
  if (v.phase === 'planning') {
    const turns = unitTravelTurns(v, u.kind, u.route);
    if (u.deploy === 'reserve') return moveTimingText(turns, false);
    if (u.destination === null) return null;
    if (u.destination === v.warehouse) return returnTimingText(turns, unitCost(v, u.kind));
    return moveTimingText(turns, true);
  }
  return v.phase === 'wave' ? unitBadgeText(v, u) : null;
}

/** The screen box of a timing badge centred at `at` (24 px tall, width from the text). */
function badgeBox(at: Point, text: string): Rect {
  const w = text.length * 6.4 + 34;
  return { x: at.x - w / 2, y: at.y - 12, w, h: 24 };
}

/**
 * Where a unit's timing badge goes: under its base, tags and pips (`under`,
 * in token units), or above the piece when the space under it covers another
 * token or badge (and above is clear).
 */
export function badgeSpot(
  p: Point,
  k: number,
  text: string,
  tokens: readonly Point[],
  placed: readonly Rect[] = [],
  under = 33,
): Point {
  const below = { x: p.x, y: p.y + under * k + 4 };
  const above = { x: p.x, y: p.y - 24 * k - 16 };
  const t = 17 * k;
  const clear = (at: Point): boolean => {
    const b = badgeBox(at, text);
    return (
      !tokens.some((q) => overlaps(b, { x: q.x - t, y: q.y - t, w: 2 * t, h: 2 * t })) &&
      !placed.some((r) => overlaps(b, r))
    );
  };
  return clear(below) || !clear(above) ? below : above;
}

function badges(c: GameController, v: PlayerView, scene: MapScene): Item[] {
  const sel = c.selection;
  const selId = sel?.kind === 'unit' ? sel.id : null;
  const all = scene.camera.size >= BADGE_ZOOM;
  // Names take more room under a base than numbers do.
  const under = scene.layout.size >= NAME_SIZE ? 40 : 33;
  const out: Item[] = [];
  const placed: Rect[] = [];
  for (const u of v.units) {
    // While planning only the selected unit shows its timing; there are many orders.
    if (u.id !== selId && !(all && v.phase === 'wave')) continue;
    const text = badgeText(v, u);
    const p = scene.units.get(u.id);
    if (text === null || !p) continue;
    const others: Point[] = [];
    for (const [id, q] of scene.units) if (id !== u.id) others.push(q);
    others.push(...scene.enemies.values(), ...scene.trucks.values(), scene.warehouse);
    const spot = badgeSpot(p, scene.k, text, others, placed, under);
    if (!inside(scene.free, spot)) continue;
    // Near the side of the screen the badge moves in, so all of it is readable.
    const { x, w } = scene.free;
    const half = Math.min(badgeBox(spot, text).w, w) / 2;
    const at = { x: Math.max(x + half, Math.min(x + w - half, spot.x)), y: spot.y };
    placed.push(badgeBox(at, text));
    out.push({
      key: `badge:${u.id}`,
      x: at.x,
      y: at.y,
      make: () => h('div', { class: 'mtag', attrs: { 'data-testid': 'map-badge' } }),
      update: (el) => {
        if (el.dataset['sig'] === text) return;
        el.dataset['sig'] = text;
        el.replaceChildren(icon('hourglass', 12), text);
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Terrain pill
// ---------------------------------------------------------------------------

/** The terrain pill in one line, for screen readers: `Village: UAV finds enemies (60%), …`. */
export function pillText(v: PlayerView, hex: HexIndex): string {
  const effects = terrainEffects(v, hex).map((e) => e.text);
  return `${terrainAt(v, hex)}: ${effects.join(', ')}`;
}

/** Label of an observer chip: `Wing 1 · 2 turns left` (`last turn` on the last one). */
export function observerLabel(name: string, turnsLeft: number): string {
  return `${name} · ${turnsLeft <= 1 ? txt.map.lastTurn : txt.map.turnsLeft(turnsLeft)}`;
}

/** The widest a terrain pill gets (`.tpill` in styles.css). */
const PILL_WIDTH = 300;

/**
 * The terrain pill, and under it one chip per recon wing whose UAV watches
 * the hex; a chip selects that wing (docs/UI.md section 3).
 */
function terrainPill(c: GameController, v: PlayerView, scene: MapScene): Item[] {
  const hex = c.pill;
  if (hex === null) return [];
  const watchers = c.observersAt(hex);
  // An FPV spot that could search this unseen hex (DESIGN.md 6.24).
  const searcher = searcherFor(v, hex);
  const p = hexCenter(scene.layout, hex);
  if (!inside(scene.free, p, 24 * scene.k)) return [];
  const effects = terrainEffects(v, hex);
  // Two observer chips per row, each row 40 px with its gap: keep the hex clear.
  const chipRows = searcher !== null ? 1 : Math.ceil(watchers.length / 2);
  const high = 42 + effects.length * 19 + chipRows * 40;
  const lift = 24 * scene.k + 4 + high / 2;
  const { free } = scene;
  // Above the hex, below it, or on the roomier side as far as it fits.
  const above = p.y - lift - high / 2 >= free.y;
  const below = p.y + lift + high / 2 <= free.y + free.h;
  const up = above || (!below && p.y - free.y > free.y + free.h - p.y);
  const y = Math.max(
    free.y + high / 2,
    Math.min(free.y + free.h - high / 2, up ? p.y - lift : p.y + lift),
  );
  const text = pillText(v, hex);
  const half = Math.min(PILL_WIDTH, Math.max(...effects.map((e) => e.text.length)) * 7 + 48) / 2;
  const labels = watchers.map((w) => observerLabel(c.name(w.unitId), w.turnsLeft));
  const search = searcher === null ? null : txt.hex.search(c.name(searcher));
  const sig = [text, txt.common.details, search ?? '', ...labels].join('|');
  return [
    {
      key: 'pill',
      x: Math.max(scene.free.x + half, Math.min(scene.free.x + scene.free.w - half, p.x)),
      y,
      make: () => h('div', { class: 'tpwrap' }),
      update: (el) => {
        if (el.dataset['sig'] === sig) return;
        el.dataset['sig'] = sig;
        const pill = h(
          'button',
          {
            class: 'tpill',
            attrs: {
              type: 'button',
              'data-testid': 'terrain-pill',
              'aria-label': txt.map.terrainDetails(text),
            },
            onClick: () => {
              c.pillDetails();
            },
          },
          h(
            'span',
            { class: 'phead' },
            h('b', null, terrainAt(v, hex)),
            h('span', { class: 'pmore' }, txt.common.details, icon('chevRight', 14)),
          ),
          effectList(effects),
        );
        if (searcher !== null && search !== null) {
          const go = h(
            'button',
            {
              class: 'tpchip',
              attrs: { type: 'button', 'data-testid': 'search-here' },
              onClick: () => {
                c.beginScout(searcher, hex);
              },
            },
            icon('search', 14),
            search,
          );
          el.replaceChildren(pill, h('div', { class: 'tpchips' }, go));
          return;
        }
        if (watchers.length === 0) {
          el.replaceChildren(pill);
          return;
        }
        const chips = h(
          'div',
          { class: 'tpchips', attrs: { 'aria-label': txt.map.watchers } },
          watchers.map((w, i) =>
            h(
              'button',
              {
                class: 'tpchip',
                attrs: { type: 'button', 'data-testid': `observer-${w.unitId}` },
                onClick: () => {
                  c.select({ kind: 'unit', id: w.unitId });
                },
              },
              icon('eye', 14),
              labels[i] ?? '',
            ),
          ),
        );
        el.replaceChildren(pill, chips);
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Off-screen arrows
// ---------------------------------------------------------------------------

type Edge = 'left' | 'right' | 'top' | 'bottom';

/** The screen edge a point outside `r` lies beyond (seen from the centre of `r`). */
export function edgeOf(r: Rect, p: Point): Edge | null {
  if (inside(r, p, -6)) return null;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = (p.x - cx) / (r.w / 2);
  const dy = (p.y - cy) / (r.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'top' : 'bottom';
}

const CHEVRON = {
  left: 'chevLeft',
  right: 'chevRight',
  top: 'chevUp',
  bottom: 'chevDown',
} as const;

function edgeArrows(
  c: GameController,
  v: PlayerView,
  scene: MapScene,
  hooks: MapLayerHooks,
): Item[] {
  const free = scene.free;
  const cx = free.x + free.w / 2;
  const cy = free.y + free.h / 2;
  const groups = new Map<Edge, { e: EnemyView; p: Point; d: number }[]>();
  for (const e of v.enemies) {
    const p = scene.enemies.get(e.id);
    if (!p) continue;
    const side = edgeOf(free, p);
    if (side === null) continue;
    const list = groups.get(side) ?? [];
    list.push({ e, p, d: Math.hypot(p.x - cx, p.y - cy) });
    groups.set(side, list);
  }
  const out: Item[] = [];
  for (const [side, list] of groups) {
    list.sort((a, b) => a.d - b.d);
    const near = list[0];
    if (!near) continue;
    const pos = edgePoint(free, side, near.p);
    const n = list.length;
    const letter = enemyLetter(near.e.kind);
    const label = txt.map.offScreen(n, side);
    out.push({
      key: `edge:${side}`,
      x: pos.x,
      y: pos.y,
      make: () =>
        h('button', {
          class: `edgebtn ${side}`,
          attrs: { type: 'button', 'data-testid': 'edge-arrow' },
        }),
      update: (el) => {
        el.setAttribute('aria-label', label);
        el.onclick = () => {
          hooks.reveal(near.e.hex);
          c.select({ kind: 'enemy', id: near.e.id });
        };
        const sig = `${letter}|${n}`;
        if (el.dataset['sig'] === sig) return;
        el.dataset['sig'] = sig;
        const chev = icon(CHEVRON[side], 14);
        chev.classList.add('chev');
        const parts: (Node | string)[] = [miniDiamond(letter, 18)];
        if (n > 1) parts.push(h('span', { class: 'count' }, `×${n}`));
        if (side === 'right' || side === 'bottom') parts.push(chev);
        else parts.unshift(chev);
        el.replaceChildren(...parts);
      },
    });
  }
  // The warehouse, when it is off screen.
  const wSide = edgeOf(free, scene.warehouse);
  if (wSide !== null && !groups.has(wSide)) {
    const pos = edgePoint(free, wSide, scene.warehouse);
    out.push({
      key: `edge:warehouse`,
      x: pos.x,
      y: pos.y,
      make: () =>
        h(
          'button',
          {
            class: `edgebtn home ${wSide}`,
            attrs: {
              type: 'button',
              'aria-label': txt.map.warehouseOff(wSide),
              'data-testid': 'edge-warehouse',
            },
            onClick: () => {
              hooks.reveal(v.warehouse);
            },
          },
          icon('house', 16),
        ),
    });
  }
  return out;
}

/** Where along an edge of `r` the arrow towards `p` sits. */
function edgePoint(r: Rect, side: Edge, p: Point): Point {
  const m = 34;
  const clampY = Math.max(r.y + m, Math.min(r.y + r.h - m, p.y));
  const clampX = Math.max(r.x + 40, Math.min(r.x + r.w - 40, p.x));
  switch (side) {
    case 'left':
      return { x: r.x + 26, y: clampY };
    case 'right':
      return { x: r.x + r.w - 26, y: clampY };
    case 'top':
      return { x: clampX, y: r.y + 24 };
    case 'bottom':
      return { x: clampX, y: r.y + r.h - 24 };
  }
}

function inside(r: Rect, p: Point, pad = 0): boolean {
  return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
