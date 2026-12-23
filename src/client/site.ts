/**
 * What a hex means for the player (DESIGN.md 6.25): the effects of its terrain,
 * for the terrain popup, and for a game unit placed there the same from the
 * unit's side and the hexes it reaches or watches.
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
import type { IconName } from './ui/icons.ts';

/** One effect of the terrain: a line with an icon. */
export interface TerrainEffect {
  readonly icon: IconName;
  readonly text: string;
  /** Good or bad for the unit placed there; `plain` where it depends. */
  readonly tone: 'good' | 'bad' | 'plain';
}

const effect = (
  icon: IconName,
  text: string,
  tone: TerrainEffect['tone'] = 'plain',
): TerrainEffect => ({ icon, text, tone });

function infantryLikes(view: PlayerView, hex: HexIndex): boolean {
  const { terrainPreference } = view.rules.enemies.infantry;
  return terrainPreference?.preferred.includes(view.terrain[hex] ?? 'field') === true;
}

/** What the terrain of `hex` does for everyone on it, the player's units and enemy units. */
export function terrainEffects(view: PlayerView, hex: HexIndex): TerrainEffect[] {
  const say = txt.effect;
  const def = view.rules.terrain[view.terrain[hex] ?? 'field'];
  if (!def.passable) return [effect('cancel', say.impassable)];
  const { foot, vehicle } = def.moveCost;
  const out = [
    effect('uav', say.uav(def.spot.quiet.uav)),
    def.cover > 0 ? effect('shield', say.cover(def.cover)) : effect('shieldOff', say.noCover),
  ];
  if (def.blocksSight) out.push(effect('eyeOff', say.blocksView));
  if (vehicle !== null && vehicle > 1) {
    out.push(
      foot === vehicle
        ? effect('hourglass', say.everyone(vehicle))
        : effect('truck', say.vehicles(vehicle)),
    );
  }
  if (infantryLikes(view, hex)) out.push(effect('walk', say.infantry));
  return out;
}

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
export function siteEffects(view: PlayerView, kind: UnitKind, hex: HexIndex): TerrainEffect[] {
  const { rules } = view;
  const say = txt.effect;
  const def = rules.terrain[view.terrain[hex] ?? 'field'];
  const out: TerrainEffect[] = [];
  if (kind === 'outpost') {
    out.push(
      def.cover > 0
        ? effect('shield', say.cover(def.cover), 'good')
        : effect('shieldOff', say.noCover, 'bad'),
    );
    const grid = getGrid(view.width, view.height);
    const seen = new Set(unitReach(view, kind, hex));
    const hidden = hexesWithin(grid, hex, rules.sensors.groundRange).filter((h) => !seen.has(h));
    if (hidden.length > 0) out.push(effect('eyeOff', say.viewBlocked(hidden.length), 'bad'));
  } else if (def.cover > 0) {
    out.push(effect('shieldOff', say.coverOutposts));
  }
  const { vehicle } = def.moveCost;
  if (vehicle !== null && vehicle > 1) out.push(effect('truck', say.trucks(vehicle), 'bad'));
  if (infantryLikes(view, hex)) out.push(effect('walk', say.infantry, 'bad'));
  return out.length > 0 ? out : [effect('info', say.nothing)];
}
