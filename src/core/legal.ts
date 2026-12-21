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
import { getGrid, hexDistance, hexesWithin } from './hex.ts';
import { fleetSize } from './logistics.ts';
import { isBuildableHex } from './map-gen.ts';
import { rulesFor } from './rules.ts';
import type { GameState } from './state.ts';

/** Every legal action in `state`, in a deterministic order. */
export function legalActions(state: GameState): Action[] {
  if (state.phase === 'over') {
    return [];
  }
  const rules = rulesFor(state);
  const grid = getGrid(state.map.width, state.map.height);
  const planning = state.phase === 'planning';
  const out: Action[] = [];

  if (planning) {
    const occupied = new Set(state.units.map((u) => u.hex));
    for (const unit of UNIT_KINDS) {
      if (state.supply < rules.units[unit].cost) {
        continue;
      }
      for (let hex = 0; hex < grid.size; hex++) {
        if (!occupied.has(hex) && isBuildableHex(state.map, rules, hex)) {
          out.push({ type: 'place', unit, hex });
        }
      }
    }
    for (const u of state.units) {
      out.push({ type: 'remove', unitId: u.id });
    }
    out.push({ type: 'startWave' });
  } else {
    const fpv = rules.units.fpv;
    const visible = state.enemies.filter((e) => e.detected);
    for (const u of state.units) {
      if (u.kind !== 'fpv' || u.stock <= 0 || u.launches >= fpv.launchesPerTurn) {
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
    }
  }

  const recon = rules.units.recon;
  for (const u of state.units) {
    if (u.kind === 'recon') {
      // Standing UAV orders (DESIGN.md 6.3): every target but the current
      // centre and the pending order's own target.
      const uav = u.uav;
      const order = u.order;
      if (uav.status === 'ready') {
        for (const hex of hexesWithin(grid, u.hex, recon.uavRange)) {
          if (!(order?.kind === 'launch' && order.hex === hex)) {
            out.push({ type: 'launchUav', unitId: u.id, hex });
          }
        }
      } else if (uav.status === 'flying') {
        for (const hex of hexesWithin(grid, u.hex, recon.uavRange)) {
          if (hex !== uav.center && !(order?.kind === 'retask' && order.hex === hex)) {
            out.push({ type: 'retaskUav', unitId: u.id, hex });
          }
        }
        if (order?.kind !== 'recall') {
          out.push({ type: 'recallUav', unitId: u.id });
        }
      } else if (uav.status === 'lost' && !uav.ordered) {
        out.push({ type: 'orderUav', unitId: u.id });
      }
      if (order !== null) {
        out.push({ type: 'cancelUavOrder', unitId: u.id });
      }
      out.push({ type: 'togglePriority', unitId: u.id });
    } else if (u.kind === 'fpv') {
      out.push({ type: 'togglePriority', unitId: u.id });
    } else {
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
