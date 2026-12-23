/**
 * Terrain table (original spec, "Map and terrain"; DESIGN.md 2.4 for trucks,
 * which use the vehicle costs). Flying enemies (scout drones) pay 1 on every
 * hex, river included (spec, "Enemy units": "Ignores terrain"). Villages are
 * plain terrain since DESIGN.md 6.1 (no income, no raids).
 *
 * Finding and hitting (DESIGN.md 6.23): forest mainly hides and protects a
 * little, villages and ruins mainly protect and hide a little.
 *
 * @module
 */
import type { Signature, SpotChances, TerrainDef, TerrainId } from './types.ts';

/** Terrain ids in a fixed order (used for stable iteration). */
export const TERRAIN_IDS: readonly TerrainId[] = [
  'field',
  'forest',
  'ruins',
  'river',
  'ford',
  'village',
];

type Spot = Readonly<Record<Signature, SpotChances>>;

/** Fields and fords. */
const OPEN: Spot = {
  quiet: { uav: 0.9, near: 0.9, far: 0.6, scoutMarked: 0.65, scout: 0.5 },
  loud: { uav: 0.95, near: 1, far: 0.9, scoutMarked: 0.75, scout: 0.6 },
};

/** Villages and ruins. */
const BUILDINGS: Spot = {
  quiet: { uav: 0.6, near: 0.75, far: 0.45, scoutMarked: 0.5, scout: 0.35 },
  loud: { uav: 0.8, near: 1, far: 0.8, scoutMarked: 0.6, scout: 0.45 },
};

const WOODS: Spot = {
  quiet: { uav: 0.55, near: 0.6, far: 0.25, scoutMarked: 0.4, scout: 0.2 },
  loud: { uav: 0.7, near: 1, far: 0.5, scoutMarked: 0.5, scout: 0.3 },
};

/** No ground unit stands on the river. */
const NOBODY: SpotChances = { uav: 0, near: 0, far: 0, scoutMarked: 0, scout: 0 };

/** Base terrain definitions. */
export const TERRAIN: Readonly<Record<TerrainId, TerrainDef>> = {
  field: {
    id: 'field',
    name: 'Open field',
    passable: true,
    moveCost: { foot: 1, vehicle: 1, air: 1 },
    spot: OPEN,
    cover: 0,
    blocksSight: false,
    buildable: true,
  },
  forest: {
    id: 'forest',
    name: 'Forest',
    passable: true,
    moveCost: { foot: 1, vehicle: 2, air: 1 },
    spot: WOODS,
    cover: 0.1,
    blocksSight: true,
    buildable: true,
  },
  ruins: {
    id: 'ruins',
    name: 'Ruins',
    passable: true,
    moveCost: { foot: 1, vehicle: 1.5, air: 1 },
    spot: BUILDINGS,
    cover: 0.2,
    blocksSight: false,
    buildable: true,
  },
  river: {
    id: 'river',
    name: 'River',
    passable: false,
    moveCost: { foot: null, vehicle: null, air: 1 },
    spot: { quiet: NOBODY, loud: NOBODY },
    cover: 0,
    blocksSight: false,
    buildable: false,
  },
  ford: {
    id: 'ford',
    name: 'Ford',
    passable: true,
    moveCost: { foot: 1.5, vehicle: 1.5, air: 1 },
    spot: OPEN,
    cover: 0,
    blocksSight: false,
    buildable: true,
  },
  village: {
    id: 'village',
    name: 'Village',
    passable: true,
    moveCost: { foot: 1, vehicle: 1, air: 1 },
    spot: BUILDINGS,
    cover: 0.2,
    blocksSight: false,
    buildable: true,
  },
};
