/**
 * Colour tokens of the client: the prototype's olive / dark military palette,
 * polished for the tactical map.
 *
 * One source for both worlds: {@link UI} tokens become CSS custom properties
 * (`--bg`, `--panel`, ...) through {@link cssVariables}, and the canvas
 * renderer reads {@link MAP} directly. Colours never carry information alone:
 * every coloured cue on the map or in the panel also has a letter, symbol,
 * pattern or text.
 *
 * @module
 */

/** Panel and page colours (exported as CSS variables). */
export const UI = {
  bg: '#1d2218',
  bgDeep: '#151a10',
  panel: '#283020',
  panelRaised: '#313a27',
  line: '#3b4430',
  ink: '#ecebe0',
  mute: '#a7ab96',
  blue: '#5b9cff',
  blueInk: '#0b1830',
  red: '#e5533c',
  redInk: '#1d0904',
  gold: '#ffd166',
  green: '#8fd18a',
  orange: '#e8a33c',
} as const;

/** Name of a {@link UI} token. */
export type UiToken = keyof typeof UI;

/** Canvas colours of the tactical map. */
export const MAP = {
  /** Behind the hex field. */
  backdrop: '#11150c',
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
  fogPlanning: 'rgba(14, 17, 10, 0.22)',
  fogWave: 'rgba(14, 17, 10, 0.38)',
  fogHatch: 'rgba(0, 0, 0, 0.12)',
  friendly: '#2f6fd6',
  friendlyLight: '#5b9cff',
  friendlyInk: '#0b1830',
  symbol: '#eef4ff',
  outpost: '#3f6f3a',
  hostile: '#d8432c',
  hostileInk: '#3a0f08',
  hostileLight: '#ff7a63',
  intel: 'rgba(229, 83, 60, 0.42)',
  spawnTick: 'rgba(229, 83, 60, 0.55)',
  memory: 'rgba(200, 40, 20, 1)',
  build: 'rgba(255, 255, 255, 0.75)',
  aim: 'rgba(91, 156, 255, 0.22)',
  range: 'rgba(140, 185, 255, 0.85)',
  uavArea: 'rgba(91, 156, 255, 0.10)',
  uavRing: 'rgba(150, 195, 255, 0.95)',
  /** Planned UAV area of a pending order (DESIGN.md 6.3): warm ghost ring. */
  uavPlanned: 'rgba(255, 228, 170, 0.95)',
  /** Strike targets of the selected FPV spot (DESIGN.md 6.2). */
  strikeTarget: 'rgba(255, 209, 102, 0.18)',
  aaThreat: 'rgba(255, 122, 99, 0.85)',
  ewThreat: 'rgba(196, 140, 255, 0.85)',
  select: '#ffd166',
  hover: 'rgba(255, 255, 255, 0.55)',
  pipEmpty: 'rgba(0, 0, 0, 0.45)',
  pipGood: '#8fd18a',
  pipWarn: '#e8a33c',
  pipEnemy: '#ffb3a6',
  revealed: '#e5533c',
  hold: '#ffd166',
  priority: '#ffd166',
  truck: '#a9c8ff',
  truckReturn: '#8c9488',
  truckInk: '#0b1830',
  crate: '#e3b25a',
  routeOut: 'rgba(91, 156, 255, 0.95)',
  routeBack: 'rgba(200, 205, 190, 0.75)',
  /** Revealed mine: dark disc with an orange warning rim. */
  mine: '#2b2a22',
  mineRim: '#e8a33c',
  /** "Sapper risk" overlay over recently used truck hexes. */
  sapperRisk: 'rgba(232, 163, 60, 0.85)',
  /** Ground shadow under airborne enemies (scout drones). */
  airShadow: 'rgba(0, 0, 0, 0.42)',
  textShadow: 'rgba(0, 0, 0, 0.75)',
} as const;

/** Effect text colours by tone. */
export const FX_COLORS = {
  good: '#ffd166',
  bad: '#ff7a63',
  neutral: '#ecebe0',
  info: '#a9c8ff',
  supply: '#8fd18a',
} as const;

/** Tone of an effect text. */
export type FxTone = keyof typeof FX_COLORS;

/** Converts a camelCase token name to a CSS custom property name. */
export function cssVarName(token: string): string {
  return `--${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** CSS custom properties for every {@link UI} token, e.g. `--panel-raised`. */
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
