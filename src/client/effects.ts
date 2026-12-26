/**
 * The effects queue: turns the *visible* events of an action into short,
 * timed map effects (floating texts, FPV strikes, impacts, sighting pings) and
 * movement tweens of enemies, trucks, travelling units and UAVs.
 *
 * {@link scheduleEffects} is pure: it lays the events on a timeline relative
 * to `now`. Movement steps of one block (enemy movement, truck movement) play
 * together, one hex per `stepMs` (faster for long ways, so a block never takes
 * longer than `blockMs`); contact events (overruns, warehouse hits,
 * ambushes, deliveries) fire when the step that caused them ends, and other
 * events wait for the block to finish. That is the seam where a later
 * turn-replay milestone can slow down or sequence the enemy turn without
 * restructuring: the renderer only asks the queue what is active at a time.
 *
 * The view already shows the state after the action, so what an action
 * removes is kept for as long as its effect needs it: destroyed enemy units,
 * game units and trucks stay on the map until the hit lands
 * ({@link GhostEffect}, {@link LostEffect}), a UAV until it is shot down. Enemy
 * units that were just spotted appear when their turn comes
 * ({@link HiddenEffect}).
 *
 * The enemy turn plays as: UAVs fly and enemy units move; a short pause if a
 * hidden outpost was discovered; the fight; sightings; trucks and travelling
 * units. {@link EffectQueue.skip} ends it early.
 *
 * With reduced motion (or Animations off), tweens are dropped, nothing is held
 * back and texts do not drift.
 *
 * @module
 */
import type {
  EnemyView,
  EventOfType,
  GameEvent,
  HexIndex,
  LastSeenMarker,
  PlayerView,
  TruckView,
  UnitView,
} from '../core/index.ts';
import { txt } from './i18n/index.ts';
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

/** Something flying from one hex to another: an FPV drone, or a shot (outpost, AA). */
export interface TrailEffect {
  readonly kind: 'trail';
  readonly by: 'drone' | 'shot';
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

/** An entity sliding along a path of hexes (`key` is `e<id>`, `t<id>` or `u<id>`). */
export interface MoveEffect {
  readonly kind: 'move';
  readonly key: string;
  readonly path: readonly HexIndex[];
  readonly start: number;
  readonly duration: number;
}

/** A flash where something is hit. */
export interface BurstEffect {
  readonly kind: 'burst';
  readonly hex: HexIndex;
  readonly tone: FxTone;
  readonly start: number;
  readonly duration: number;
}

/** A recon wing's UAV flying between two hexes, or holding one (`from` = `to`). */
export interface FlightEffect {
  readonly kind: 'flight';
  readonly unitId: number;
  readonly from: HexIndex;
  readonly to: HexIndex;
  /** Taking off from its wing, flying to another area, or coming home. */
  readonly leg: 'launch' | 'fly' | 'land';
  readonly start: number;
  readonly duration: number;
}

/** A destroyed enemy unit, still drawn (on `enemy.hex`) until the hit lands. */
export interface GhostEffect {
  readonly kind: 'ghost';
  readonly enemy: EnemyView;
  readonly start: number;
  readonly duration: number;
}

/** A destroyed game unit or truck, still drawn until its moment comes. */
export interface LostEffect {
  readonly kind: 'lost';
  readonly unit: UnitView | null;
  readonly truck: TruckView | null;
  /** Where it is destroyed (its wreck shows from then on). */
  readonly hex: HexIndex;
  readonly start: number;
  readonly duration: number;
}

/** An enemy unit that is not shown yet, because it is spotted later in the turn. */
export interface HiddenEffect {
  readonly kind: 'hidden';
  readonly enemyId: number;
  readonly start: number;
  readonly duration: number;
}

/** An area a drone is on its way to search: still in the fog until it is there. */
export interface VeilEffect {
  readonly kind: 'veil';
  readonly hexes: readonly HexIndex[];
  /** Last-seen markers that the search is about to replace. */
  readonly markers: readonly LastSeenMarker[];
  readonly start: number;
  /** Includes {@link LIFT_MS}, the time the fog takes to lift. */
  readonly duration: number;
}

/** Any map effect. Times are in the clock of `performance.now()`. */
export type Effect =
  | TextEffect
  | TrailEffect
  | PingEffect
  | BurstEffect
  | MoveEffect
  | FlightEffect
  | GhostEffect
  | LostEffect
  | HiddenEffect
  | VeilEffect;

/** Timing of the effects. */
export interface EffectTiming {
  /** Milliseconds per hex of a movement tween. */
  readonly stepMs: number;
  /** The longest a block of movement may take: long ways are covered faster. */
  readonly blockMs: number;
  /** How long an FPV drone flies to its target. */
  readonly strikeMs: number;
  /** How long a UAV flies to its next area. */
  readonly flightMs: number;
  /** A pause after a hidden outpost was discovered, before the fight. */
  readonly discoverMs: number;
  /** What a search found is shown this long before the drone strikes it. */
  readonly foundMs: number;
  /** Lifetime of a floating text. */
  readonly textMs: number;
  /** Respect `prefers-reduced-motion`: no tweens, no drifting. */
  readonly reducedMotion: boolean;
}

/** Default timing. */
export const DEFAULT_TIMING: EffectTiming = {
  stepMs: 140,
  blockMs: 600,
  strikeMs: 420,
  flightMs: 650,
  discoverMs: 500,
  foundMs: 1000,
  textMs: 1300,
  reducedMotion: false,
};

/** The player's Animations setting. */
export type AnimationSpeed = 'normal' | 'fast' | 'off';

/** Every value of {@link AnimationSpeed}, in menu order. */
export const ANIMATION_SPEEDS: readonly AnimationSpeed[] = ['normal', 'fast', 'off'];

/** The timing for a setting; `reduced` is the device's own reduced motion. */
export function timingFor(speed: AnimationSpeed, reduced: boolean): EffectTiming {
  const t = DEFAULT_TIMING;
  if (reduced || speed === 'off') return { ...t, reducedMotion: true };
  if (speed === 'normal') return t;
  return {
    ...t,
    stepMs: t.stepMs / 2,
    blockMs: t.blockMs / 2,
    strikeMs: t.strikeMs / 2,
    flightMs: t.flightMs / 2,
    discoverMs: t.discoverMs / 2,
    foundMs: t.foundMs / 2,
  };
}

/** How long a shot (outpost, AA) takes, and a flash. */
const SHOT_MS = 150;
const BURST_MS = 360;
/** How long the fog takes to lift over a searched area. */
const LIFT_MS = 250;
/** How long a floating text is shown before a popup may cover it. */
const READ_MS = 450;

/** Map key of an enemy's movement tween. */
export const enemyKey = (id: number): string => `e${id}`;
/** Map key of a truck's movement tween. */
export const truckKey = (id: number): string => `t${id}`;
/** Map key of a travelling game unit's movement tween. */
export const unitKey = (id: number): string => `u${id}`;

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
  // No effect of their own, but they come between two steps.
  'truckDispatched',
  'unitArrived',
  'unitBlocked',
  'unitReturned',
]);

/** Events of the fight between outposts and enemy units, which plays as one step. */
const FIGHT_EVENTS: ReadonlySet<GameEvent['type']> = new Set<GameEvent['type']>([
  'outpostFired',
  'outpostMissed',
  'outpostDamaged',
  'outpostDestroyed',
  'outpostRevealed',
  'holdFireToggled',
  'enemyKilled',
]);
/** An enemy unit hits back this long after the outpost's shot landed. */
const HIT_BACK_MS = 120;

/** Who moves together: enemy units, or the player's trucks and travelling units. */
type Side = 'enemy' | 'own';

/** A run of consecutive movement steps of one side. */
interface MoveBlock {
  side: Side;
  start: number;
  end: number;
  stepMs: number;
  /** End time of the latest step, when contact events of that step fire. */
  lastStepEnd: number;
}

/** Highest stacking slot of floating texts on one hex (0 is the lowest). */
export const MAX_TEXT_SLOT = 3;

/** A just found enemy unit to draw, also when the same drone then destroys it. */
function foundEnemy(ev: EventOfType<'enemySpotted'>, after: PlayerView): EnemyView {
  const left = after.enemies.find((e) => e.id === ev.enemyId);
  if (left) return left;
  return {
    id: ev.enemyId,
    kind: ev.enemyKind,
    hex: ev.hex,
    hp: 1,
    maxHp: after.rules.enemies[ev.enemyKind].maxHp,
    strikeChance: 0,
    jammed: false,
    cover: null,
    strikers: [],
    strikerChances: [],
  };
}

/** Who an event moves, or `null` if it is not a movement step. */
function moveKey(ev: GameEvent): { key: string; side: Side } | null {
  if (ev.type === 'enemyMoved') return { key: enemyKey(ev.enemyId), side: 'enemy' };
  if (ev.type === 'truckMoved') return { key: truckKey(ev.truckId), side: 'own' };
  if (ev.type === 'unitMoved') return { key: unitKey(ev.unitId), side: 'own' };
  return null;
}

/** Milliseconds per hex for each side, so that its longest way fits in `blockMs`. */
function stepTimes(events: readonly GameEvent[], timing: EffectTiming): Record<Side, number> {
  const steps = new Map<string, number>();
  const longest: Record<Side, number> = { enemy: 1, own: 1 };
  for (const ev of events) {
    const m = moveKey(ev);
    if (!m) continue;
    const n = (steps.get(m.key) ?? 0) + 1;
    steps.set(m.key, n);
    longest[m.side] = Math.max(longest[m.side], n);
  }
  const ms = (n: number): number => Math.min(timing.stepMs, timing.blockMs / n);
  return { enemy: ms(longest.enemy), own: ms(longest.own) };
}

/**
 * Lays one action's visible events on a timeline starting at `now`.
 *
 * @param events Visible events of one `apply`, in order.
 * @param after The view after the action (to find unit hexes for restocks).
 * @param before The view before it: where UAVs come from, and what a hit
 *   destroyed. Without it, UAVs do not glide and destroyed units are gone at once.
 */
export function scheduleEffects(
  events: readonly GameEvent[],
  after: PlayerView,
  now: number,
  timing: EffectTiming = DEFAULT_TIMING,
  before: PlayerView | null = null,
): Effect[] {
  const out: Effect[] = [];
  const motion = !timing.reducedMotion;
  const textSlots = new Map<HexIndex, number>();
  const repeats = new Map<string, { index: number; effect: TextEffect; count: number }>();
  let cursor = now;
  const stepTime = stepTimes(events, timing);
  // Current movement block: its side, start, paths and end.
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
          duration: (p.path.length - 1) * block.stepMs,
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
  const burst = (at: number, hex: HexIndex, tone: FxTone): void => {
    if (motion) out.push({ kind: 'burst', hex, tone, start: at, duration: BURST_MS });
  };
  /** A hit or miss of the player: something flies to the target, then the result. */
  const strike = (
    at: number,
    by: TrailEffect['by'],
    from: HexIndex,
    to: HexIndex,
    result: { label: string; tone: FxTone; hit: boolean; destroyedId?: number | null },
  ): void => {
    const enemy = motion ? before?.enemies.find((e) => e.id === result.destroyedId) : undefined;
    // An enemy unit that a search has just found (DESIGN.md 6.24): the drone is there.
    const justFound = searched.find((e) => e.id === result.destroyedId);
    if (enemy && enemy.hex !== to) {
      // It moved this turn before it was destroyed (its steps are not in the
      // visible events): slide it from where the player last saw it.
      const slide = 2 * timing.stepMs;
      at = Math.max(at, now + slide);
      cursor = Math.max(cursor, at);
      out.push({
        kind: 'move',
        key: enemyKey(enemy.id),
        path: [enemy.hex, to],
        start: at - slide,
        duration: slide,
      });
    }
    const ms = from === to ? 0 : by === 'drone' ? timing.strikeMs : SHOT_MS;
    if (ms > 0) out.push({ kind: 'trail', by, from, to, tone: 'good', start: at, duration: ms });
    const land = motion ? at + ms : at;
    if (justFound && motion) {
      out.push({
        kind: 'ghost',
        enemy: justFound.enemy,
        start: justFound.at,
        duration: land - justFound.at,
      });
    }
    if (enemy) {
      out.push({
        kind: 'ghost',
        enemy: { ...enemy, hex: to },
        start: now,
        duration: land - now,
      });
    }
    if (result.hit) burst(land, to, result.tone);
    text(land, to, result.label, result.tone);
  };

  // Enemy units found by a searching drone, and when they show (DESIGN.md 6.24).
  const searched: { id: number; at: number; enemy: EnemyView }[] = [];

  // Where each flying UAV is, and when it gets there.
  const uavs = new Map<number, { hex: HexIndex; at: number }>();
  if (motion && before) {
    for (const u of before.units) {
      if (u.kind === 'recon' && u.uav.status === 'flying') {
        uavs.set(u.id, { hex: u.uav.center, at: now });
      }
    }
  }
  const wingHex = (id: number): HexIndex | undefined => after.units.find((u) => u.id === id)?.hex;
  const fly = (at: number, unitId: number, to: HexIndex, leg: FlightEffect['leg']): void => {
    if (!motion || !before) return;
    const from = leg === 'launch' ? wingHex(unitId) : uavs.get(unitId)?.hex;
    if (from === undefined) return;
    const duration = timing.flightMs;
    out.push({ kind: 'flight', unitId, from, to, leg, start: at, duration });
    if (leg === 'land') uavs.delete(unitId);
    else uavs.set(unitId, { hex: to, at: at + duration });
  };
  const flyHome = (at: number, unitId: number): void => {
    const home = wingHex(unitId);
    if (home !== undefined) fly(at, unitId, home, 'land');
  };
  const ping = (at: number, hex: HexIndex, tone: FxTone): void => {
    out.push({ kind: 'ping', hex, tone, start: at, duration: 700 });
  };

  // Destroyed game units and trucks stay until their moment.
  const lose = (at: number, hex: HexIndex, id: number, what: 'unit' | 'truck'): void => {
    if (!motion || !before || at <= now) return;
    const unit = what === 'unit' ? before.units.find((u) => u.id === id) : undefined;
    const truck = what === 'truck' ? before.trucks.find((t) => t.id === id) : undefined;
    if (!unit && !truck) return;
    out.push({
      kind: 'lost',
      unit: unit ?? null,
      truck: truck ?? null,
      hex,
      start: now,
      duration: at - now,
    });
  };
  // The fight: when the last shot landed, and when it is over.
  let shotLands: number | null = null;
  let fightEnds = now;
  let discovered = false;
  const found = new Set(
    events.flatMap((e) => (e.type === 'outpostRevealed' && e.cause === 'bumped' ? [e.unitId] : [])),
  );

  for (const ev of events) {
    const move = moveKey(ev);
    if (!FIGHT_EVENTS.has(ev.type)) cursor = Math.max(cursor, fightEnds);
    if (move && 'from' in ev && 'to' in ev) {
      const { key, side } = move;
      if (block?.side !== side) {
        closeBlock();
        const stepMs = stepTime[side];
        block = { side, start: cursor, end: cursor, stepMs, lastStepEnd: cursor };
      }
      let p = paths.get(key);
      if (!p) {
        p = { path: [ev.from], start: block.start };
        paths.set(key, p);
      }
      p.path.push(ev.to);
      const stepEnd = motion ? p.start + (p.path.length - 1) * block.stepMs : block.start;
      block.end = Math.max(block.end, stepEnd);
      block.lastStepEnd = stepEnd;
      continue;
    }
    let at: number;
    if (block && CONTACT_EVENTS.has(ev.type)) {
      at = block.lastStepEnd;
    } else {
      closeBlock();
      if (discovered && ev.type === 'outpostFired') {
        // Time to see which outpost was found before the shooting starts.
        cursor += timing.discoverMs;
        discovered = false;
      }
      at = cursor;
    }
    switch (ev.type) {
      case 'strike':
        // Time to see what a search found before the drone strikes it.
        if (searched.length > 0 && motion) at += timing.foundMs;
        strike(at, 'drone', ev.from, ev.target, {
          label: txt.map.fx[ev.outcome === 'dud' ? 'miss' : ev.outcome],
          tone: ev.outcome === 'dud' ? 'neutral' : 'good',
          hit: ev.outcome !== 'dud',
          destroyedId: ev.outcome === 'kill' ? ev.enemyId : null,
        });
        break;
      case 'fpvScouted': {
        // The drone flies out and searches; what it finds shows once it is there.
        out.push({
          kind: 'trail',
          by: 'drone',
          from: ev.from,
          to: ev.hex,
          tone: 'good',
          start: at,
          duration: timing.strikeMs,
        });
        const there = motion ? at + timing.strikeMs : at;
        if (motion && before) {
          // Until then the area stays in the fog, with the markers in it.
          out.push({
            kind: 'veil',
            hexes: after.coverage.flatMap((c, h) =>
              c === 3 && before.coverage[h] === 0 ? [h] : [],
            ),
            markers: before.lastSeen.filter((m) => !after.lastSeen.some((n) => n.hex === m.hex)),
            start: now,
            duration: there - now + LIFT_MS,
          });
        }
        ping(there, ev.hex, 'info');
        if (ev.found === 0) text(there, ev.hex, txt.map.fx.nothing, 'neutral');
        cursor = Math.max(cursor, there);
        break;
      }
      case 'outpostFired':
        strike(at, 'shot', ev.hex, ev.target, {
          label: txt.map.fx[ev.outcome],
          tone: ev.outcome === 'miss' ? 'neutral' : 'good',
          hit: ev.outcome !== 'miss',
          destroyedId: ev.outcome === 'kill' ? ev.enemyId : null,
        });
        if (motion) {
          shotLands = Math.max(shotLands ?? now, cursor + SHOT_MS);
          fightEnds = Math.max(fightEnds, shotLands);
        }
        break;
      case 'outpostMissed':
      case 'outpostDamaged':
      case 'outpostDestroyed': {
        const back = shotLands === null ? at : Math.max(at, shotLands + HIT_BACK_MS);
        fightEnds = Math.max(fightEnds, back);
        if (ev.type === 'outpostMissed') {
          text(back, ev.hex, txt.map.fx.miss, 'neutral');
          break;
        }
        burst(back, ev.hex, 'bad');
        if (ev.type === 'outpostDamaged') {
          // The last hit reads LOST (outpostDestroyed follows).
          if (ev.hp > 0) text(back, ev.hex, `−${ev.damage}`, 'bad');
        } else {
          lose(back, ev.hex, ev.unitId, 'unit');
          text(back, ev.hex, txt.map.fx.lost, 'bad');
        }
        break;
      }
      case 'unitOverrun':
        lose(at, ev.hex, ev.unitId, 'unit');
        burst(at, ev.hex, 'bad');
        text(at, ev.hex, txt.map.fx.lost, 'bad');
        break;
      case 'truckOverrun':
        lose(at, ev.hex, ev.truckId, 'truck');
        burst(at, ev.hex, 'bad');
        text(at, ev.hex, txt.map.fx.lost, 'bad');
        break;
      case 'outpostBumped':
        // A hidden outpost that is bumped into reads FOUND instead.
        if (!found.has(ev.unitId)) text(at, ev.hex, txt.map.fx.contact, 'bad');
        break;
      case 'uavDown': {
        // It is shot down where it flew to, by a visible shot if the AA team is known.
        const there = Math.max(at, uavs.get(ev.unitId)?.at ?? at);
        const aa = before?.enemies.find((e) => e.id === ev.enemyId);
        const down = motion && aa ? there + SHOT_MS : there;
        if (uavs.has(ev.unitId) && down > there) {
          out.push({
            kind: 'flight',
            unitId: ev.unitId,
            from: ev.center,
            to: ev.center,
            leg: 'fly',
            start: there,
            duration: down - there,
          });
        }
        uavs.delete(ev.unitId);
        if (down > there && aa) {
          out.push({
            kind: 'trail',
            by: 'shot',
            from: aa.hex,
            to: ev.center,
            tone: 'bad',
            start: there,
            duration: SHOT_MS,
          });
        }
        burst(down, ev.center, 'bad');
        text(down, ev.center, txt.map.fx.uavDown, 'bad');
        break;
      }
      case 'uavTargetLost':
        ping(at, ev.hex, 'bad');
        text(at, ev.hex, txt.map.fx.targetLost, 'bad');
        break;
      case 'warehouseHit':
        burst(at, ev.hex, 'bad');
        text(at, ev.hex, txt.map.fx.warehouseHit, 'bad');
        break;
      case 'truckAmbushed':
      case 'unitAmbushed':
        if (ev.type === 'truckAmbushed') lose(at, ev.hex, ev.truckId, 'truck');
        else lose(at, ev.hex, ev.unitId, 'unit');
        burst(at, ev.hex, 'bad');
        text(at, ev.hex, txt.map.fx.ambush, 'bad');
        break;
      case 'mineStrike':
        strike(at, 'drone', ev.from, ev.hex, {
          label: ev.outcome === 'cleared' ? txt.map.fx.cleared : txt.map.fx.miss,
          tone: ev.outcome === 'cleared' ? 'good' : 'neutral',
          hit: ev.outcome === 'cleared',
        });
        break;
      case 'truckMined':
      case 'unitMined':
        if (ev.type === 'truckMined') lose(at, ev.hex, ev.truckId, 'truck');
        else lose(at, ev.hex, ev.unitId, 'unit');
        burst(at, ev.hex, 'bad');
        text(at, ev.hex, txt.map.fx.mined, 'bad');
        break;
      case 'minePlanted':
      case 'mineRevealed':
        ping(at, ev.hex, 'bad');
        break;
      case 'outpostRevealed':
        if (ev.cause === 'scouted') text(at, ev.hex, txt.map.fx.scouted, 'bad');
        if (ev.cause === 'bumped') {
          ping(at, ev.hex, 'bad');
          text(at, ev.hex, txt.map.fx.found, 'bad');
          discovered = motion;
        }
        break;
      case 'truckDelivered':
        text(at, ev.hex, txt.map.fx.delivered, 'supply');
        break;
      case 'enemySpotted':
        ping(at, ev.hex, 'bad');
        if (motion && before && at > now && !before.enemies.some((e) => e.id === ev.enemyId)) {
          out.push({ kind: 'hidden', enemyId: ev.enemyId, start: now, duration: at - now });
        }
        if (ev.cause === 'scout') {
          text(at, ev.hex, txt.map.fx.found, 'good');
          searched.push({ id: ev.enemyId, at, enemy: foundEnemy(ev, after) });
        }
        break;
      case 'uavLaunched':
      case 'uavRetasked':
        fly(at, ev.unitId, ev.center, ev.type === 'uavLaunched' ? 'launch' : 'fly');
        ping(motion && before ? at + timing.flightMs : at, ev.center, 'info');
        break;
      case 'uavRecalled':
      case 'uavLanded':
        flyHome(at, ev.unitId);
        break;
      case 'uavCrashed': {
        // It comes home, but does not land well.
        flyHome(at, ev.unitId);
        const down = motion && before ? at + timing.flightMs : at;
        burst(down, ev.hex, 'bad');
        text(down, ev.hex, txt.map.fx.uavLost, 'bad');
        break;
      }
      case 'unitPromoted': {
        const unit = after.units.find((u) => u.id === ev.unitId);
        if (unit) text(at, unit.hex, txt.names.rank[ev.rank].toUpperCase(), 'good');
        break;
      }
      case 'waveCleared':
        // Every UAV still in the air comes home.
        for (const [id, u] of [...uavs]) flyHome(Math.max(at, u.at), id);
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

  /** True while something still moves, is on its way, or is held back. */
  moving(now: number): boolean {
    return this.active(now).some(
      (e) => e.kind !== 'text' && e.kind !== 'ping' && e.kind !== 'burst',
    );
  }

  /**
   * Ends the playback: everything is where it belongs at once, and only the
   * results (texts) are still shown.
   */
  skip(now: number): void {
    this.#effects = this.active(now).flatMap((e) =>
      e.kind === 'text' ? [e.start > now ? { ...e, start: now } : e] : [],
    );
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
   * Milliseconds until everything has moved and landed and every result has
   * been readable for a moment (popups wait for it); 0 if nothing plays.
   */
  playing(now: number): number {
    let end = now;
    for (const e of this.active(now)) {
      const until = e.kind === 'text' ? e.start + READ_MS : e.start + e.duration;
      end = Math.max(end, until);
    }
    return end - now;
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

  /** The UAV flight of a recon wing that is pending or running, and its progress. */
  flight(unitId: number, now: number): { flight: FlightEffect; t: number } | null {
    for (const e of this.#effects) {
      if (e.kind === 'flight' && e.unitId === unitId && now < e.start + e.duration) {
        return { flight: e, t: Math.max(0, (now - e.start) / e.duration) };
      }
    }
    return null;
  }

  /** Destroyed game units and trucks that are still to be drawn. */
  lost(now: number): { units: UnitView[]; trucks: TruckView[]; hexes: ReadonlySet<HexIndex> } {
    const hexes = new Set<HexIndex>();
    const units: UnitView[] = [];
    const trucks: TruckView[] = [];
    for (const e of this.#effects) {
      if (e.kind !== 'lost' || now >= e.start + e.duration) continue;
      hexes.add(e.hex);
      if (e.unit) units.push(e.unit);
      if (e.truck) trucks.push(e.truck);
    }
    return { units, trucks, hexes };
  }

  /** Enemy units that are not shown yet. */
  hidden(now: number): ReadonlySet<number> {
    const out = new Set<number>();
    for (const e of this.#effects) {
      if (e.kind === 'hidden' && now < e.start + e.duration) out.add(e.enemyId);
    }
    return out;
  }

  /** Areas still in the fog, and how dense it is there (1, then falling to 0). */
  veils(now: number): { hexes: readonly HexIndex[]; density: number }[] {
    return this.#effects.flatMap((e) => {
      const left = e.kind === 'veil' ? e.start + e.duration - now : 0;
      return e.kind === 'veil' && left > 0
        ? [{ hexes: e.hexes, density: Math.min(1, left / LIFT_MS) }]
        : [];
    });
  }

  /** Last-seen markers in areas the searching drone has not reached yet. */
  oldMarkers(now: number): LastSeenMarker[] {
    return this.#effects.flatMap((e) =>
      e.kind === 'veil' && now < e.start + e.duration - LIFT_MS ? e.markers : [],
    );
  }

  /** Destroyed enemy units that are still to be drawn, because the hit has not landed. */
  ghosts(now: number): EnemyView[] {
    return this.#effects.flatMap((e) =>
      e.kind === 'ghost' && now >= e.start && now < e.start + e.duration ? [e.enemy] : [],
    );
  }
}
