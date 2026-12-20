/**
 * Draws the active map effects of the {@link EffectQueue}: floating texts,
 * strike / fire tracers and sighting pings. Movement tweens are not drawn
 * here; the renderer asks the queue for entity positions instead.
 *
 * @module
 */
import type { Effect } from '../effects.ts';
import { FX_COLORS, MAP } from '../theme.ts';
import type { Ctx2D } from './draw.ts';
import { hexCenter, type HexLayout } from './layout.ts';
import { MAP_FONT } from './symbols.ts';

/** Draws every started effect at time `now`. */
export function drawEffects(
  ctx: Ctx2D,
  layout: HexLayout,
  effects: readonly Effect[],
  now: number,
  reducedMotion: boolean,
): void {
  const s = layout.size;
  for (const e of effects) {
    if (e.kind === 'move' || now < e.start) continue;
    const p = Math.min(1, (now - e.start) / Math.max(1, e.duration));
    switch (e.kind) {
      case 'text': {
        const c = hexCenter(layout, e.hex);
        const rise = reducedMotion ? 0 : p * s;
        const y = c.y - s * 0.7 - e.slot * s * 0.82 - rise;
        ctx.globalAlpha = Math.max(0, p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3);
        ctx.font = `700 ${Math.max(13, Math.round(s * 0.72))}px ${MAP_FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = MAP.textShadow;
        ctx.strokeText(e.text, c.x, y);
        ctx.fillStyle = FX_COLORS[e.tone];
        ctx.fillText(e.text, c.x, y);
        ctx.globalAlpha = 1;
        break;
      }
      case 'trail': {
        const a = hexCenter(layout, e.from);
        const b = hexCenter(layout, e.to);
        const q = reducedMotion ? 1 : Math.min(1, p * 1.4);
        const x = a.x + (b.x - a.x) * q;
        const y = a.y + (b.y - a.y) * q;
        ctx.globalAlpha = reducedMotion ? 1 - p : p < 0.75 ? 1 : 1 - (p - 0.75) / 0.25;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(x, y);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = FX_COLORS[e.tone];
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineCap = 'butt';
        if (!reducedMotion && q < 1) {
          ctx.beginPath();
          ctx.arc(x, y, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        break;
      }
      case 'ping': {
        const c = hexCenter(layout, e.hex);
        const r = reducedMotion ? s * 0.9 : s * (0.45 + p * 0.85);
        ctx.globalAlpha = 1 - p;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = FX_COLORS[e.tone];
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
        break;
      }
    }
  }
}
