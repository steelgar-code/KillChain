/** The state of the truck fleet on the Trucks button (DESIGN.md 6.33). */
import { describe, expect, it } from 'vitest';
import { fleetState, type FleetState } from '../../src/client/fleet.ts';
import { view } from '../../src/core/view.ts';
import { act, scenario, type ScenarioSpec } from '../helpers/scenario.ts';

const spots = [
  { kind: 'fpv', at: [5, 9], stock: 0 },
  { kind: 'fpv', at: [4, 10], stock: 1 },
  { kind: 'fpv', at: [6, 10], stock: 2 },
] as const;
const base: ScenarioSpec = {
  supply: 20,
  units: spots,
  queue: [{ kind: 'infantry', sector: 'N' }],
};
const state = (spec: ScenarioSpec): FleetState => fleetState(view(scenario({ ...base, ...spec })));
const OK = { kind: 'ok' };

describe('fleetState', () => {
  it('no trucks: none, also when nobody needs supply; ordered once one is bought', () => {
    expect(state({ trucks: [] })).toEqual({ kind: 'none' });
    expect(state({ trucks: [], units: [] })).toEqual({ kind: 'none' });
    const s = scenario({ ...base, trucks: [] });
    expect(fleetState(view(act(s, { type: 'buyTruck' }).state))).toEqual({ kind: 'ordered' });
  });

  it('counts the units that find no free truck', () => {
    const idle = {};
    expect(state({ trucks: [idle] })).toEqual({ kind: 'short', waiting: 2 });
    expect(state({ trucks: [idle, idle] })).toEqual({ kind: 'short', waiting: 1 });
    expect(state({ trucks: [idle, idle, idle] })).toEqual(OK);
    // A truck on its way serves its unit; the other two wait.
    const busy = { at: [5, 10], target: [5, 9], cargo: 2 } as const;
    expect(state({ trucks: [busy] })).toEqual({ kind: 'short', waiting: 2 });
    // Busy, but nobody waits: no shortage.
    expect(state({ trucks: [busy], units: [spots[0]] })).toEqual(OK);
  });

  it('a truck on order counts as free: it joins before the trucks load', () => {
    const s = scenario({ ...base, trucks: [{}] });
    const v = view(act(s, { type: 'buyTruck' }).state);
    expect(fleetState(v)).toEqual({ kind: 'short', waiting: 1 });
  });

  it('is no shortage of trucks when the supply runs out first, or on hold', () => {
    const idle = {};
    // 0 + 5 income pays 2 crates: the first truck takes them.
    expect(state({ supply: 0, trucks: [idle] })).toEqual(OK);
    expect(state({ supply: 1, trucks: [idle] })).toEqual({ kind: 'short', waiting: 2 });
    // In planning no income comes before the trucks leave.
    expect(state({ supply: 4, trucks: [idle], phase: 'planning' })).toEqual(OK);
    expect(state({ trucks: [idle], holdConvoy: true })).toEqual(OK);
  });

  it('says nothing when the game is over', () => {
    const v = view(scenario({ ...base, trucks: [] }));
    expect(fleetState({ ...v, phase: 'over' })).toEqual(OK);
  });
});
