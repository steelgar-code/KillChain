/**
 * Structured events emitted by `apply`.
 *
 * Every action returns the events it caused, in the order they happened, with
 * hex positions so the client can animate them and write the field log. Text
 * formatting belongs to the client.
 *
 * `apply` returns the **full** event list, which includes hidden information
 * (for example the steps of undetected enemies). Clients must pass it through
 * {@link visibleEvents} before showing anything; the simulator and tests may
 * use the full list.
 *
 * @module
 */
import type { EnemyKind, SectorId, UnitKind } from '../data/index.ts';
import type { HexIndex } from './hex.ts';
import type { GameState, Outcome, UavOrder } from './state.ts';

/**
 * How an enemy came into view: the detection step, or an ambushed truck. (The
 * immediate UAV scan of earlier versions is gone, DESIGN.md 6.3.)
 */
export type SpotCause = 'sensor' | 'ambush';

/** Why an outpost became known to the enemy. */
export type RevealCause = 'fired' | 'bumped' | 'scouted';

/** How a mine came into view (DESIGN.md 5.28): only the detection step reveals mines. */
export type MineRevealCause = 'sensor';

/** Why a truck turned back early. */
export type TurnBackReason = 'recalled' | 'targetLost';

/** Every event the engine emits; discriminated by `type`. */
export type GameEvent =
  // ---- planning and player actions ----
  | { type: 'unitPlaced'; unitId: number; unitKind: UnitKind; hex: HexIndex; cost: number }
  | { type: 'unitRemoved'; unitId: number; unitKind: UnitKind; hex: HexIndex; refund: number }
  | { type: 'waveStarted'; wave: number }
  | {
      type: 'strike';
      unitId: number;
      from: HexIndex;
      enemyId: number;
      enemyKind: EnemyKind;
      target: HexIndex;
      /** The hit chance the player was shown (counts only detected EW trucks). */
      chance: number;
      /** Streak protection bonus included in `chance` (0 if none; DESIGN.md 5.23). */
      streakBonus: number;
      outcome: 'hit' | 'kill' | 'dud';
      /** A dud caused by an undetected EW truck: log "possible jamming nearby". */
      possibleJamming: boolean;
    }
  | {
      /** An FPV strike on a revealed mine (DESIGN.md 5.28). */
      type: 'mineStrike';
      unitId: number;
      from: HexIndex;
      hex: HexIndex;
      /** The hit chance the player was shown (as for a strike on an enemy there). */
      chance: number;
      /** Streak protection bonus included in `chance`. */
      streakBonus: number;
      outcome: 'cleared' | 'dud';
      /** A dud caused by an undetected EW truck. */
      possibleJamming: boolean;
    }
  | {
      /**
       * A standing UAV order was given (DESIGN.md 6.3); it is carried out at
       * the start of the enemy turn, or when the wave starts.
       */
      type: 'uavOrderPlaced';
      unitId: number;
      order: UavOrder;
      /** The pending order this one replaced, or `null`. */
      replaced: UavOrder | null;
    }
  | { type: 'uavOrderCancelled'; unitId: number; order: UavOrder }
  /**
   * UAV orders carried out (DESIGN.md 6.3): `uavLaunched`, `uavRetasked` and
   * `uavRecalled` are emitted when the standing order is executed, at the
   * start of `endTurn` (before AA fire) or at `startWave`.
   */
  | { type: 'uavLaunched'; unitId: number; center: HexIndex }
  | { type: 'uavRetasked'; unitId: number; center: HexIndex }
  | { type: 'uavRecalled'; unitId: number; rechargeTurns: number }
  | { type: 'uavOrdered'; unitId: number }
  | { type: 'holdFireToggled'; unitId: number; holdFire: boolean }
  | { type: 'priorityToggled'; unitId: number; priority: boolean }
  | { type: 'holdConvoyToggled'; holdConvoy: boolean }
  | {
      type: 'truckBought';
      /** Id of the new truck, or `null` when bought during a wave (it joins next turn). */
      truckId: number | null;
      cost: number;
    }
  | { type: 'truckRecalled'; truckId: number; hex: HexIndex }
  // ---- turn resolution ----
  | { type: 'turnStarted'; wave: number; turn: number }
  | {
      type: 'uavDown';
      unitId: number;
      center: HexIndex;
      /** The AA team; `null` in player-visible events if it is not detected. */
      enemyId: number | null;
    }
  | { type: 'uavLanded'; unitId: number; rechargeTurns: number }
  | { type: 'uavReady'; unitId: number }
  | { type: 'enemySpawned'; enemyId: number; enemyKind: EnemyKind; hex: HexIndex; sector: SectorId }
  | {
      type: 'enemyMoved';
      enemyId: number;
      enemyKind: EnemyKind;
      from: HexIndex;
      to: HexIndex;
      /** The enemy was detected (tracked by the player) when it took this step. */
      tracked: boolean;
    }
  | {
      type: 'enemySpotted';
      enemyId: number;
      enemyKind: EnemyKind;
      hex: HexIndex;
      cause: SpotCause;
    }
  | {
      type: 'enemyKilled';
      enemyId: number;
      enemyKind: EnemyKind;
      hex: HexIndex;
      by: 'fpv' | 'outpost';
    }
  | {
      type: 'outpostBumped';
      unitId: number;
      hex: HexIndex;
      enemyId: number | null;
      enemyKind: EnemyKind;
      enemyHex: HexIndex;
    }
  | {
      type: 'outpostRevealed';
      unitId: number;
      hex: HexIndex;
      /** Fired at an enemy, bumped into, or seen by a scout drone (DESIGN.md 5.27). */
      cause: RevealCause;
      /**
       * The bumping enemy or the scout; `null` when the outpost revealed itself
       * by firing, and in player-visible events when that enemy is hidden.
       */
      enemyId: number | null;
    }
  | {
      type: 'outpostFired';
      unitId: number;
      hex: HexIndex;
      enemyId: number | null;
      enemyKind: EnemyKind;
      target: HexIndex;
      chance: number;
      outcome: 'hit' | 'kill' | 'miss';
    }
  | {
      type: 'outpostDamaged';
      unitId: number;
      hex: HexIndex;
      damage: number;
      hp: number;
      enemyId: number | null;
      enemyKind: EnemyKind;
    }
  | { type: 'outpostDestroyed'; unitId: number; hex: HexIndex }
  | {
      /** A scout drone flew off the map (DESIGN.md 5.27). */
      type: 'enemyLeft';
      enemyId: number;
      enemyKind: EnemyKind;
      hex: HexIndex;
      /** The enemy was detected when it left; the event is hidden otherwise. */
      tracked: boolean;
    }
  | {
      type: 'unitOverrun';
      unitId: number;
      unitKind: UnitKind;
      hex: HexIndex;
      enemyId: number | null;
      enemyKind: EnemyKind;
    }
  | {
      type: 'warehouseHit';
      hex: HexIndex;
      enemyId: number | null;
      enemyKind: EnemyKind;
      hitsLeft: number;
    }
  | {
      type: 'income';
      /** Income this turn before the cap. */
      amount: number;
      /** Supply actually added. */
      gained: number;
      /** Lost to the cap. */
      wasted: number;
      supply: number;
    }
  // ---- logistics (DESIGN.md section 2) ----
  | { type: 'truckJoined'; truckId: number }
  | { type: 'truckDispatched'; truckId: number; unitId: number; crates: number; cost: number }
  | { type: 'truckMoved'; truckId: number; from: HexIndex; to: HexIndex }
  | {
      type: 'truckDelivered';
      truckId: number;
      unitId: number;
      hex: HexIndex;
      cargo: 'drones' | 'uav';
      crates: number;
      surplus: number;
    }
  | { type: 'truckTurnedBack'; truckId: number; hex: HexIndex; reason: TurnBackReason }
  | { type: 'truckReturned'; truckId: number; refund: number }
  | { type: 'truckBlocked'; truckId: number; hex: HexIndex }
  | {
      type: 'truckAmbushed';
      truckId: number;
      hex: HexIndex;
      enemyId: number;
      enemyKind: EnemyKind;
      cargoLost: number;
    }
  | {
      type: 'truckOverrun';
      truckId: number;
      hex: HexIndex;
      enemyId: number | null;
      enemyKind: EnemyKind;
      cargoLost: number;
    }
  // ---- mines (DESIGN.md 5.28) ----
  | {
      /**
       * A sapper planted a mine. Shown to the player only if that mine is
       * revealed at the end of the action, without the id of a hidden sapper.
       */
      type: 'minePlanted';
      hex: HexIndex;
      enemyId: number | null;
    }
  | { type: 'mineRevealed'; hex: HexIndex; cause: MineRevealCause }
  /** A truck drove onto a hidden mine: truck and cargo lost, mine used up. */
  | { type: 'truckMined'; truckId: number; hex: HexIndex; cargoLost: number }
  /** Wave cleared: the revealed mines (listed) and any hidden ones are removed. */
  | { type: 'minesSwept'; hexes: HexIndex[] }
  // ---- wave and game end ----
  | { type: 'waveCleared'; wave: number; bonus: number }
  | { type: 'lullRestock'; unitId: number; drones: number; cost: number }
  | { type: 'gameOver'; outcome: Outcome };

/** The `type` tag of {@link GameEvent}. */
export type GameEventType = GameEvent['type'];

/** Narrows {@link GameEvent} by type. */
export type EventOfType<T extends GameEventType> = Extract<GameEvent, { type: T }>;

/**
 * Filters the events of one `apply` call down to what the player may know
 * (DESIGN.md section 4, hidden-information boundary; 5.21).
 *
 * `after` must be the state that the same `apply` call returned. An enemy is
 * *hidden* if it is still on the map in that state but not detected. Then:
 * - `enemySpawned` is kept only for enemies detected in `after`, and
 *   `enemyMoved` only for steps of an enemy that was tracked when it moved
 *   and is still detected in `after` (other steps would reveal hidden
 *   positions; a newly spotted enemy appears through `enemySpotted`);
 * - `enemyLeft` is kept only if the scout was tracked when it left;
 * - `minePlanted` is kept only if that mine is revealed in `after` (hidden
 *   mines never show), with a hidden sapper's id replaced by `null`;
 * - contact events (overrun, warehouse hit, bump, outpost fire and damage,
 *   UAV downed, outpost revealed by a bump or a scout) are kept, because a
 *   friendly unit observed the contact (an outpost knows it was seen), but
 *   the id of a hidden enemy is replaced by `null` so it cannot be tracked;
 * - everything else is kept unchanged (strikes and kills only ever involve
 *   enemies the player saw).
 */
export function visibleEvents(events: readonly GameEvent[], after: GameState): GameEvent[] {
  const detected = new Set<number>();
  const hidden = new Set<number>();
  for (const e of after.enemies) {
    (e.detected ? detected : hidden).add(e.id);
  }
  const redact = (id: number | null): number | null => (id !== null && hidden.has(id) ? null : id);
  const out: GameEvent[] = [];
  for (const ev of events) {
    switch (ev.type) {
      case 'enemyMoved':
        if (ev.tracked && detected.has(ev.enemyId)) {
          out.push(ev);
        }
        break;
      case 'enemySpawned':
        if (detected.has(ev.enemyId)) {
          out.push(ev);
        }
        break;
      case 'enemyLeft':
        if (ev.tracked) {
          out.push(ev);
        }
        break;
      case 'minePlanted':
        if (after.mines.some((m) => m.hex === ev.hex && m.revealed)) {
          out.push({ ...ev, enemyId: redact(ev.enemyId) });
        }
        break;
      case 'uavDown':
      case 'outpostBumped':
      case 'outpostFired':
      case 'outpostDamaged':
      case 'unitOverrun':
      case 'warehouseHit':
      case 'truckOverrun':
      case 'outpostRevealed':
        out.push({ ...ev, enemyId: redact(ev.enemyId) });
        break;
      default:
        out.push(ev);
    }
  }
  return out;
}
