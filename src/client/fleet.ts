/**
 * What the Trucks button tells about the fleet (docs/UI.md section 2): no
 * trucks left, or more units waiting for supply than trucks are free.
 *
 * @module
 */
import type { PlayerView } from '../core/index.ts';

export type FleetState =
  | { readonly kind: 'ok' }
  /** No truck, and none on order: nothing gets delivered. */
  | { readonly kind: 'none' }
  /** The only truck is on order and joins next turn. */
  | { readonly kind: 'ordered' }
  /** `waiting` units find no free truck, although the supply for one more trip is there. */
  | { readonly kind: 'short'; readonly waiting: number };

const OK: FleetState = { kind: 'ok' };

/**
 * The state of the fleet at the next dispatch. A shortage is one that another
 * truck would solve: units without a route, a convoy on hold and an empty
 * supply pool are no lack of trucks.
 */
export function fleetState(v: PlayerView): FleetState {
  const { trucks, onOrder, idle } = v.fleet;
  if (v.phase === 'over') return OK;
  if (trucks === 0) return { kind: onOrder > 0 ? 'ordered' : 'none' };
  if (v.holdConvoy) return OK;
  const { truckCapacity, crateCost } = v.rules.logistics;
  const open = v.requests.filter((r) => r.reachable);
  // Income and trucks on order arrive before the trucks load.
  const free = idle + onOrder;
  const income = v.phase === 'wave' ? v.income : 0;
  let affordable = Math.floor(Math.min(v.supplyCap, v.supply + income) / crateCost);
  for (const [i, r] of open.entries()) {
    const crates = Math.min(truckCapacity, r.crates, affordable);
    if (crates === 0 || crates < r.minCrates) return OK;
    if (i >= free) return { kind: 'short', waiting: open.length - free };
    affordable -= crates;
  }
  return OK;
}
