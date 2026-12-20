/**
 * Property tests: many seeded games with random and noisy-greedy players run
 * to completion without throwing, and the state invariants hold after every
 * action (DESIGN.md sections 2 and 4).
 */
import { describe, expect, it } from 'vitest';
import { checkAction } from '../src/core/actions.ts';
import { visibleEvents, type GameEvent } from '../src/core/events.ts';
import { newGame } from '../src/core/game.ts';
import { legalActions } from '../src/core/legal.ts';
import { replay, stateHash } from '../src/core/replay.ts';
import type { GameState } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import { BASE_RULES } from '../src/data/index.ts';
import { noisyGreedyPolicy, playGame, randomPolicy, type Policy } from './helpers/bots.ts';

const R = BASE_RULES;

/** Throws (with a readable message) if any invariant is broken. */
function checkInvariants(s: GameState, events: readonly GameEvent[]): void {
  const fail = (msg: string): never => {
    throw new Error(`invariant broken (wave ${s.wave}, turn ${s.turn}): ${msg}`);
  };
  const terrainAt = (h: number): string => s.map.terrain[h] ?? 'none';

  if (!Number.isInteger(s.supply) || s.supply < 0 || s.supply > R.economy.supplyCap) {
    fail(`supply ${s.supply}`);
  }
  if (s.warehouseHits < 0 || s.warehouseHits > R.economy.warehouseHits) {
    fail(`warehouse hits ${s.warehouseHits}`);
  }
  if (s.wave < 1 || s.wave > R.waves.length) fail(`wave ${s.wave}`);

  // Phase consistency.
  if (s.phase === 'planning' && (s.enemies.length > 0 || s.turn !== 0)) fail('planning state');
  if (s.phase === 'wave' && s.turn < 1) fail('wave turn');
  if ((s.phase === 'over') !== (s.outcome !== null)) fail('outcome vs phase');
  if (s.outcome === 'defeat' && s.warehouseHits > 0) fail('defeat with warehouse standing');

  // Unique ids below nextId.
  const ids = [...s.units, ...s.trucks, ...s.enemies].map((x) => x.id);
  if (new Set(ids).size !== ids.length) fail('duplicate ids');
  if (ids.some((id) => id >= s.nextId)) fail('id >= nextId');

  // Units.
  const unitHexes = new Set<number>();
  for (const u of s.units) {
    if (terrainAt(u.hex) === 'river') fail(`unit ${u.id} on river`);
    if (unitHexes.has(u.hex)) fail('two units on a hex');
    unitHexes.add(u.hex);
    if (Math.floor(u.hex / s.map.width) < s.map.buildMinRow) fail('unit north of build zone');
    if (u.kind === 'fpv') {
      if (u.stock < 0 || u.stock > R.units.fpv.maxStock) fail(`fpv stock ${u.stock}`);
      if (u.launches < 0 || u.launches > R.units.fpv.launchesPerTurn) fail('fpv launches');
      if (!Number.isInteger(u.dudStreak) || u.dudStreak < 0) fail(`fpv dud streak ${u.dudStreak}`);
    } else if (u.kind === 'outpost') {
      if (u.hp < 1 || u.hp > R.units.outpost.maxHp) fail(`outpost hp ${u.hp}`);
    } else if (u.uav.status === 'flying' || u.uav.status === 'recharging') {
      if (u.uav.turnsLeft < 0) fail('uav turns');
    }
  }

  // Trucks.
  if (s.trucks.length + s.trucksOnOrder > R.logistics.maxFleet) fail('fleet over max');
  for (const t of s.trucks) {
    if (terrainAt(t.hex) === 'river') fail(`truck ${t.id} on river`);
    if (t.cargo < 0 || t.cargo > R.logistics.truckCapacity) fail(`truck cargo ${t.cargo}`);
    if (t.status === 'idle' && (t.hex !== s.map.warehouse || t.cargo !== 0)) fail('idle truck');
    if (t.status === 'outbound' && !s.units.some((u) => u.id === t.targetUnitId)) {
      fail('outbound truck without target');
    }
  }

  // Enemies.
  const perHex = new Map<number, number>();
  for (const e of s.enemies) {
    if (terrainAt(e.hex) === 'river') fail(`enemy ${e.id} on river`);
    if (e.hp < 1 || e.hp > R.enemies[e.kind].maxHp) fail(`enemy hp ${e.hp}`);
    if (e.bank < 0) fail('negative bank');
    perHex.set(e.hex, (perHex.get(e.hex) ?? 0) + 1);
  }
  if ([...perHex.values()].some((n) => n > R.ai.maxEnemiesPerHex)) fail('stacking limit');

  // Memory.
  if (s.danger.some((d) => !Number.isFinite(d) || d < 0)) fail('danger');
  if (s.raided.some((r) => !Number.isInteger(r) || r < 0)) fail('raided');

  // Hidden information.
  const detected = s.enemies.filter((e) => e.detected).map((e) => e.id);
  const shown = view(s).enemies.map((e) => e.id);
  if (JSON.stringify(shown) !== JSON.stringify(detected)) fail('view shows hidden enemies');
  const hidden = new Set(s.enemies.filter((e) => !e.detected).map((e) => e.id));
  for (const ev of visibleEvents(events, s)) {
    if ('enemyId' in ev && ev.enemyId !== null && hidden.has(ev.enemyId)) {
      fail(`event names hidden enemy: ${JSON.stringify(ev)}`);
    }
  }
}

interface FuzzCase {
  readonly name: string;
  readonly seed: string;
  readonly policy: () => Policy;
}

const CASES: FuzzCase[] = [];
for (let i = 0; i < 20; i++) {
  const options = [{}, { strikeBias: 0.9, buildBias: 0.7 }, { startChance: 0.02, endChance: 0.6 }][
    i % 3
  ];
  CASES.push({
    name: `random #${i}`,
    seed: `fuzz-random-${i}`,
    policy: () => randomPolicy(1000 + i, options),
  });
}
for (let i = 0; i < 20; i++) {
  CASES.push({
    name: `noisy greedy #${i}`,
    seed: `fuzz-greedy-${i}`,
    policy: () => noisyGreedyPolicy(2000 + i, i % 2 ? 0.15 : 0.4),
  });
}

describe('fuzz: seeded games run to completion with invariants', () => {
  const summary = { waves: 0, maxWave: 0, actions: 0 };

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const start = newGame(c.seed);
    checkInvariants(start, []);
    let step = 0;
    const game = playGame(start, c.policy(), {
      maxActions: 4000,
      onStep: (state, _action, events) => {
        checkInvariants(state, events);
        if (++step % 25 === 0) {
          for (const a of legalActions(state)) {
            expect(checkAction(state, a)).toBeNull();
          }
        }
      },
    });
    expect(game.state.phase).toBe('over');
    summary.waves += game.state.wave;
    summary.maxWave = Math.max(summary.maxWave, game.state.wave);
    summary.actions += game.actions.length;
  });

  it('explored a meaningful part of the game', () => {
    expect(summary.waves).toBeGreaterThan(CASES.length + 10);
    expect(summary.maxWave).toBeGreaterThanOrEqual(3);
    expect(summary.actions).toBeGreaterThan(1500);
  });
});

describe('determinism', () => {
  it('replaying the recorded actions reproduces the final state', () => {
    for (const c of CASES.filter((_, i) => i % 8 === 0)) {
      const game = playGame(newGame(c.seed), c.policy());
      expect(stateHash(replay(c.seed, {}, game.actions))).toBe(stateHash(game.state));
    }
  });

  it('the same seed always generates the same game', () => {
    expect(stateHash(newGame('same'))).toBe(stateHash(newGame('same')));
    expect(stateHash(newGame('same'))).not.toBe(stateHash(newGame('other')));
  });
});
