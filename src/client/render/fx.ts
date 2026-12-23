/**
 * Draws the active map effects of the {@link EffectQueue}: floating result
 * chips (docs/UI.md section 4: HIT, MISS, UAV DOWN at the hex where they happen),
 * FPV drones on their way, shots, impact flashes and sighting pings. Movement
 * tweens, UAV flights and destroyed units are not drawn here; the renderer asks
 * the queue for them instead.
 *
 * @module
 */
import { txt } from '../i18n/index.ts';
import type { Effect } from '../effects.ts';
import { FX_BORDERS, FX_COLORS, MAP } from '../theme.ts';
import { roundRectPath, type Ctx2D } from './draw.ts';
import { hexCenter, type HexLayout, type Point } from './layout.ts';
import { drawDrone, tokenScale } from './symbols.ts';

/**
 * An FPV drone on its way: it speeds up towards the target, on a slight arc,
 * with a fading streak behind it.
 */
function drawDroneRun(ctx: Ctx2D, a: Point, b: Point, p: number, s: number): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const bend = 0.12;
  const at = (q: number): Point => {
    const lift = 4 * q * (1 - q) * bend;
    return { x: a.x + dx * q + dy * lift, y: a.y + dy * q - dx * lift };
  };
  const q = p ** 1.6;
  const steps = 8;
  const tail = Math.max(0, q - 0.4);
  ctx.lineCap = 'round';
  ctx.strokeStyle = MAP.ink;
  for (let i = 0; i < steps; i++) {
    const from = at(tail + ((q - tail) * i) / steps);
    const to = at(tail + ((q - tail) * (i + 1)) / steps);
    ctx.globalAlpha = ((i + 1) / steps) * 0.85;
    ctx.lineWidth = 1 + (2.4 * (i + 1)) / steps;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  ctx.globalAlpha = 1;
  const here = at(q);
  drawDrone(ctx, here.x, here.y, Math.atan2(dy, dx), tokenScale(s));
}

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
    if (now < e.start) continue;
    const p = Math.min(1, (now - e.start) / Math.max(1, e.duration));
    switch (e.kind) {
      // Drawn by the renderer, which asks the queue for them.
      case 'move':
      case 'flight':
      case 'ghost':
      case 'lost':
      case 'hidden':
      case 'veil':
        break;
      case 'text': {
        // A result chip (HIT, MISS, UAV DOWN) floating up from its hex.
        const c = hexCenter(layout, e.hex);
        const rise = reducedMotion ? 0 : p * s * 0.8;
        const y = c.y - s * 0.95 - e.slot * 24 - rise;
        ctx.globalAlpha = Math.max(0, p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3);
        ctx.font = `700 14px ${txt.mapFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const w = ctx.measureText(e.text).width + 14;
        roundRectPath(ctx, c.x - w / 2, y - 11, w, 22, 11);
        ctx.fillStyle = MAP.halo;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = FX_BORDERS[e.tone];
        ctx.stroke();
        ctx.fillStyle = FX_COLORS[e.tone];
        ctx.fillText(e.text, c.x, y + 0.5);
        ctx.globalAlpha = 1;
        break;
      }
      case 'trail': {
        const a = hexCenter(layout, e.from);
        const b = hexCenter(layout, e.to);
        if (e.by === 'drone' && !reducedMotion) {
          drawDroneRun(ctx, a, b, p, s);
          break;
        }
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
      case 'burst': {
        // A quick flash, then a ring and sparks flying outwards.
        const c = hexCenter(layout, e.hex);
        const out = 1 - (1 - p) ** 3;
        ctx.globalAlpha = Math.max(0, 1 - p * 2.2);
        ctx.beginPath();
        ctx.arc(c.x, c.y, s * (0.35 + out * 0.45), 0, Math.PI * 2);
        ctx.fillStyle = '#fff3cf';
        ctx.fill();
        ctx.globalAlpha = 1 - p;
        ctx.beginPath();
        ctx.arc(c.x, c.y, s * (0.4 + out * 0.7), 0, Math.PI * 2);
        ctx.strokeStyle = FX_COLORS[e.tone];
        ctx.lineWidth = Math.max(1, s * 0.16 * (1 - p));
        ctx.stroke();
        ctx.beginPath();
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2 + e.hex;
          const [r0, r1] = [s * (0.3 + out * 0.65), s * (0.45 + out * 0.85)];
          ctx.moveTo(c.x + Math.cos(a) * r0, c.y + Math.sin(a) * r0);
          ctx.lineTo(c.x + Math.cos(a) * r1, c.y + Math.sin(a) * r1);
        }
        ctx.strokeStyle = '#ffd98a';
        ctx.lineWidth = Math.max(1, s * 0.07);
        ctx.stroke();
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
