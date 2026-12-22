/**
 * Wreck marks (DESIGN.md 6.9): a destroyed player unit or truck leaves a mark
 * on its hex until the wave ends. A mark is fresh (drawn burning) from the
 * loss until the player's next End turn, so what was just lost stands out.
 * Marks are for the player only; no rule reads them.
 *
 * @module
 */
import type { UnitKind } from '../data/index.ts';
import type { Ctx } from './context.ts';
import type { HexIndex } from './hex.ts';

/** Leaves a fresh mark on `hex`, replacing an older one there. */
export function leaveWreck(ctx: Ctx, kind: UnitKind | 'truck', hex: HexIndex): void {
  ctx.s.wrecks = ctx.s.wrecks.filter((w) => w.hex !== hex);
  ctx.s.wrecks.push({ hex, kind, fresh: true });
}

/** The player ends the turn: marks of earlier losses stop burning. */
export function coolWrecks(ctx: Ctx): void {
  for (const w of ctx.s.wrecks) w.fresh = false;
}
