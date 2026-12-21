/**
 * Building blocks of the bottom sheet (docs/UI.md section 3): the sheet
 * head (glyph, title, one-line stat fragment, (i), close), option rows with
 * timing tags, and small read helpers over the player's view (unit costs,
 * travel turns, AA ranges) shared by the sheet modules.
 *
 * @module
 */
import {
  getGrid,
  hexDistance,
  travelTurns,
  type HexIndex,
  type PlayerView,
  type UnitView,
} from '../../core/index.ts';
import type { GameController } from '../controller.ts';
import { terrainName } from '../text.ts';
import { h, type Child } from './dom.ts';
import { BLOCKED_EVENT, iconButton, infoButton } from './widgets.ts';

/** What the sheet shows: a head and a body; `kind` names the state (tests, CSS). */
export interface SheetContent {
  readonly kind: string;
  readonly head: HTMLElement;
  readonly body: readonly Child[];
}

/** Options of {@link sheetHead}. */
export interface HeadOptions {
  /** Small tile or diamond before the title. */
  readonly glyph?: Child;
  readonly title: Child;
  /** One-line stat fragment after the title. */
  readonly frag?: Child;
  /** (i) popover: title and rule text. */
  readonly info?: readonly [string, string] | null;
  /** Extra controls before the (i) button. */
  readonly extra?: Child;
  /** Close button action (omitted: no close button). */
  readonly close?: () => void;
}

/** The sheet head row. */
export function sheetHead(o: HeadOptions): HTMLElement {
  return h(
    'div',
    { class: 'sh-head' },
    o.glyph ?? null,
    h(
      'div',
      { class: 'sh-title' },
      h('h2', null, o.title),
      o.frag !== undefined && o.frag !== null ? h('span', { class: 'frag' }, o.frag) : null,
    ),
    o.extra ?? null,
    o.info ? infoButton(o.info[0], o.info[1]) : null,
    o.close
      ? iconButton('close', 'Close', { key: 'sheet-close', onClick: o.close, shortcut: 'Escape' })
      : null,
  );
}

/** Closes the sheet: drops the selection (and any mode or target). */
export function closer(c: GameController): () => void {
  return () => {
    c.cancelMode();
    c.select(null);
  };
}

/** Supply cost of a unit kind (0 if unknown). */
export function unitCost(v: PlayerView, kind: string): number {
  return (
    (v.rules.units as unknown as Record<string, { cost: number } | undefined>)[kind]?.cost ?? 0
  );
}

/** Display name of the terrain on a hex. */
export function terrainAt(v: PlayerView, hex: HexIndex): string {
  return terrainName(v.terrain[hex] ?? 'field', v.rules);
}

/** Move points a unit of this kind travels per turn (DESIGN.md 6.6). */
export function travelPoints(v: PlayerView, kind: string): number {
  const def = (
    v.rules.units as unknown as Record<string, { travelMovePoints?: number } | undefined>
  )[kind];
  return def?.travelMovePoints ?? v.rules.logistics.truckMovePoints;
}

/** Wave turns a unit needs for a route (`null`: no route). */
export function unitTravelTurns(
  v: PlayerView,
  kind: string,
  route: readonly HexIndex[] | null,
): number | null {
  if (route === null) return null;
  const n = travelTurns(v.rules, v.terrain, travelPoints(v, kind), route);
  return Number.isFinite(n) ? n : null;
}

/** Wave turns a truck needs for its route (`null`: no route). */
export function truckTravelTurns(v: PlayerView, route: readonly HexIndex[] | null): number | null {
  if (route === null) return null;
  const n = travelTurns(v.rules, v.terrain, v.rules.logistics.truckMovePoints, route);
  return Number.isFinite(n) ? n : null;
}

/** The highest AA chance of spotted enemy units whose AA range covers `hex`, or `null`. */
export function aaThreatAt(v: PlayerView, hex: HexIndex): number | null {
  const grid = getGrid(v.width, v.height);
  let best: number | null = null;
  for (const e of v.enemies) {
    const aa = (
      v.rules.enemies as unknown as Record<
        string,
        { antiAir: { range: number; chance: number } | null } | undefined
      >
    )[e.kind]?.antiAir;
    if (aa && hexDistance(grid, e.hex, hex) <= aa.range) {
      best = Math.max(best ?? 0, aa.chance);
    }
  }
  return best;
}

/** True if the unit is not ready (packing, travelling, digging in). */
export function notReady(u: UnitView): boolean {
  return u.deploy === 'packing' || u.deploy === 'travelling' || u.deploy === 'diggingIn';
}

/** Options of {@link optionRow}. */
export interface OptionRow {
  readonly key: string;
  readonly label: Child;
  readonly icon: Child;
  /** Timing tag at the right, e.g. `pack 1 · travel 4 · dig in 1`. */
  readonly tag?: Child;
  readonly onClick: () => void;
  readonly pressed?: boolean;
  readonly tier?: 'secondary' | 'quiet';
  readonly disabledReason?: string | null;
}

/**
 * A full-width option row of the planning sheet (42 px): icon, label and a
 * timing tag. Disabled rows explain why when pressed.
 */
export function optionRow(o: OptionRow): HTMLButtonElement {
  const reason = o.disabledReason ?? null;
  return h(
    'button',
    {
      class: `orow ${o.tier ?? 'secondary'}${o.pressed === true ? ' on' : ''}${reason !== null ? ' off' : ''}`,
      key: o.key,
      attrs: {
        type: 'button',
        'aria-pressed': o.pressed === undefined ? undefined : String(o.pressed),
        'aria-disabled': reason !== null ? 'true' : undefined,
        title: reason ?? undefined,
      },
      onClick: (ev) => {
        if (reason === null) o.onClick();
        else if (ev.currentTarget instanceof HTMLElement) {
          ev.currentTarget.dispatchEvent(
            new CustomEvent<string>(BLOCKED_EVENT, { bubbles: true, detail: reason }),
          );
        }
      },
    },
    o.icon,
    h('span', { class: 'lbl' }, o.label),
    o.tag !== undefined ? h('span', { class: 'otag' }, o.tag) : null,
  );
}
