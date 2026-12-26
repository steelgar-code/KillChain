/**
 * FPV scouting on the screen (DESIGN.md 6.24): the odds of a search, read
 * from the view, and which FPV spot to offer for a hex.
 *
 * Two rolls, shown apart: finding an enemy unit, per hex of the searched
 * area, and hitting the one that is struck. As everywhere, only EW trucks the
 * player can see count.
 *
 * @module
 */
import {
  findChance,
  getGrid,
  hexDistance,
  hexesWithin,
  hitChanceOn,
  type EnemyKind,
  type HexIndex,
  type PlayerView,
} from '../core/index.ts';
import { pct } from './i18n/index.ts';

/** The lowest and the highest chance in the searched area. */
export type ChanceRange = readonly [number, number];

/** What the player is shown before a search. */
export interface SearchOdds {
  /** Chance to find an enemy unit on each hex of the area that can hold one. */
  readonly find: ReadonlyMap<HexIndex, number>;
  /** The kind whose last-seen marker is in the area: the chances are for that unit. */
  readonly marker: EnemyKind | null;
  readonly findRange: ChanceRange;
  readonly hitRange: ChanceRange;
}

/** True if an EW truck the player sees jams `hex`. */
function jammedAt(view: PlayerView, hex: HexIndex): boolean {
  const grid = getGrid(view.width, view.height);
  return view.enemies.some((e) => {
    const { jammer } = view.rules.enemies[e.kind];
    return jammer !== null && hexDistance(grid, e.hex, hex) <= jammer.range;
  });
}

/** `55%`, or `35–65%` where the hexes of the area differ. */
export function rangeText([low, high]: ChanceRange): string {
  return pct(low) === pct(high) ? pct(low) : `${String(Math.round(low * 100))}–${pct(high)}`;
}

/** The hexes a drone sent to `hex` searches. */
export function searchArea(view: PlayerView, hex: HexIndex): HexIndex[] {
  return hexesWithin(getGrid(view.width, view.height), hex, view.rules.units.fpv.scoutRadius);
}

/**
 * The odds of a search around `hex` by the FPV spot `unitId`. The chances to
 * find are for infantry, or for the unit whose last-seen marker is in the area
 * (the nearest to `hex`, if there are several).
 */
export function searchOdds(view: PlayerView, unitId: number, hex: HexIndex): SearchOdds {
  const grid = getGrid(view.width, view.height);
  const { rules } = view;
  const area = searchArea(view, hex);
  const marker =
    view.lastSeen
      .filter((m) => area.includes(m.hex))
      .sort((a, b) => hexDistance(grid, a.hex, hex) - hexDistance(grid, b.hex, hex))[0]
      ?.enemyKind ?? null;
  const kind = marker ?? 'infantry';
  const flies = rules.enemies[kind].movement === 'air';
  const spot = view.units.find((u) => u.id === unitId);
  if (spot?.kind !== 'fpv') {
    return { find: new Map(), marker, findRange: [0, 0], hitRange: [0, 0] };
  }
  // No enemy unit hides where a game unit stands.
  const taken = new Set([view.warehouse, ...view.units.map((u) => u.hex)]);
  const find = new Map<HexIndex, number>();
  const hit: number[] = [];
  for (const h of area) {
    const terrain = view.terrain[h] ?? 'field';
    if (!flies && (!rules.terrain[terrain].passable || taken.has(h))) continue;
    const jammed = jammedAt(view, h);
    find.set(h, findChance(rules, kind, terrain, marker !== null, jammed, spot.rank));
    hit.push(hitChanceOn(rules, spot, flies ? null : terrain, jammed));
  }
  const range = (all: readonly number[]): ChanceRange =>
    all.length === 0 ? [0, 0] : [Math.min(...all), Math.max(...all)];
  return { find, marker, findRange: range([...find.values()]), hitRange: range(hit) };
}

/** True if an FPV spot could launch a drone now: ready, with a drone and its launch. */
function canLaunch(view: PlayerView, unit: PlayerView['units'][number]): boolean {
  return (
    view.phase === 'wave' &&
    unit.kind === 'fpv' &&
    unit.deploy === 'ready' &&
    unit.stock > 0 &&
    unit.launches < view.rules.units.fpv.launchesPerTurn
  );
}

/**
 * The FPV spot to offer for a search of `hex`, or `null`: only where the
 * player sees nothing, or where an enemy unit was last seen. The spot with the
 * most drones, then the nearest.
 */
export function searcherFor(view: PlayerView, hex: HexIndex): number | null {
  // A hex searched this turn may be searched again: that was only a roll.
  const seen = view.coverage[hex] ?? 0;
  const known = (seen === 1 || seen === 2) && !view.lastSeen.some((m) => m.hex === hex);
  if (known) return null;
  const grid = getGrid(view.width, view.height);
  const { range } = view.rules.units.fpv;
  const spots = view.units
    .filter((u) => canLaunch(view, u) && hexDistance(grid, u.hex, hex) <= range)
    .map((u) => ({
      id: u.id,
      stock: u.kind === 'fpv' ? u.stock : 0,
      distance: hexDistance(grid, u.hex, hex),
    }))
    .sort((a, b) => b.stock - a.stock || a.distance - b.distance);
  return spots[0]?.id ?? null;
}
