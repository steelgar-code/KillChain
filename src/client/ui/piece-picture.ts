/**
 * A drawn piece on its round base for panels and cards, cut out of the same
 * picture sheet the map uses (`render/pieces.webp`).
 *
 * @module
 */
import { PIECE_FRAMES, PIECES_SHEET } from '../render/piece-frames.ts';
import type { PieceName } from '../render/pieces.ts';
import sheetUrl from '../render/pieces.webp';
import type { PlayerRules } from '../../core/index.ts';
import { enemyPiece } from '../render/symbols.ts';
import { enemyLetter } from '../text.ts';
import { h } from './dom.ts';
import { miniDiamond } from './icons.ts';

/** Height of a picture as a share of its width. */
const RATIO = 0.84;

/** The piece `name`, `size` px wide, on a blue (own) or red (enemy) base. */
export function piecePicture(name: PieceName, side: 'own' | 'enemy', size = 48): HTMLElement {
  const f = PIECE_FRAMES[name];
  const height = Math.round(size * RATIO);
  const k = Math.min((size * 0.92) / f.w, (height * 0.92) / f.h);
  const px = (n: number): string => `${(n * k).toFixed(1)}px`;
  const picture = [
    `width:${px(f.w)}`,
    `height:${px(f.h)}`,
    `background:url("${sheetUrl}") -${px(f.x)} -${px(f.y)} / ${px(PIECES_SHEET.w)} ${px(PIECES_SHEET.h)} no-repeat`,
  ].join(';');
  return h(
    'span',
    {
      class: `piecepic ${side}`,
      attrs: { 'aria-hidden': 'true', style: `width:${size}px;height:${height}px` },
    },
    h('i', { attrs: { style: picture } }),
  );
}

/** The picture of an enemy kind; its letter in a diamond for a kind without a piece. */
export function enemyPicture(kind: string, rules: PlayerRules, size = 48): Element {
  const piece = enemyPiece(kind);
  return piece !== null
    ? piecePicture(piece, 'enemy', size)
    : miniDiamond(enemyLetter(kind, rules), Math.round(size * 0.6));
}
