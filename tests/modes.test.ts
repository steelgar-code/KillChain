/**
 * Difficulty levels, the escorts of armor and the survival mode (DESIGN.md
 * 6.29).
 */
import { describe, expect, it } from 'vitest';
import { apply, applyWithRandom, checkAction } from '../src/core/actions.ts';
import { createCtx } from '../src/core/context.ts';
import { newGame } from '../src/core/game.ts';
import { getGrid, hexDistance } from '../src/core/hex.ts';
import { legalActions } from '../src/core/legal.ts';
import { replay, stateHash } from '../src/core/replay.ts';
import { seedToState } from '../src/core/rng.ts';
import { canContinue, firstWaves, kindsInPlay, rulesFor, waveDef } from '../src/core/rules.ts';
import { deserialize, serialize } from '../src/core/save.ts';
import type { GameState } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import { prepareWave, spawnEnemies } from '../src/core/waves.ts';
import {
  BASE_RULES,
  GAME_MODES,
  HARD_WAVES,
  modeRules,
  WAVES,
  type EnemyKind,
  type GameMode,
  type Rules,
} from '../src/data/index.ts';
import { waveBudget } from '../src/sim/budget.ts';
import { act, eventsOf, scenario } from './helpers/scenario.ts';

const HARD = modeRules('hard');
const ENDLESS = modeRules('survival');

const counts = (rules: Rules, wave: number): Partial<Record<EnemyKind, number>> =>
  waveDef(rules, wave)?.composition ?? {};
const units = (rules: Rules, wave: number): number =>
  Object.values(counts(rules, wave)).reduce((a, b) => a + b, 0);

/** Wave `wave` of a mode, prepared with a seeded RNG. */
function prepared(mode: GameMode, wave: number, seed: number) {
  const s = scenario({ mode, phase: 'planning', wave, units: [] });
  s.rng = seedToState(`modes-${seed}`);
  const ctx = createCtx(s);
  prepareWave(ctx);
  return ctx;
}

describe('difficulty levels', () => {
  it('Normal is the base rule set; the others change what they list', () => {
    expect(modeRules('normal')).toBe(BASE_RULES);
    const economy = (mode: GameMode) => modeRules(mode).economy;
    expect(economy('easy')).toMatchObject({
      startSupply: 40,
      supplyCap: 40,
      incomePerTurn: 7,
      warehouseHits: 4,
    });
    expect(economy('hard')).toMatchObject({
      startSupply: 25,
      supplyCap: 25,
      incomePerTurn: 4,
      warehouseHits: 2,
    });
    expect(modeRules('easy').waves).toBe(WAVES);
    expect(HARD.waves).toBe(HARD_WAVES);
    // The game units and the map rules are the same everywhere.
    for (const mode of GAME_MODES) {
      expect(modeRules(mode).units).toBe(BASE_RULES.units);
      expect(modeRules(mode).terrain).toBe(BASE_RULES.terrain);
      // Rules are derived once, not on every call.
      expect(modeRules(mode)).toBe(modeRules(mode));
    }
  });

  it('a new game starts with the supply, hits and waves of its mode', () => {
    for (const mode of GAME_MODES) {
      const s = newGame('modes', { mode });
      const { economy } = modeRules(mode);
      expect(s.options.mode).toBe(mode);
      expect(s.supply).toBe(economy.startSupply);
      expect(s.warehouseHits).toBe(economy.warehouseHits);
      expect(view(s)).toMatchObject({ mode, canContinue: false });
    }
    expect(GAME_MODES.map((mode) => view(newGame('m', { mode })).totalWaves)).toEqual([
      10,
      10,
      15,
      null,
    ]);
    // The map does not depend on the mode.
    expect(newGame('same', { mode: 'hard' }).map).toEqual(newGame('same').map);
  });

  it('rejects an unknown mode, and the mode survives saving and replaying', () => {
    expect(() => newGame('x', { mode: 'insane' as GameMode })).toThrow(/Unknown game mode/);
    const s = newGame('saved', { mode: 'hard' });
    expect(deserialize(serialize(s))).toEqual(s);
    const broken = JSON.parse(serialize(s)) as { options: { mode: string } };
    broken.options.mode = 'insane';
    expect(() => deserialize(JSON.stringify(broken))).toThrow();
    const next = apply(s, { type: 'startWave' });
    expect(stateHash(replay('saved', { mode: 'hard' }, [{ type: 'startWave' }]))).toBe(
      stateHash(next.state),
    );
  });
});

describe('Hard waves', () => {
  it('has 15 waves that never get smaller', () => {
    expect(HARD_WAVES).toHaveLength(15);
    const sizes = HARD_WAVES.map((_, i) => units(HARD, i + 1));
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(sizes[0]).toBe(5);
    expect(sizes[14]).toBe(31);
    expect(kindsInPlay(HARD)).toEqual(
      new Set(['infantry', 'raider', 'armor', 'aa', 'ew', 'scout']),
    );
  });

  it('from wave 5 on there is an AA team or EW truck for every armor unit', () => {
    for (let wave = 1; wave <= 15; wave++) {
      const { armor = 0, aa = 0, ew = 0 } = counts(HARD, wave);
      if (wave < 5) expect(armor).toBe(0);
      else expect(armor).toBeGreaterThan(0);
      expect(aa + ew).toBeGreaterThanOrEqual(armor);
    }
  });

  it('is winnable on paper: a wave costs no more supply than it brings', () => {
    for (const mode of ['easy', 'normal', 'hard'] as const) {
      const rules = modeRules(mode);
      const shares = rules.waves.map((_, i) => waveBudget(rules, i + 1)?.share ?? Infinity);
      expect(Math.max(...shares)).toBeLessThanOrEqual(1);
    }
    // The last wave of Hard is the tightest of all.
    expect(waveBudget(HARD, 15)?.share).toBeGreaterThan(0.9);
    expect(waveBudget(HARD, 16)).toBeNull();
  });
});

describe('armor and its escort', () => {
  it('queues them together, in one sector', () => {
    for (let seed = 0; seed < 20; seed++) {
      const { s } = prepared('hard', 12, seed);
      expect(s.queue).toHaveLength(units(HARD, 12));
      s.queue.forEach((e, i) => {
        const next = s.queue[i + 1];
        if (e.kind === 'armor') {
          expect(next).toMatchObject({ escort: true, sector: e.sector });
          expect(['aa', 'ew']).toContain(next?.kind);
        }
        if (e.escort === true) expect(s.queue[i - 1]?.kind).toBe('armor');
      });
    }
  });

  it('leaves the queue of Normal as it is', () => {
    const { s } = prepared('normal', 10, 1);
    expect(s.queue.some((e) => 'escort' in e)).toBe(false);
  });

  it('they appear in the same turn, next to each other, and the escort follows the armor', () => {
    for (let seed = 0; seed < 20; seed++) {
      const ctx = prepared('hard', 15, seed);
      const { s } = ctx;
      const grid = getGrid(s.map.width, s.map.height);
      s.phase = 'wave';
      while (s.queue.length > 0 && s.turn < 60) {
        s.turn++;
        const before = s.enemies.length;
        spawnEnemies(ctx);
        const added = s.enemies.slice(before);
        for (const armor of added.filter((e) => e.kind === 'armor')) {
          const escort = added.find((e) => e.targetId === armor.id);
          // Only a full edge of the map can keep the escort back for a turn.
          if (!escort) continue;
          expect(hexDistance(grid, armor.hex, escort.hex)).toBeLessThanOrEqual(2);
        }
        // Make room for the next ones, as marching on would.
        for (const e of s.enemies) if (!added.includes(e)) e.hex = s.map.warehouse;
      }
      const armor = s.enemies.filter((e) => e.kind === 'armor');
      expect(armor).toHaveLength(6);
      const escorted = armor.filter((a) => s.enemies.some((e) => e.targetId === a.id));
      expect(escorted.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('a support unit chooses armor over closer infantry on Hard, the closest on Normal', () => {
    const next = (mode: GameMode): number | null | undefined => {
      const s = scenario({
        mode,
        wave: 7,
        turn: 3,
        enemies: [
          { kind: 'infantry', at: [5, 3] },
          { kind: 'armor', at: [8, 2] },
          { kind: 'ew', at: [5, 2] },
        ],
      });
      const [infantry, armor] = s.enemies;
      const ew = act(s, { type: 'endTurn' }, () => 0.99).state.enemies.find((e) => e.kind === 'ew');
      if (ew?.targetId === infantry?.id) return 1;
      return ew?.targetId === armor?.id ? 2 : null;
    };
    expect(next('normal')).toBe(1);
    expect(next('hard')).toBe(2);
  });
});

describe('Survival', () => {
  it('starts like wave 1 and adds a step every wave, forever', () => {
    expect(counts(ENDLESS, 1)).toEqual(WAVES[0]?.composition);
    let last = 0;
    for (let wave = 1; wave <= 60; wave++) {
      const n = units(ENDLESS, wave);
      expect(n).toBeGreaterThan(last);
      last = n;
      const { armor = 0, aa = 0, ew = 0 } = counts(ENDLESS, wave);
      expect(aa + ew).toBeGreaterThanOrEqual(armor);
      expect(waveDef(ENDLESS, wave)?.spawnsPerTurn ?? 2).toBeLessThanOrEqual(4);
    }
    expect(firstWaves(ENDLESS, 3)).toHaveLength(3);
    expect(kindsInPlay(ENDLESS).has('ew')).toBe(true);
    // Without growth there is nothing after the last planned wave.
    expect(waveDef(HARD, 16)).toBeUndefined();
  });

  const cleared = (mode: GameMode, wave: number): GameState =>
    scenario({
      mode,
      wave,
      turn: 5,
      supply: 3,
      warehouseHits: 1,
      units: [
        { kind: 'fpv', at: [5, 9], stock: 1 },
        { kind: 'fpv', at: [7, 9], stock: 0 },
        { kind: 'recon', at: [5, 11], uav: { status: 'lost', ordered: false }, supplyWait: true },
      ],
    });

  it('a cleared wave refills supply, drones and lost UAVs instead of paying a bonus', () => {
    const r = act(cleared('survival', 4), { type: 'endTurn' });
    const { economy, units: own } = ENDLESS;
    expect(eventsOf(r.events, 'waveCleared')).toEqual([{ type: 'waveCleared', wave: 4, bonus: 0 }]);
    const [restocked] = eventsOf(r.events, 'restocked');
    expect(restocked).toMatchObject({ drones: 2 * own.fpv.maxStock - 1, uavs: 1 });
    expect(eventsOf(r.events, 'lullRestock')).toHaveLength(0);
    expect(r.state).toMatchObject({ phase: 'planning', wave: 5, supply: economy.supplyCap });
    // The warehouse keeps its damage.
    expect(r.state.warehouseHits).toBe(1);
    const [a, b, wing] = r.state.units;
    expect([a, b]).toMatchObject([{ stock: own.fpv.maxStock }, { stock: own.fpv.maxStock }]);
    expect(wing).toMatchObject({ uav: { status: 'ready' }, supplyWait: false });
  });

  it('a win on Hard can go on, growing from its last wave', () => {
    const won = act(cleared('hard', 15), { type: 'endTurn' }).state;
    expect(won).toMatchObject({ phase: 'over', outcome: 'victory', endless: false });
    expect(canContinue(won)).toBe(true);
    expect(view(won).canContinue).toBe(true);
    expect(legalActions(won)).toEqual([{ type: 'continueSurvival' }]);

    const r = act(won, { type: 'continueSurvival' });
    expect(r.events.map((e) => e.type)).toContain('survivalStarted');
    expect(r.state).toMatchObject({
      phase: 'planning',
      outcome: null,
      endless: true,
      wave: 16,
      supply: HARD.economy.supplyCap,
      warehouseHits: HARD.economy.warehouseHits,
    });
    const rules = rulesFor(r.state);
    expect(units(rules, 15)).toBe(units(HARD, 15));
    expect(units(rules, 16)).toBeGreaterThan(units(HARD, 15));
    expect(r.state.queue).toHaveLength(units(rules, 16));
    expect(view(r.state).totalWaves).toBeNull();
    expect(deserialize(serialize(r.state))).toEqual(r.state);
    // It plays on, and only a lost warehouse ends it.
    expect(act(r.state, { type: 'startWave' }).state.phase).toBe('wave');
    expect(checkAction(r.state, { type: 'continueSurvival' })).toBe('cannotContinue');
  });

  it('only a win on Hard can go on', () => {
    for (const [mode, wave] of [
      ['easy', 10],
      ['normal', 10],
    ] as const) {
      const won = act(cleared(mode, wave), { type: 'endTurn' }).state;
      expect(won.outcome).toBe('victory');
      expect(legalActions(won)).toEqual([]);
      expect(applyWithRandom(won, { type: 'continueSurvival' }, () => 0)).toMatchObject({
        ok: false,
        reason: 'cannotContinue',
      });
    }
    const lost = { ...cleared('hard', 15), phase: 'over', outcome: 'defeat' } as GameState;
    expect(canContinue(lost)).toBe(false);
  });
});
