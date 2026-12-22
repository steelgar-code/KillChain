/**
 * Colour tokens of the client (docs/UI.md section 5).
 *
 * One source for both worlds: {@link UI} tokens become CSS custom properties
 * (`--surface`, `--brass`, ...) through {@link cssVariables}, and the canvas
 * renderer reads {@link MAP} directly. Colours never carry information alone:
 * every coloured cue on the map or in a panel also has a letter, glyph,
 * shape or text.
 *
 * Roles (UI.md): Signal Brass is the primary colour (END TURN, selection
 * brackets, the action line, crates); Crimson only marks a commit or a
 * threat (STRIKE, the selected target, the approach glow); Cartography Blue
 * is the player's tiles and truck routes; Alert Orange only means "no truck
 * route"; Field Green is ready and income.
 *
 * @module
 */

/** Panel and page colours (exported as CSS variables). */
export const UI = {
  /** App background. */
  bg: '#141A15',
  /** Smoked Slate: top bar pills, sheet, dock, event scrim base. */
  surface: 'rgba(20, 26, 21, 0.88)',
  /** Opaque fallback where `backdrop-filter` is missing. */
  surfaceSolid: '#18201A',
  /** Brass hairline: 1 px borders on panels. */
  hairline: 'rgba(212, 198, 165, 0.22)',
  /** Hairline of secondary buttons. */
  hairlineBtn: 'rgba(212, 198, 165, 0.28)',
  /** Faint hairline of quiet buttons and row separators. */
  hairlineQuiet: 'rgba(212, 198, 165, 0.16)',
  brass: '#D4A039',
  /** Dark label on brass. */
  brassInk: '#161D17',
  crimson: '#C84640',
  blue: '#4F86B8',
  blueLight: '#9CC0E2',
  green: '#5CB874',
  orange: '#E2793B',
  brick: '#9A5043',
  threat: '#D98A7C',
  ew: '#B9A8E6',
  ink: '#F4F1E8',
  quiet: '#C7CFC8',
  dim: '#A3ACA5',
} as const;

/** Name of a {@link UI} token. */
export type UiToken = keyof typeof UI;

/** Canvas colours of the map. */
export const MAP = {
  /** Behind the hex field. */
  backdrop: '#101511',
  /** Base fill per terrain id; unknown ids use `terrainFallback`. */
  terrain: {
    field: '#b9b388',
    forest: '#58763f',
    ruins: '#9f998c',
    river: '#3f78a0',
    ford: '#7fa9c0',
    village: '#c9ad76',
  } as Readonly<Record<string, string>>,
  terrainFallback: '#9a9a80',
  hexEdge: 'rgba(24, 28, 16, 0.30)',
  treeShadow: 'rgba(18, 28, 10, 0.45)',
  treeCrown: ['#3f5f2b', '#4a6b32', '#557a3a', '#456530'] as readonly string[],
  treeLight: 'rgba(196, 220, 140, 0.30)',
  rubble: ['#7b766b', '#8a8579', '#6c675d'] as readonly string[],
  rubbleDark: 'rgba(40, 36, 30, 0.45)',
  water: '#3f78a0',
  waterDeep: '#33658a',
  waterLight: 'rgba(225, 240, 255, 0.35)',
  bank: '#a89a6c',
  bankDark: 'rgba(60, 52, 30, 0.55)',
  fordStone: '#d8d2bc',
  roof: ['#8a5a32', '#7a4e2c', '#94643a'] as readonly string[],
  roofLight: 'rgba(255, 236, 200, 0.28)',
  wall: '#e2d4b0',
  /** Fog of war over unobserved hexes (planning, wave). */
  fogPlanning: 'rgba(14, 17, 10, 0.18)',
  fogWave: 'rgba(14, 17, 10, 0.34)',
  fogHatch: 'rgba(0, 0, 0, 0.12)',

  /** The player's game units on the minimap. */
  tileLight: UI.blueLight,
  /** Round bases under the pieces: rim, top (light to dark) and side. */
  bases: {
    own: { rim: '#A9D2F7', light: '#5B9BD6', dark: '#2B6299', edge: '#123456' },
    /** Not ready (packing, travelling, digging in), recharging or returning. */
    idle: { rim: '#B9C2C7', light: '#8C989F', dark: '#59646B', edge: '#2C3338' },
    /** A hidden outpost on Hold fire: a dark base with a light blue dashed rim. */
    hidden: { rim: UI.blueLight, light: '#4B6B62', dark: '#2A3A35', edge: '#141D1A' },
    enemy: { rim: '#FFB0A2', light: '#C9584A', dark: '#8A2D24', edge: '#4A130F' },
    target: { rim: '#FFFFFF', light: '#F0604F', dark: '#B52E27', edge: '#5C1410' },
  },
  /** Base of a planned order, under a dashed white rim. */
  basePlanned: 'rgba(79, 134, 184, 0.35)',
  /** Shadow of a base on the ground and of a piece on its base. */
  pieceShadow: 'rgba(0, 0, 0, 0.32)',
  /** Tints of a wreck and of enemy pieces that fly without a base. */
  burnt: '#4A4541',
  airEnemy: '#FF8F7A',
  /** Number and letter tags of the pieces. */
  tagOwn: '#1D4F80',
  tagEnemy: '#8D2B22',
  /** Marks of destroyed units: scorched ground, the wreck, its fire and smoke. */
  scorch: 'rgba(22, 18, 14, 0.62)',
  flame: '#D9622B',
  flameCore: '#F6C85A',
  smoke: '86, 84, 80',
  /** Dark outline of every token. */
  edge: '#0F1712',
  glyph: '#FFFFFF',
  /** Number badge background. */
  badge: UI.bg,

  threat: UI.threat,
  ew: UI.ew,

  brass: UI.brass,
  brassInk: UI.brassInk,
  crimson: UI.crimson,
  green: UI.green,
  orange: UI.orange,
  ink: UI.ink,
  quiet: UI.quiet,

  /** Dark halo around chips and lines. */
  halo: 'rgba(12, 16, 13, 0.88)',
  /** Chip surface (Smoked Slate). */
  chip: UI.surface,
  chipLine: UI.hairlineBtn,

  intel: 'rgba(200, 70, 64, 0.36)',
  build: 'rgba(244, 241, 232, 0.72)',
  /** Map outside a wing's reach while a UAV area or mission is chosen. */
  outOfReach: 'rgba(10, 14, 11, 0.55)',
  uavArea: 'rgba(79, 134, 184, 0.12)',
  uavRing: UI.blueLight,
  /** The selected recon wing's area: solid, brighter ring and a light fill. */
  uavAreaPicked: 'rgba(156, 192, 226, 0.2)',
  uavRingPicked: '#CFE3F5',
  /** Area of a UAV that holds its mission to watch enemy units. */
  watchArea: 'rgba(212, 160, 57, 0.14)',
  hover: 'rgba(255, 255, 255, 0.5)',
  /** Revealed mine: dark disc with a light brick rim. */
  mine: 'rgba(20, 26, 21, 0.85)',
  /** "Sapper risk" overlay over recently used truck hexes. */
  sapperRisk: 'rgba(217, 138, 124, 0.85)',
  /** Ground shadow under airborne enemies (scout drones). */
  airShadow: 'rgba(0, 0, 0, 0.42)',
  textShadow: 'rgba(12, 16, 13, 0.85)',

  /** Approach glow and its chevrons (Crimson). */
  glow: 'rgba(200, 70, 64, 0.36)',
  chevron: '#E8918A',
  /** Truck routes: Cartography Blue outbound, quiet grey returning. */
  routeTruck: UI.blue,
  routeBack: 'rgba(199, 207, 200, 0.75)',
} as const;

/** Effect (floating result) colours by tone. */
export const FX_COLORS = {
  good: UI.green,
  bad: '#EBB5AB',
  neutral: UI.quiet,
  info: UI.blueLight,
  supply: UI.green,
} as const;

/** Effect chip border colours by tone. */
export const FX_BORDERS = {
  good: 'rgba(92, 184, 116, 0.8)',
  bad: UI.threat,
  neutral: UI.hairlineBtn,
  info: 'rgba(156, 192, 226, 0.7)',
  supply: 'rgba(92, 184, 116, 0.8)',
} as const;

/** Tone of an effect text. */
export type FxTone = keyof typeof FX_COLORS;

/** Converts a camelCase token name to a CSS custom property name. */
export function cssVarName(token: string): string {
  return `--${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** CSS custom properties for every {@link UI} token, e.g. `--surface-solid`. */
export function cssVariables(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(UI)) {
    out[cssVarName(k)] = v;
  }
  return out;
}

/** Writes the {@link UI} tokens as CSS custom properties on an element (usually `:root`). */
export function applyCssVariables(el: HTMLElement): void {
  for (const [name, value] of Object.entries(cssVariables())) {
    el.style.setProperty(name, value);
  }
}

/** Colours of the landscape look of the terrain (`render/landscape.ts`). */
export const LAND = {
  grassDark: '#727f42',
  grassLight: '#a0a457',
  grassDry: '#bcae68',
  /** Ground under the things that stand on a terrain; other terrains are grass. */
  ground: { forest: '#4a5e2c', ruins: '#8f897b', village: '#b39a63' } as Readonly<
    Record<string, string>
  >,
  crops: ['#a8954c', '#7f8a44', '#9a7f48', '#b7a558'] as readonly string[],
  furrow: 'rgba(52, 44, 18, 0.34)',
  ridge: 'rgba(255, 240, 180, 0.24)',
  tuft: 'rgba(46, 60, 22, 0.42)',
  sand: '#d6c08a',
  sandDark: '#b59c63',
  shore: '#2b5f78',
  water: '#4191b3',
  waterMid: '#3782a5',
  waterDeep: '#2f7596',
  waterLight: 'rgba(226, 244, 255, 0.5)',
  planks: ['#8f6b41', '#9c774a', '#836039', '#a5814f'] as readonly string[],
  beam: '#5a4027',
  /** Trees: dark, middle and light tone. */
  fir: [
    ['#1c3417', '#315428', '#5a8140'],
    ['#1f3818', '#38592a', '#648944'],
    ['#1a2f16', '#2c4b25', '#4f7539'],
  ] as readonly (readonly [string, string, string])[],
  leaf: [
    ['#3c5a24', '#5d8034', '#92b252'],
    ['#45602a', '#6b873a', '#a3b85a'],
  ] as readonly (readonly [string, string, string])[],
  trunk: '#4d3823',
  wall: '#d8c8a4',
  roofs: ['#b0563a', '#a34c33', '#bd6844'] as readonly string[],
  stone: '#a59e90',
  outline: 'rgba(18, 24, 10, 0.72)',
  shadow: 'rgba(16, 24, 8, 0.38)',
  hexEdge: 'rgba(22, 28, 12, 0.42)',
  hexEdgeTop: 'rgba(14, 20, 8, 0.2)',
  border: 'rgba(12, 15, 8, 0.85)',
  /** Darker than on the classic look: the ground itself varies more. */
  fogPlanning: 'rgba(12, 18, 12, 0.24)',
  fogWave: 'rgba(12, 18, 14, 0.5)',
} as const;
