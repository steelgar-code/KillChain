/**
 * Terrain table (original spec, "Map and terrain"; DESIGN.md 2.4 for trucks,
 * which use the vehicle costs). Flying enemies (scout drones) pay 1 on every
 * hex, river included (spec, "Enemy units": "Ignores terrain").
 *
 * @module
 */
import type { TerrainDef, TerrainId } from './types.ts';

/** Terrain ids in a fixed order (used for stable iteration). */
export const TERRAIN_IDS: readonly TerrainId[] = [
  'field',
  'forest',
  'ruins',
  'river',
  'ford',
  'village',
];

/** Base terrain definitions. */
export const TERRAIN: Readonly<Record<TerrainId, TerrainDef>> = {
  field: {
    id: 'field',
    name: 'Open field',
    passable: true,
    moveCost: { foot: 1, vehicle: 1, air: 1 },
    uavSpotChance: 0.9,
    groundSpotChance: 0.6,
    income: 0,
    buildable: true,
  },
  forest: {
    id: 'forest',
    name: 'Forest',
    passable: true,
    moveCost: { foot: 1, vehicle: 2, air: 1 },
    uavSpotChance: 0.4,
    groundSpotChance: 0.3,
    income: 0,
    buildable: true,
  },
  ruins: {
    id: 'ruins',
    name: 'Ruins',
    passable: true,
    moveCost: { foot: 1, vehicle: 1.5, air: 1 },
    uavSpotChance: 0.6,
    groundSpotChance: 0.6,
    income: 0,
    buildable: true,
  },
  river: {
    id: 'river',
    name: 'River',
    passable: false,
    moveCost: { foot: null, vehicle: null, air: 1 },
    uavSpotChance: 0,
    groundSpotChance: 0,
    income: 0,
    buildable: false,
  },
  ford: {
    id: 'ford',
    name: 'Ford',
    passable: true,
    moveCost: { foot: 1.5, vehicle: 1.5, air: 1 },
    uavSpotChance: 0.9,
    groundSpotChance: 0.6,
    income: 0,
    buildable: true,
  },
  village: {
    id: 'village',
    name: 'Village',
    passable: true,
    moveCost: { foot: 1, vehicle: 1, air: 1 },
    uavSpotChance: 0.75,
    groundSpotChance: 0.6,
    income: 1,
    buildable: true,
  },
};
