/**
 * What the hex of a game unit means for it (DESIGN.md 6.25): the hexes it
 * reaches or watches from there, and what the terrain does. Shown right after
 * a unit is placed or moved during planning.
 *
 * @module
 */
import {
  getGrid,
  groundSight,
  hexesWithin,
  type HexIndex,
  type PlayerView,
  type UnitKind,
} from '../core/index.ts';
import { txt } from './i18n/index.ts';

/**
 * The hexes a unit of `kind` covers from `hex`: an FPV spot can strike and
 * search them, a recon wing can send its UAV there, an outpost sees them
 * (forest hides the hex behind it, DESIGN.md 6.23).
 */
export function unitReach(view: PlayerView, kind: UnitKind, hex: HexIndex): HexIndex[] {
  const grid = getGrid(view.width, view.height);
  const { rules } = view;
  if (kind === 'fpv') return hexesWithin(grid, hex, rules.units.fpv.range);
  if (kind === 'recon') return hexesWithin(grid, hex, rules.units.recon.uavRange);
  return groundSight(rules, grid, view.terrain, hex);
}

/**
 * What the terrain of `hex` does for a unit of `kind` standing there, most
 * important first. Cover and sight matter to outposts only: enemy units that
 * reach an FPV spot or a recon wing destroy it without a roll.
 */
export function siteFacts(view: PlayerView, kind: UnitKind, hex: HexIndex): string[] {
  const id = view.terrain[hex] ?? 'field';
  const { rules } = view;
  const def = rules.terrain[id];
  const facts: string[] = [];
  if (kind === 'outpost') {
    facts.push(def.cover > 0 ? txt.site.cover(def.cover) : txt.site.noCover);
    const grid = getGrid(view.width, view.height);
    const seen = new Set(unitReach(view, kind, hex));
    const hidden = hexesWithin(grid, hex, rules.sensors.groundRange).filter((h) => !seen.has(h));
    if (hidden.length > 0) facts.push(txt.site.hidden(hidden.length));
  }
  const { vehicle } = def.moveCost;
  if (vehicle !== null && vehicle > 1) facts.push(txt.site.trucks(vehicle));
  if (rules.enemies.infantry.terrainPreference?.preferred.includes(id) === true) {
    facts.push(txt.site.infantry);
  }
  return facts.length > 0 ? facts : [txt.site.nothing];
}
