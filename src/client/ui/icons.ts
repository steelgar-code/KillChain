/**
 * Line icons of the interface chrome and the small unit glyphs used in the
 * sheets (docs/UI.md: one glyph per kind on a Cartography Blue tile).
 *
 * Icons are fixed SVG markup defined in this file (never player or engine
 * text), drawn in `currentColor` on a 24 x 24 grid, and always
 * `aria-hidden`: the button or text next to them carries the meaning.
 *
 * @module
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Line icon paths (stroke: currentColor). */
const PATHS = {
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  undo: '<path d="M9 14.5L4 9.5l5-5"/><path d="M4 9.5h10a5.5 5.5 0 0 1 0 11h-3"/>',
  chevDown: '<path d="M6 9.5l6 6 6-6"/>',
  chevUp: '<path d="M6 15l6-6 6 6"/>',
  chevRight: '<path d="M9.5 6l6 6-6 6"/>',
  chevLeft: '<path d="M14.5 6l-6 6 6 6"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.4"/>',
  crate:
    '<path d="M3.5 7.5L12 3.5l8.5 4v9L12 20.5l-8.5-4z"/><path d="M3.5 7.5L12 11.5l8.5-4M12 11.5v9"/>',
  house: '<path d="M4 11l8-6.5 8 6.5v9H4z"/><path d="M9.5 20v-5.5h5V20"/>',
  wave: '<path d="M5 21V4h12l-2.5 4L17 12H5"/>',
  truck:
    '<path d="M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3.5v2.5h-7z"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  recall: '<path d="M10 6L4 12l6 6"/><path d="M4 12h16"/>',
  pause: '<path d="M8.5 5v14M15.5 5v14"/>',
  target:
    '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5"/>',
  list: '<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12"/><path d="M4 6.5h.5M4 12h.5M4 17.5h.5"/>',
  move: '<path d="M12 3.5v17M3.5 12h17M12 3.5l-3 3M12 3.5l3 3M12 20.5l-3-3M12 20.5l3-3M3.5 12l3-3M3.5 12l3 3M20.5 12l-3-3M20.5 12l-3 3"/>',
  swap: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
  edit: '<path d="M4 20h4l10.5-10.5-4-4L4 16z"/><path d="M13 7l4 4"/>',
  cancel: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  install: '<path d="M12 3.5v11M7.5 10.5l4.5 4.5 4.5-4.5"/><path d="M4 16.5v4h16v-4"/>',
  loop: '<path d="M18.6 14.2A7 7 0 1 1 17 7"/><path d="M17.6 3v4.6H13"/>',
  hand: '<path d="M8.5 13V6a1.5 1.5 0 0 1 3 0v5V5a1.5 1.5 0 0 1 3 0v6V7a1.5 1.5 0 0 1 3 0v7.5c0 3.2-2.4 5.5-5.4 5.5-2.5 0-3.9-1.2-5-3.200l-2.4-4.200c-.7-1.3 1-2.4 1.9-1.300l1.9 2.4"/>',
  route:
    '<circle cx="5.5" cy="17.5" r="2.3"/><circle cx="18.5" cy="6.5" r="2.3"/><path d="M7.8 17.500H15a3.2 3.2 0 0 0 0-6.400H9a2.3 2.3 0 0 1 0-4.600h7"/>',
  plane:
    '<path d="M12 3l1.500 5.500L21 12.500V14.500l-7.500-1.500-.500 4.500 2.500 2V21L12 20l-3.500 1v-1.500l2.500-2-.500-4.500L3 14.500V12.500l7.500-4z"/>',
  battery:
    '<rect x="3" y="7.5" width="16" height="9" rx="2"/><path d="M21.500 10.500v3"/><path d="M6.500 10.500v3M10 10.500v3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:
    '<path d="M3 3l18 18"/><path d="M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.7M6.4 6.4C3.9 8 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1"/>',
  map: '<path d="M3.5 6.5l5.5-2.5 6 2.5 5.5-2.5v13.5l-5.5 2.5-6-2.5-5.5 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
  hourglass:
    '<path d="M6.5 3.5h11M6.5 20.5h11"/><path d="M8 3.5c0 4.5 8 4.5 8 8.5s-8 4-8 8.5M16 3.5c0 4.5-8 4.5-8 8.5s8 4 8 8.5"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 7.8-7.5 9.5-4.3-1.7-7.5-4.9-7.5-9.5V6z"/>',
  shieldOff:
    '<path d="M8 4.6L12 3l7.5 3v5.5c0 1.7-.4 3.2-1.2 4.5M15.9 18.7A15 15 0 0 1 12 21c-4.3-1.7-7.5-4.9-7.5-9.5V6"/><path d="M3.5 3.5l17 17"/>',
  walk: '<circle cx="13.5" cy="4.3" r="1.9"/><path d="M12.5 8.5L10.8 14l3.2 2.7 1 4.3M10.8 14l-1.6 3.7L5.5 20M12.5 8.5L8.8 10 7.5 13.3M12.5 8.5l2.3 3 3.4.7"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5M10.5 7.5v6M7.5 10.5h6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5M7.5 10.5h6"/>',
} as const;

const PLANE =
  'M0,-8.5L1.2,-4.2L8.5,-1L8.5,0.8L1.2,-0.4L1,4.8L3.8,6.8L3.8,8L0,7.2L-3.8,8L-3.8,6.8L-1,4.8L-1.2,-0.4L-8.5,0.8L-8.5,-1L-1.2,-4.2Z';

/** Filled icons (fill: currentColor). */
const FILLED = {
  play: '<path d="M7 4.5v15l12.5-7.5z"/>',
  uav: `<path transform="translate(12 12.3) scale(1.28)" d="${PLANE}"/>`,
  star: '<path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" stroke="#161D17" stroke-width="1.2" stroke-linejoin="round"/>',
  warn: '<path d="M12 3L22 20.5H2z" stroke="#161D17" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 9.5v5.5M12 17.6v.4" stroke="#161D17" stroke-width="2.2" stroke-linecap="round"/>',
} as const;

/** Name of an interface icon. */
export type IconName = keyof typeof PATHS | keyof typeof FILLED;

function svg(viewBox: string, size: number, cls: string, markup: string): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('focusable', 'false');
  el.setAttribute('class', cls);
  // Fixed markup from the tables in this module, never game or player text.
  el.innerHTML = markup;
  return el;
}

/** An interface icon, `size` px square, in the current text colour. */
export function icon(name: IconName, size = 20): SVGSVGElement {
  if (name in FILLED) {
    return svg('0 0 24 24', size, `ic ic-${name} fill`, FILLED[name as keyof typeof FILLED]);
  }
  return svg('0 0 24 24', size, `ic ic-${name}`, PATHS[name as keyof typeof PATHS]);
}

/** A star outline (a unit that is not a supply priority). */
export function starLine(size = 14): SVGSVGElement {
  return svg(
    '0 0 24 24',
    size,
    'ic ic-star-line',
    '<path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  );
}

/** The chevrons of a rank, `n` of 3 lit (DESIGN.md 6.32). */
export function rankIcon(n: number, size = 18): SVGSVGElement {
  const rows = [17, 12, 7].map(
    (y, i) => `<path d="M5 ${y}l7 -4.5l7 4.5"${i < n ? '' : ' opacity="0.25"'}/>`,
  );
  return svg('0 0 24 24', size, 'ic ic-rank', rows.join(''));
}

/** Unit glyphs centred on (0, 0), about 18 px across, white on the tile. */
const GLYPHS: Readonly<Record<string, string>> = {
  fpv: '<g stroke="#fff" fill="none" stroke-linecap="round"><path d="M-5.5,-5.5L5.5,5.5M5.5,-5.5L-5.5,5.5" stroke-width="2"/><circle cx="-5.6" cy="-5.6" r="3" stroke-width="1.6"/><circle cx="5.6" cy="-5.6" r="3" stroke-width="1.6"/><circle cx="5.6" cy="5.6" r="3" stroke-width="1.6"/><circle cx="-5.6" cy="5.6" r="3" stroke-width="1.6"/></g><rect x="-2" y="-2" width="4" height="4" fill="#fff"/>',
  recon: `<path d="${PLANE}" fill="#fff"/>`,
  outpost:
    '<g stroke="#fff" fill="none" stroke-width="2" stroke-linecap="round"><path d="M-7.5,4A7.5,7.5 0 0 1 7.5,4"/><path d="M-9,4.2H9"/><path d="M-3,0H3" stroke-width="1.8"/></g>',
  warehouse:
    '<g stroke="#fff" fill="none" stroke-width="2" stroke-linejoin="round"><path d="M-8,-0.5L0,-7.5L8,-0.5V7.5H-8Z"/><path d="M-2.5,7.5V2.5H2.5V7.5"/></g>',
  truck:
    '<g stroke="#fff" fill="none" stroke-width="1.7" stroke-linejoin="round"><path d="M-8,-4H2V3.5H-8ZM2,-1.5H5.5L8,1.5V3.5H2Z"/><circle cx="-4.5" cy="5" r="1.6" fill="#fff"/><circle cx="4.6" cy="5" r="1.6" fill="#fff"/></g>',
};

/**
 * A small unit tile for the sheets: the kind's glyph on a rounded square
 * (`kind`: a unit kind, `warehouse` or `truck`). `muted` draws the grey
 * "not ready" tile; `ghost` the dashed planned-order tile.
 */
export function miniTile(
  kind: string,
  size = 26,
  style: 'normal' | 'muted' | 'ghost' | 'hidden' = 'normal',
): SVGSVGElement {
  const glyph = GLYPHS[kind] ?? '';
  const fill = style === 'muted' ? '#6B777F' : style === 'hidden' ? '#34443F' : '#4F86B8';
  const rect =
    style === 'ghost'
      ? `<rect x="-14" y="-14" width="28" height="28" rx="7" fill="${fill}" fill-opacity="0.4" stroke="#F4F1E8" stroke-width="1.6" stroke-dasharray="4 3"/>`
      : style === 'hidden'
        ? `<rect x="-14" y="-14" width="28" height="28" rx="7" fill="${fill}" stroke="#9CC0E2" stroke-width="1.6" stroke-dasharray="4 3"/>`
        : `<rect x="-14" y="-14" width="28" height="28" rx="7" fill="${fill}" stroke="#0F1712" stroke-width="1.5"/><rect x="-12" y="-12" width="24" height="11" rx="5" fill="rgba(255,255,255,0.14)"/>`;
  return svg(
    '-15 -15 30 30',
    size,
    `mini mini-${kind}`,
    `${rect}<g transform="scale(0.9)"${style === 'normal' ? '' : ' opacity="0.7"'}>${glyph}</g>`,
  );
}

/**
 * A small enemy diamond with its letter, for the sheets. `target` draws the
 * crimson chosen-target diamond.
 */
export function miniDiamond(letter: string, size = 22, target = false): SVGSVGElement {
  const el = svg(
    '-17 -17 34 34',
    size,
    `mini mini-enemy${target ? ' target' : ''}`,
    `<path d="M0,-16L16,0L0,16L-16,0Z" fill="${target ? '#C84640' : '#9A5043'}" stroke="#2A0F0B" stroke-width="1.6" stroke-linejoin="round"/><path d="M0,-12.6L12.6,0L0,12.6L-12.6,0Z" fill="none" stroke="rgba(255,255,255,${target ? 0.75 : 0.32})" stroke-width="1"/>`,
  );
  const text = document.createElementNS(SVG_NS, 'text');
  text.setAttribute('y', '5.4');
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('class', 'mini-letter');
  text.textContent = letter;
  el.appendChild(text);
  return el;
}

/** A revealed-mine marker for the sheets. */
export function miniMine(size = 22): SVGSVGElement {
  return svg(
    '-12 -12 24 24',
    size,
    'mini mini-mine',
    '<circle r="10" fill="rgba(20,26,21,0.85)" stroke="#D98A7C" stroke-width="1.6"/><circle r="3.4" fill="#D98A7C"/><path d="M0,-7.5V-5M0,5V7.5M-7.5,0H-5M5,0H7.5M-5.3,-5.3L-3.6,-3.6M3.6,3.6L5.3,5.3M5.3,-5.3L3.6,-3.6M-3.6,3.6L-5.3,5.3" stroke="#D98A7C" stroke-width="1.5" stroke-linecap="round"/>',
  );
}

/** Path of the UAV silhouette (shared with the map renderer). */
export const UAV_PATH = PLANE;
