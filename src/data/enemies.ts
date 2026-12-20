/**
 * Enemy table (original spec, "Enemy units" and "Enemy AI and pathfinding"
 * incl. "(v1) improvements"; DESIGN.md 2.7 adds trucks in transit to the
 * raider's targets, DESIGN.md 5.24 makes AA teams and EW trucks escorts).
 *
 * @module
 */
import type { EnemyDef, EnemyKind } from './types.ts';

/** Enemy kinds in spawn-table order. */
export const ENEMY_KINDS: readonly EnemyKind[] = ['infantry', 'raider', 'armor', 'aa', 'ew'];

/** Base enemy definitions. */
export const ENEMIES: Readonly<Record<EnemyKind, EnemyDef>> = {
  infantry: {
    kind: 'infantry',
    name: 'Infantry',
    letter: 'I',
    maxHp: 1,
    movePoints: 1,
    damage: 1,
    movement: 'foot',
    dangerWeight: 1.0,
    goal: { kind: 'warehouse' },
    armored: false,
    avoidsRevealedOutposts: true,
    terrainPreference: { preferred: ['forest', 'ruins'], penalty: 0.6 },
    antiAir: null,
    jammer: null,
    description: 'Slow. Prefers forest and ruins, heads for the warehouse.',
  },
  raider: {
    kind: 'raider',
    name: 'Raider',
    letter: 'R',
    maxHp: 1,
    movePoints: 2,
    damage: 1,
    movement: 'vehicle',
    dangerWeight: 0.6,
    goal: { kind: 'hunt', targets: ['fpv', 'recon', 'truck'], range: 6 },
    armored: false,
    avoidsRevealedOutposts: true,
    terrainPreference: null,
    antiAir: null,
    jammer: null,
    description: 'Fast. Hunts FPV spots, recon wings and trucks within 6 hexes.',
  },
  armor: {
    kind: 'armor',
    name: 'Armor',
    letter: 'T',
    maxHp: 3,
    movePoints: 1,
    damage: 2,
    movement: 'vehicle',
    dangerWeight: 0.3,
    goal: { kind: 'hunt', targets: ['revealedOutpost'], range: 6 },
    armored: true,
    avoidsRevealedOutposts: false,
    terrainPreference: null,
    antiAir: null,
    jammer: null,
    description: 'Tough (3 HP). Hunts revealed outposts and does 2 damage per hit.',
  },
  aa: {
    kind: 'aa',
    name: 'AA team',
    letter: 'A',
    maxHp: 1,
    movePoints: 1,
    damage: 0,
    movement: 'foot',
    dangerWeight: 0.8,
    goal: { kind: 'escort', leaders: ['infantry'], range: 6, followDistance: 1 },
    armored: false,
    avoidsRevealedOutposts: true,
    terrainPreference: null,
    antiAir: { range: 3, chance: 0.3 },
    jammer: null,
    description:
      'Escorts the nearest infantry. Shoots down UAVs circling within 3 hexes (30% per turn).',
  },
  ew: {
    kind: 'ew',
    name: 'EW truck',
    letter: 'E',
    maxHp: 2,
    movePoints: 1,
    damage: 0,
    movement: 'vehicle',
    dangerWeight: 0.8,
    goal: { kind: 'escort', leaders: ['infantry'], range: 6, followDistance: 1 },
    armored: false,
    avoidsRevealedOutposts: true,
    terrainPreference: null,
    antiAir: null,
    jammer: { range: 3 },
    description:
      'Escorts the nearest infantry. Jams FPVs aimed within 3 hexes (hit chance 40%) and hides nearby enemies.',
  },
};
