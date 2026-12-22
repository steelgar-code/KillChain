/**
 * One hex of each terrain for the glossary, painted by the map's own terrain
 * painter, so it looks as it does on the map. Painted once per terrain.
 *
 * @module
 */
import type { TerrainId } from '../../core/index.ts';
import { drawLandscape } from '../render/landscape.ts';
import { SQRT3, type HexLayout } from '../render/layout.ts';
import { h } from './dom.ts';

/** Hex radius in CSS px, room above the hex for trees and roofs, and canvas scale. */
const RADIUS = 25;
const HEADROOM = 9;
const SCALE = 3;
const WIDTH = Math.ceil(SQRT3 * RADIUS) + 4;
const HEIGHT = 2 * RADIUS + HEADROOM + 3;

/** The middle hex of a 3 x 3 map is shown; its neighbours give a river its course. */
const COLS = 3;
const MIDDLE = 4;
const AROUND: Readonly<Partial<Record<TerrainId, TerrainId>>> = { ford: 'river', village: 'field' };
/** Seeds whose middle hex shows the terrain well (a field with crops, for one). */
const SEEDS: Readonly<Partial<Record<TerrainId, string>>> = { field: 'i' };

const pictures = new Map<TerrainId, string | null>();

function paint(id: TerrainId): string | null {
  // Tests run without a canvas.
  if (typeof CanvasRenderingContext2D === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = HEIGHT * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const size = RADIUS * SCALE;
  // Hex (1, 1) lies 1.5 hex widths right of and 1.5 radii below the origin.
  const layout: HexLayout = {
    cols: COLS,
    rows: 3,
    size,
    originX: canvas.width / 2 - 1.5 * SQRT3 * size,
    originY: (HEADROOM + RADIUS + 1) * SCALE - 1.5 * size,
    width: canvas.width,
    height: canvas.height,
    pad: 0,
  };
  const terrain = Array.from({ length: 9 }, (_, hex): TerrainId => {
    if (hex === MIDDLE) return id;
    const wet = id === 'river' || id === 'ford';
    if (wet) return Math.floor(hex / COLS) === 1 ? 'river' : 'field';
    return AROUND[id] ?? id;
  });
  drawLandscape(ctx, layout, { terrain, seed: SEEDS[id] ?? 'glossary' }, { hexes: [MIDDLE] });
  return canvas.toDataURL('image/png');
}

/** The picture of a terrain (an empty box where nothing can be painted). */
export function terrainPicture(id: TerrainId): HTMLElement {
  let url = pictures.get(id);
  if (url === undefined) {
    url = paint(id);
    pictures.set(id, url);
  }
  return h(
    'span',
    { class: 'terrainpic', attrs: { 'aria-hidden': 'true' } },
    url === null ? null : h('img', { attrs: { src: url, width: WIDTH, height: HEIGHT, alt: '' } }),
  );
}
