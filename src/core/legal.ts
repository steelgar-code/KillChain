/**
 * Enumeration of every currently legal action, for bots and for enabling UI
 * buttons.
 *
 * The enumeration is built directly from the state (not by trial `apply`) and
 * agrees with `checkAction`: every listed action passes it, and every action
 * that passes it is listed. The order is deterministic.
 *
 * @module
 */
import { UNIT_KINDS } from '../data/index.ts';
import type { Action } from './actions.ts';
import { freeDestinations, isReturning, orderPending } from './deploy.ts';
import { followCenter } from './follow.ts';
import { getGrid, hexDistance, hexesWithin } from './hex.ts';
import { fleetSize } from './logistics.ts';
import { canToggleHold, missionBase, missionPlans, missionRoute } from './mission.ts';
import { canFly, isAirborne, isReady } from './queries.ts';
import { canContinue, rulesFor } from './rules.ts';
import type { GameState } from './state.ts';
import { isLastFlightTurn } from './uav.ts';

/** Every legal action in `state`, in a deterministic order. */
export function legalActions(state: GameState): Action[] {
  if (state.phase === 'over') {
    return canContinue(state) ? [{ type: 'continueSurvival' }] : [];
  }
  const rules = rulesFor(state);
  const grid = getGrid(state.map.width, state.map.height);
  const planning = state.phase === 'planning';
  const out: Action[] = [];

  // Deployment orders (DESIGN.md 6.6, 6.31): destinations are free hexes,
  // which excludes every unit's current destination.
  const free = freeDestinations(state, rules, grid);
  for (const unit of UNIT_KINDS) {
    if (state.supply < rules.units[unit].cost) {
      continue;
    }
    for (const hex of free) {
      out.push({ type: 'place', unit, hex });
    }
  }
  for (const u of state.units) {
    if (u.deploy !== 'diggingIn') {
      for (const hex of free) {
        out.push({ type: 'moveUnit', unitId: u.id, hex });
      }
    }
    if (planning && u.deploy !== 'reserve' && !isReturning(state, u)) {
      out.push({ type: 'returnUnit', unitId: u.id });
    }
    if (orderPending(u)) {
      out.push({ type: 'cancelUnitOrder', unitId: u.id });
    }
  }

  if (planning) {
    out.push({ type: 'startWave' });
  } else {
    const fpv = rules.units.fpv;
    const visible = state.enemies.filter((e) => e.detected);
    for (const u of state.units) {
      if (u.kind !== 'fpv' || !isReady(u) || u.stock <= 0 || u.launches >= fpv.launchesPerTurn) {
        continue;
      }
      for (const e of visible) {
        if (hexDistance(grid, u.hex, e.hex) <= fpv.range) {
          out.push({ type: 'strike', unitId: u.id, enemyId: e.id });
        }
      }
      for (const m of state.mines) {
        if (m.revealed && hexDistance(grid, u.hex, m.hex) <= fpv.range) {
          out.push({ type: 'strikeMine', unitId: u.id, hex: m.hex });
        }
      }
      for (const hex of hexesWithin(grid, u.hex, fpv.range)) {
        out.push({ type: 'scout', unitId: u.id, hex });
      }
    }
  }

  // Surprise attacks of hidden outposts (DESIGN.md 6.10).
  if (state.phase === 'wave') {
    for (const u of state.units) {
      if (u.kind !== 'outpost' || u.revealed || !isReady(u)) continue;
      for (const e of state.enemies) {
        if (e.detected && !isAirborne(rules, e.kind) && hexDistance(grid, u.hex, e.hex) === 1) {
          out.push({ type: 'attack', unitId: u.id, enemyId: e.id });
        }
      }
    }
  }

  const recon = rules.units.recon;
  const plans = missionPlans(state, rules, grid);
  for (const u of state.units) {
    if (u.kind === 'recon') {
      // Standing UAV orders (DESIGN.md 6.3): every target but the current
      // centre and the pending order's own target.
      const uav = u.uav;
      const order = u.order;
      // Not ready, or packing up at wave start: no UAV orders (DESIGN.md 6.6).
      const flies = canFly(u);
      if (flies && uav.status === 'ready') {
        for (const hex of hexesWithin(grid, u.hex, recon.uavRange)) {
          if (!(order?.kind === 'launch' && order.hex === hex)) {
            out.push({ type: 'launchUav', unitId: u.id, hex });
          }
        }
      } else if (flies && uav.status === 'flying' && !isLastFlightTurn(uav)) {
        for (const hex of hexesWithin(grid, u.hex, recon.uavRange)) {
          if (hex !== uav.center && !(order?.kind === 'retask' && order.hex === hex)) {
            out.push({ type: 'retaskUav', unitId: u.id, hex });
          }
        }
        if (order?.kind !== 'recall') {
          out.push({ type: 'recallUav', unitId: u.id });
        }
      }
      const plan = plans.get(u.id);
      const canFollow =
        uav.status === 'ready' || (uav.status === 'flying' && !isLastFlightTurn(uav));
      if (flies && !planning && canFollow) {
        const following =
          order?.kind === 'follow' ? order.enemyId : plan?.kind === 'follow' ? plan.enemyId : null;
        for (const e of state.enemies) {
          if (!e.detected || e.id === following) continue;
          if (followCenter(rules, grid, u, e.hex) === null) continue;
          out.push({ type: 'followEnemy', unitId: u.id, enemyId: e.id });
        }
      }
      if (uav.status === 'lost' && !uav.ordered) {
        out.push({ type: 'orderUav', unitId: u.id });
      }
      if (order !== null) {
        out.push({ type: 'cancelUavOrder', unitId: u.id });
      }
      out.push({ type: 'togglePriority', unitId: u.id });
      // UAV missions (DESIGN.md 6.15).
      const base = missionBase(state, u);
      if (base !== null && u.mission.length < recon.missionPoints) {
        for (const hex of hexesWithin(grid, base, recon.uavRange)) {
          if (!u.mission.includes(hex)) {
            out.push({ type: 'addMissionPoint', unitId: u.id, hex });
          }
        }
      }
      for (const hex of u.mission) {
        out.push({ type: 'removeMissionPoint', unitId: u.id, hex });
      }
      if (u.mission.length > 0) {
        out.push({ type: 'clearMission', unitId: u.id });
      }
      if (
        flies &&
        uav.status === 'ready' &&
        !u.autoLaunch &&
        order?.kind !== 'mission' &&
        missionRoute(rules, grid, u).length > 0
      ) {
        out.push({ type: 'launchMission', unitId: u.id });
      }
      if (plan !== undefined && canToggleHold(plan)) {
        out.push({ type: 'toggleMissionHold', unitId: u.id });
      }
      out.push({ type: 'toggleAutoLaunch', unitId: u.id });
      out.push({ type: 'toggleWatchContacts', unitId: u.id });
    } else if (u.kind === 'fpv') {
      out.push({ type: 'togglePriority', unitId: u.id });
    } else if (!u.revealed) {
      out.push({ type: 'toggleHold', unitId: u.id });
    }
  }

  if (fleetSize(state) < rules.logistics.maxFleet && state.supply >= rules.logistics.truckCost) {
    out.push({ type: 'buyTruck' });
  }
  for (const t of state.trucks) {
    if (t.status === 'outbound') {
      out.push({ type: 'recallTruck', truckId: t.id });
    }
  }
  out.push({ type: 'toggleHoldConvoy' });
  if (!planning) {
    out.push({ type: 'endTurn' });
  }
  return out;
}
