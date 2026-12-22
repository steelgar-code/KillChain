/**
 * The effects queue: turns the *visible* events of an action into short,
 * timed map effects (floating texts, FPV strike trails, sighting pings) and
 * movement tweens of enemies and trucks between hexes.
 *
 * {@link scheduleEffects} is pure: it lays the events on a timeline relative
 * to `now`. Movement steps of one block (enemy movement, truck movement) play
 * together, one hex per `stepMs`; contact events (overruns, warehouse hits,
 * ambushes, deliveries) fire when the step that caused them ends, and other
 * events wait for the block to finish. That is the seam where a later
 * turn-replay milestone can slow down or sequence the enemy turn without
 * restructuring: the renderer only asks the queue what is active at a time.
 *
 * With reduced motion, tweens are dropped and texts do not drift.
 *
 * @module
 */
import type { GameEvent, HexIndex, PlayerView } from '../core/index.ts';
import type { FxTone } from './theme.ts';

/** A floating text over a hex (HIT, KILL, MISS, LOST, ...). */
export interface TextEffect {
  readonly kind: 'text';
  readonly hex: HexIndex;
  readonly text: string;
  readonly tone: FxTone;
  readonly start: number;
  readonly duration: number;
  /** Stack position when several texts share a hex (0 = lowest). */
  readonly slot: number;
}

/** A tracer from one hex to another (FPV strike, outpost fire). */
export interface TrailEffect {
  readonly kind: 'trail';
  readonly from: HexIndex;
  readonly to: HexIndex;
  readonly tone: FxTone;
  readonly start: number;
  readonly duration: number;
}

/** An expanding ring on a hex (sighting, UAV tasking). */
export interface PingEffect {
  readonly kind: 'ping';
  readonly hex: HexIndex;
  readonly tone: FxTone;
  readonly start: number;
  readonly duration: number;
}

/** An entity sliding along a path of hexes (`key` is `e<id>` or `t<id>`). */
export interface MoveEffect {
  readonly kind: 'move';
  readonly key: string;
  readonly path: readonly HexIndex[];
  readonly start: number;
  readonly duration: number;
}

/** Any map effect. Times are in the clock of `performance.now()`. */
export type Effect = TextEffect | TrailEffect | PingEffect | MoveEffect;

/** Timing of the effects. */
export interface EffectTiming {
  /** Milliseconds per hex of a movement tween. */
  readonly stepMs: number;
  /** Lifetime of a floating text. */
  readonly textMs: number;
  /** Respect `prefers-reduced-motion`: no tweens, no drifting. */
  readonly reducedMotion: boolean;
}

/** Default timing. */
export const DEFAULT_TIMING: EffectTiming = { stepMs: 140, textMs: 1300, reducedMotion: false };

/** Map key of an enemy's movement tween. */
export const enemyKey = (id: number): string => `e${id}`;
/** Map key of a truck's movement tween. */
export const truckKey = (id: number): string => `t${id}`;

/** Events that happen at the step that caused them (during a movement block). */
const CONTACT_EVENTS: ReadonlySet<GameEvent['type']> = new Set<GameEvent['type']>([
  'warehouseHit',
  'unitOverrun',
  'outpostBumped',
  'outpostRevealed',
  'holdFireToggled',
  'truckOverrun',
  'truckAmbushed',
  'truckMined',
  'unitAmbushed',
  'unitMined',
  'minePlanted',
  'truckDelivered',
  'truckReturned',
  'truckTurnedBack',
  'truckBlocked',
  'enemySpotted',
]);

/** A run of consecutive movement steps of one kind (enemy or truck). */
interface MoveBlock {
  kind: 'enemy' | 'truck';
  start: number;
  end: number;
  /** End time of the latest step, when contact events of that step fire. */
  lastStepEnd: number;
}

/** Highest stacking slot of floating texts on one hex (0 is the lowest). */
export const MAX_TEXT_SLOT = 3;

/** Movement key of an event, or `null` if it is not a movement step. */
function moveKey(ev: GameEvent): string | null {
  if (ev.type === 'enemyMoved') return enemyKey(ev.enemyId);
  if (ev.type === 'truckMoved') return truckKey(ev.truckId);
  return null;
}

/**
 * Lays one action's visible events on a timeline starting at `now`.
 *
 * @param events Visible events of one `apply`, in order.
 * @param after The view after the action (to find unit hexes for restocks).
 */
export function scheduleEffects(
  events: readonly GameEvent[],
  after: PlayerView,
  now: number,
  timing: EffectTiming = DEFAULT_TIMING,
): Effect[] {
  const out: Effect[] = [];
  const motion = !timing.reducedMotion;
  const textSlots = new Map<HexIndex, number>();
  const repeats = new Map<string, { index: number; effect: TextEffect; count: number }>();
  let cursor = now;
  // Current movement block: its kind ('enemy' / 'truck'), start, paths and end.
  let block = null as MoveBlock | null;
  let paths = new Map<string, { path: HexIndex[]; start: number }>();

  const closeBlock = (): void => {
    if (!block) return;
    if (motion) {
      for (const [key, p] of paths) {
        out.push({
          kind: 'move',
          key,
          path: p.path,
          start: p.start,
          duration: (p.path.length - 1) * timing.stepMs,
        });
      }
    }
    cursor = Math.max(cursor, block.end);
    block = null;
    paths = new Map();
  };

  const text = (at: number, hex: HexIndex, label: string, tone: FxTone): void => {
    // Repeats of a label on one hex become "LABEL ×n" (three warehouse hits
    // in one turn read better as one line than as three stacked ones).
    const repeatKey = `${String(hex)}|${label}`;
    const repeat = repeats.get(repeatKey);
    if (repeat) {
      repeat.count++;
      out[repeat.index] = { ...repeat.effect, text: `${label} ×${String(repeat.count)}` };
      return;
    }
    const slot = textSlots.get(hex) ?? 0;
    textSlots.set(hex, slot + 1);
    const effect: TextEffect = {
      kind: 'text',
      hex,
      text: label,
      tone,
      start: at,
      duration: timing.textMs,
      slot: Math.min(MAX_TEXT_SLOT, slot),
    };
    repeats.set(repeatKey, { index: out.length, effect, count: 1 });
    out.push(effect);
  };
  const trail = (at: number, from: HexIndex, to: HexIndex, tone: FxTone, ms: number): void => {
    out.push({ kind: 'trail', from, to, tone, start: at, duration: ms });
  };
  const ping = (at: number, hex: HexIndex, tone: FxTone): void => {
    out.push({ kind: 'ping', hex, tone, start: at, duration: 700 });
  };

  for (const ev of events) {
    const key = moveKey(ev);
    if (key !== null && (ev.type === 'enemyMoved' || ev.type === 'truckMoved')) {
      const kind = ev.type === 'enemyMoved' ? 'enemy' : 'truck';
      if (block?.kind !== kind) {
        closeBlock();
        block = { kind, start: cursor, end: cursor, lastStepEnd: cursor };
      }
      let p = paths.get(key);
      if (!p) {
        p = { path: [ev.from], start: block.start };
        paths.set(key, p);
      }
      p.path.push(ev.to);
      const stepEnd = motion ? p.start + (p.path.length - 1) * timing.stepMs : block.start;
      block.end = Math.max(block.end, stepEnd);
      block.lastStepEnd = stepEnd;
      continue;
    }
    let at: number;
    if (block && CONTACT_EVENTS.has(ev.type)) {
      at = block.lastStepEnd;
    } else {
      closeBlock();
      at = cursor;
    }
    switch (ev.type) {
      case 'strike':
        trail(at, ev.from, ev.target, 'good', 300);
        text(
          at + 250,
          ev.target,
          ev.outcome === 'kill' ? 'KILL' : ev.outcome === 'hit' ? 'HIT' : 'MISS',
          ev.outcome === 'dud' ? 'neutral' : 'good',
        );
        break;
      case 'outpostFired':
        trail(at, ev.hex, ev.target, 'neutral', 180);
        text(
          at + 150,
          ev.target,
          ev.outcome === 'kill' ? 'KILL' : ev.outcome === 'hit' ? 'HIT' : 'MISS',
          ev.outcome === 'miss' ? 'neutral' : 'good',
        );
        break;
      case 'outpostMissed':
        text(at, ev.hex, 'MISS', 'neutral');
        break;
      case 'outpostDamaged':
        text(at, ev.hex, `−${ev.damage}`, 'bad');
        break;
      case 'outpostDestroyed':
      case 'unitOverrun':
      case 'truckOverrun':
        text(at, ev.hex, 'LOST', 'bad');
        break;
      case 'outpostBumped':
        text(at, ev.hex, 'CONTACT', 'bad');
        break;
      case 'uavDown':
        text(at, ev.center, 'UAV DOWN', 'bad');
        break;
      case 'warehouseHit':
        text(at, ev.hex, 'WAREHOUSE HIT', 'bad');
        break;
      case 'truckAmbushed':
      case 'unitAmbushed':
        text(at, ev.hex, 'AMBUSH', 'bad');
        break;
      case 'mineStrike':
        trail(at, ev.from, ev.hex, 'good', 300);
        text(
          at + 250,
          ev.hex,
          ev.outcome === 'cleared' ? 'CLEARED' : 'MISS',
          ev.outcome === 'cleared' ? 'good' : 'neutral',
        );
        break;
      case 'truckMined':
      case 'unitMined':
        text(at, ev.hex, 'MINED', 'bad');
        break;
      case 'minePlanted':
      case 'mineRevealed':
        ping(at, ev.hex, 'bad');
        break;
      case 'outpostRevealed':
        if (ev.cause === 'scouted') text(at, ev.hex, 'SCOUTED', 'bad');
        break;
      case 'truckDelivered':
        text(at, ev.hex, 'DELIVERED', 'supply');
        break;
      case 'enemySpotted':
        ping(at, ev.hex, 'bad');
        break;
      case 'uavLaunched':
      case 'uavRetasked':
        ping(at, ev.center, 'info');
        break;
      case 'lullRestock': {
        const unit = after.units.find((u) => u.id === ev.unitId);
        if (unit) text(at, unit.hex, `+${ev.drones}`, 'supply');
        break;
      }
      default:
        break;
    }
  }
  closeBlock();
  return out;
}

/** Holds scheduled effects and answers what is active at a time. */
export class EffectQueue {
  #effects: Effect[] = [];

  /**
   * Adds effects (usually from {@link scheduleEffects}). Floating texts are
   * stacked above texts of earlier actions still showing on the same hex
   * (up to {@link MAX_TEXT_SLOT}), so quick turns do not print over each other.
   */
  push(effects: readonly Effect[]): void {
    const offsets = new Map<HexIndex, number>();
    for (const e of effects) {
      if (e.kind !== 'text' || offsets.has(e.hex)) continue;
      let top = -1;
      for (const o of this.#effects) {
        if (o.kind === 'text' && o.hex === e.hex && o.start + o.duration > e.start) {
          top = Math.max(top, o.slot);
        }
      }
      offsets.set(e.hex, top + 1);
    }
    for (const e of effects) {
      const offset = e.kind === 'text' ? (offsets.get(e.hex) ?? 0) : 0;
      this.#effects.push(
        e.kind === 'text' && offset > 0
          ? { ...e, slot: Math.min(MAX_TEXT_SLOT, e.slot + offset) }
          : e,
      );
    }
  }

  /** Removes every effect (new game, resize of the map). */
  clear(): void {
    this.#effects = [];
  }

  /** Drops finished effects and returns the remaining ones (including not yet started). */
  active(now: number): readonly Effect[] {
    this.#effects = this.#effects.filter((e) => now < e.start + e.duration);
    return this.#effects;
  }

  /** True while any effect is pending or running. */
  busy(now: number): boolean {
    return this.active(now).length > 0;
  }

  /**
   * Where a tweened entity is: its path and progress (0 before its tween
   * starts, then rising to 1), or `null` if it has no pending tween.
   */
  movement(key: string, now: number): { path: readonly HexIndex[]; t: number } | null {
    for (const e of this.#effects) {
      if (e.kind === 'move' && e.key === key && now < e.start + e.duration) {
        const t = e.duration <= 0 ? 1 : Math.max(0, (now - e.start) / e.duration);
        return { path: e.path, t };
      }
    }
    return null;
  }
}
