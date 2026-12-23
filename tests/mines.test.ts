/**
 * Sappers, mines and truck traffic (DESIGN.md section 3 "Sapper (v1)
 * redesigned" and 5.28).
 */
import { describe, expect, it } from 'vitest';
import { checkAction } from '../src/core/actions.ts';
import { goalTargetFor, moveEnemies } from '../src/core/ai.ts';
import { createCtx, type Ctx } from '../src/core/context.ts';
import { runDetection } from '../src/core/detection.ts';
import { visibleEvents } from '../src/core/events.ts';
import { getGrid } from '../src/core/hex.ts';
import { truckCostField } from '../src/core/knowledge.ts';
import { legalActions } from '../src/core/legal.ts';
import { moveTrucks, plannedRoute } from '../src/core/logistics.ts';
import {
  isMinable,
  isRecentTruckHex,
  mineTargetHex,
  recentTruckHexes,
  tryPlantMine,
} from '../src/core/mines.ts';
import type { GameState } from '../src/core/state.ts';
import { view } from '../src/core/view.ts';
import { spawnEnemies } from '../src/core/waves.ts';
import { BASE_RULES, ENEMY_KINDS } from '../src/data/index.ts';
import {
  ALWAYS,
  NEVER,
  act,
  eventsOf,
  hexOf,
  justOver,
  justUnder,
  openMap,
  scenario,
  scripted,
  tryAct,
  type ScenarioSpec,
} from './helpers/scenario.ts';

const grid = getGrid(11, 15);
const R = BASE_RULES;

function move(spec: ScenarioSpec): Ctx {
  const ctx = createCtx(scenario(spec), NEVER);
  moveEnemies(ctx);
  return ctx;
}

function sapperOf(s: GameState): NonNullable<GameState['enemies'][number]> {
  const e = s.enemies.find((x) => x.kind === 'sapper');
  if (!e) throw new Error('no sapper');
  return e;
}

describe('sapper data', () => {
  it('is registered: P, HP 1, 1 move point, mines truck routes, carries 2 mines', () => {
    expect(ENEMY_KINDS).toContain('sapper');
    expect(R.enemies.sapper).toMatchObject({
      letter: 'P',
      maxHp: 1,
      movePoints: 1,
      damage: 1,
      movement: 'foot',
      goal: { kind: 'truckRoutes', range: 6, recentTurns: 5 },
      minelayer: { mines: 2 },
    });
    for (const k of ENEMY_KINDS) {
      if (k !== 'sapper') expect(R.enemies[k].minelayer).toBeNull();
    }
  });

  it('spawns carrying its mines; other kinds carry none', () => {
    const ctx = createCtx(
      scenario({
        queue: [
          { kind: 'sapper', sector: 'N' },
          { kind: 'infantry', sector: 'W' },
        ],
      }),
      ALWAYS,
    );
    spawnEnemies(ctx);
    expect(ctx.s.enemies.map((e) => [e.kind, e.mines])).toEqual([
      ['sapper', 2],
      ['infantry', 0],
    ]);
  });
});

describe('truck traffic (DESIGN.md 5.28)', () => {
  it('every hex a truck enters is stamped with the turn; never the warehouse', () => {
    const ctx = createCtx(
      scenario({
        turn: 3,
        units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
        trucks: [{ target: [5, 6], cargo: 2 }],
      }),
      NEVER,
    );
    moveTrucks(ctx);
    const entered = eventsOf(ctx.events, 'truckMoved').map((e) => e.to);
    expect(entered).toHaveLength(3);
    for (const h of entered) expect(ctx.s.truckTraffic[h]).toBe(3);
    expect(ctx.s.truckTraffic.filter((t) => t > 0)).toHaveLength(3);
    expect(ctx.s.truckTraffic[ctx.s.map.warehouse]).toBe(0);
    // Driving home through the warehouse does not stamp it either.
    const home = createCtx(
      scenario({ turn: 4, trucks: [{ at: [5, 12], status: 'returning' }] }),
      NEVER,
    );
    moveTrucks(home);
    expect(home.s.truckTraffic.every((t) => t === 0)).toBe(true);
  });

  it('counts for 5 turns: stamped on turn t, recent while turn - t < 5', () => {
    const s = scenario({
      turn: 10,
      truckTraffic: [
        [5, 4, 6],
        [5, 5, 5],
        [5, 6, 10],
      ],
    });
    expect(isRecentTruckHex(s, hexOf(s, 5, 4), 5)).toBe(true);
    expect(isRecentTruckHex(s, hexOf(s, 5, 5), 5)).toBe(false);
    expect(isRecentTruckHex(s, hexOf(s, 5, 6), 5)).toBe(true);
    expect(isRecentTruckHex(s, hexOf(s, 5, 7), 5)).toBe(false);
    expect(recentTruckHexes(s, R)).toEqual([hexOf(s, 5, 4), hexOf(s, 5, 6)]);
    expect(view(s).recentTruckHexes).toEqual([hexOf(s, 5, 4), hexOf(s, 5, 6)]);
  });

  it('a minable hex is recent, not the warehouse, without a mine or a unit', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 8] }],
      mines: [{ at: [5, 7] }],
      truckTraffic: [
        [5, 6, 1],
        [5, 7, 1],
        [5, 8, 1],
        [5, 13, 1],
      ],
    });
    expect(isMinable(s, hexOf(s, 5, 6), 5)).toBe(true);
    expect(isMinable(s, hexOf(s, 5, 7), 5)).toBe(false); // mined
    expect(isMinable(s, hexOf(s, 5, 8), 5)).toBe(false); // unit
    expect(isMinable(s, s.map.warehouse, 5)).toBe(false);
    expect(isMinable(s, hexOf(s, 5, 5), 5)).toBe(false); // no traffic
  });
});

describe('sapper goal (DESIGN.md section 3)', () => {
  const spec = (extra: Partial<ScenarioSpec> = {}): ScenarioSpec => ({
    turn: 10,
    enemies: [{ kind: 'sapper', at: [5, 3] }],
    truckTraffic: [
      [5, 4, 5], // adjacent but 5 turns old
      [5, 5, 6], // 2 hexes away
      [5, 8, 9], // 5 hexes away
      [5, 10, 9], // 7 hexes away: out of range
    ],
    ...extra,
  });
  const target = (s: GameState): number | null => mineTargetHex(s, R, grid, sapperOf(s));

  it('goes for the nearest recent truck hex within 6', () => {
    const s = scenario(spec());
    expect(target(s)).toBe(hexOf(s, 5, 5));
    expect(goalTargetFor(s, R, grid, sapperOf(s))).toEqual({ hex: hexOf(s, 5, 5), stopWithin: 0 });
  });

  it('skips mined hexes and unit hexes, then falls back to the warehouse', () => {
    const mined = scenario(spec({ mines: [{ at: [5, 5], revealed: true }] }));
    expect(target(mined)).toBe(hexOf(mined, 5, 8));
    const full = scenario(
      spec({ mines: [{ at: [5, 5] }], units: [{ kind: 'outpost', at: [5, 8] }] }),
    );
    expect(target(full)).toBeNull();
    expect(goalTargetFor(full, R, grid, sapperOf(full)).hex).toBe(full.map.warehouse);
  });

  it('with no mines left it heads for the warehouse', () => {
    const s = scenario(spec({ enemies: [{ kind: 'sapper', at: [5, 3], mines: 0 }] }));
    expect(target(s)).toBeNull();
    expect(goalTargetFor(s, R, grid, sapperOf(s)).hex).toBe(s.map.warehouse);
  });

  it('breaks ties by the lowest hex index', () => {
    const s = scenario({
      enemies: [{ kind: 'sapper', at: [5, 3] }],
      truckTraffic: [
        [6, 3, 1],
        [4, 3, 1],
      ],
    });
    expect(target(s)).toBe(hexOf(s, 4, 3));
  });

  it('other kinds never look for truck routes', () => {
    const s = scenario({
      enemies: [{ kind: 'infantry', at: [5, 3] }],
      truckTraffic: [[5, 4, 1]],
    });
    const e = s.enemies[0];
    if (!e) throw new Error('no infantry');
    expect(mineTargetHex(s, R, grid, e)).toBeNull();
  });
});

describe('planting mines (DESIGN.md section 3)', () => {
  it('walks onto a recent truck hex and plants a hidden mine there', () => {
    const ctx = move({
      enemies: [{ kind: 'sapper', at: [5, 3] }],
      truckTraffic: [[5, 4, 1]],
    });
    const sapper = sapperOf(ctx.s);
    expect(sapper.hex).toBe(hexOf(ctx.s, 5, 4));
    expect(sapper).toMatchObject({ mines: 1, bank: 0 });
    expect(ctx.s.mines).toEqual([{ hex: hexOf(ctx.s, 5, 4), revealed: false }]);
    expect(ctx.events.map((e) => e.type)).toEqual(['enemyMoved', 'minePlanted']);
    expect(eventsOf(ctx.events, 'minePlanted')).toEqual([
      { type: 'minePlanted', hex: hexOf(ctx.s, 5, 4), enemyId: 2 },
    ]);
  });

  it('plants without moving when it starts its move on such a hex', () => {
    const ctx = move({
      enemies: [{ kind: 'sapper', at: [5, 4] }],
      truckTraffic: [[5, 4, 1]],
    });
    expect(eventsOf(ctx.events, 'enemyMoved')).toHaveLength(0);
    expect(ctx.s.mines).toHaveLength(1);
    expect(sapperOf(ctx.s).bank).toBe(0);
  });

  it('plants at most one mine per turn, then the second, then heads for the warehouse', () => {
    let s = scenario({
      enemies: [{ kind: 'sapper', at: [5, 3], bank: 1 }], // 2 points this turn
      truckTraffic: [
        [5, 4, 1],
        [5, 5, 1],
      ],
    });
    const turn = (): Ctx => {
      const ctx = createCtx(s, NEVER);
      moveEnemies(ctx);
      s = ctx.s;
      return ctx;
    };
    const first = turn();
    expect(eventsOf(first.events, 'enemyMoved')).toHaveLength(1);
    expect(s.mines.map((m) => m.hex)).toEqual([hexOf(s, 5, 4)]);
    // Standing on its own mine: not minable, so it moves on (enemies ignore mines).
    turn();
    expect(s.mines.map((m) => m.hex)).toEqual([hexOf(s, 5, 4), hexOf(s, 5, 5)]);
    expect(sapperOf(s).mines).toBe(0);
    expect(goalTargetFor(s, R, grid, sapperOf(s)).hex).toBe(s.map.warehouse);
    const third = turn();
    expect(eventsOf(third.events, 'minePlanted')).toHaveLength(0);
    expect(eventsOf(third.events, 'enemyMoved')).toHaveLength(1);
  });

  it('two sappers never mine the same hex', () => {
    const ctx = move({
      enemies: [
        { kind: 'sapper', at: [5, 4] },
        { kind: 'sapper', at: [5, 4] },
      ],
      truckTraffic: [
        [5, 4, 1],
        [5, 5, 1],
      ],
    });
    expect(ctx.s.mines.map((m) => m.hex).sort((a, b) => a - b)).toEqual([
      hexOf(ctx.s, 5, 4),
      hexOf(ctx.s, 5, 5),
    ]);
  });

  it('a sapper without a target hits the warehouse like infantry', () => {
    const ctx = move({ enemies: [{ kind: 'sapper', at: [5, 12] }], warehouseHits: 3 });
    expect(eventsOf(ctx.events, 'warehouseHit')).toHaveLength(1);
    expect(ctx.s.warehouseHits).toBe(2);
  });

  it('only mine layers plant', () => {
    const ctx = createCtx(
      scenario({
        enemies: [
          { kind: 'infantry', at: [5, 4] },
          { kind: 'scout', at: [5, 4] },
        ],
        truckTraffic: [[5, 4, 1]],
      }),
      NEVER,
    );
    for (const e of ctx.s.enemies) expect(tryPlantMine(ctx, e)).toBe(false);
    expect(ctx.s.mines).toEqual([]);
  });
});

describe('mine detection (DESIGN.md 5.28)', () => {
  const detect = (spec: ScenarioSpec, rolls: number[]): Ctx => {
    const ctx = createCtx(scenario(spec), scripted(rolls));
    runDetection(ctx);
    return ctx;
  };
  it('the warehouse always sees a mine next to it; an outpost rolls (DESIGN.md 6.23)', () => {
    const ctx = detect(
      {
        units: [{ kind: 'outpost', at: [5, 5] }],
        mines: [{ at: [5, 4] }, { at: [5, 12] }],
      },
      [justUnder(0.9)],
    );
    expect(ctx.s.mines.every((m) => m.revealed)).toBe(true);
    expect(eventsOf(ctx.events, 'mineRevealed')).toEqual([
      { type: 'mineRevealed', hex: hexOf(ctx.s, 5, 4), cause: 'sensor' },
      { type: 'mineRevealed', hex: hexOf(ctx.s, 5, 12), cause: 'sensor' },
    ]);
  });

  it('at 2 hexes an outpost rolls the terrain ground chance (forest 25%)', () => {
    const spec: ScenarioSpec = {
      map: openMap().map((r, i) => (i === 4 ? '.....F.....' : r)),
      units: [{ kind: 'outpost', at: [5, 6] }],
      mines: [{ at: [5, 4] }],
    };
    expect(detect(spec, [justUnder(0.25)]).s.mines[0]?.revealed).toBe(true);
    expect(detect(spec, [justOver(0.25)]).s.mines[0]?.revealed).toBe(false);
  });

  it('a UAV rolls the terrain UAV chance, x0.6 when jammed (village 60% -> 36%)', () => {
    const rows = openMap();
    rows[4] = '.....V.....';
    const center = hexOf(scenario(), 5, 4);
    const spec = (jammed: boolean): ScenarioSpec => ({
      map: rows,
      units: [
        {
          kind: 'recon',
          at: [5, 8],
          uav: { status: 'flying', center, turnsLeft: 3 },
        },
      ],
      mines: [{ at: [5, 4] }],
      // An EW truck 3 hexes from the mine, outside the UAV's view.
      enemies: jammed ? [{ kind: 'ew', at: [8, 4] }] : [],
    });
    expect(detect(spec(false), [justUnder(0.6)]).s.mines[0]?.revealed).toBe(true);
    expect(detect(spec(false), [justOver(0.6)]).s.mines[0]?.revealed).toBe(false);
    expect(detect(spec(true), [justUnder(0.36)]).s.mines[0]?.revealed).toBe(true);
    expect(detect(spec(true), [justOver(0.36)]).s.mines[0]?.revealed).toBe(false);
  });

  it('a revealed mine stays revealed and is not rolled again', () => {
    const ctx = detect({ mines: [{ at: [5, 4], revealed: true }] }, []);
    expect(ctx.s.mines[0]?.revealed).toBe(true);
    expect(ctx.events).toEqual([]);
  });

  it('a UAV launched during a wave first rolls hidden mines in the next detection step', () => {
    const s = scenario({
      units: [{ kind: 'recon', at: [5, 8] }],
      mines: [{ at: [5, 5] }, { at: [6, 5], revealed: true }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    // The order rolls nothing (no immediate scan; DESIGN.md 6.3).
    const o = act(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 5) }, scripted([]));
    expect(o.state.mines[0]?.revealed).toBe(false);
    // End turn: the UAV arrives before AA fire; after the spawn roll, detection
    // rolls the hidden mine only (the revealed one is not rolled again).
    const rolls = scripted([0, 0]);
    const r = act(o.state, { type: 'endTurn' }, rolls);
    expect(rolls.used()).toBe(2);
    expect(r.state.mines.every((m) => m.revealed)).toBe(true);
    expect(eventsOf(r.events, 'mineRevealed')).toEqual([
      { type: 'mineRevealed', hex: hexOf(s, 5, 5), cause: 'sensor' },
    ]);
  });
});

describe('mines and trucks (DESIGN.md 5.28)', () => {
  const convoy = (extra: Partial<ScenarioSpec>): ScenarioSpec => ({
    units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
    trucks: [{ target: [5, 6], cargo: 2 }],
    ...extra,
  });
  const firstStep = (): readonly [number, number] => {
    const s = scenario(convoy({}));
    const truck = s.trucks[0];
    if (!truck) throw new Error('no truck');
    const h = plannedRoute(s, R, grid, truck)?.[0];
    if (h === undefined) throw new Error('no route');
    return [h % 11, Math.floor(h / 11)];
  };

  it('a truck entering a hidden mine is destroyed with its cargo; the mine is used up', () => {
    const at = firstStep();
    const ctx = createCtx(scenario(convoy({ mines: [{ at }] })), NEVER);
    moveTrucks(ctx);
    expect(ctx.events.map((e) => e.type)).toEqual(['truckMoved', 'truckMined']);
    expect(eventsOf(ctx.events, 'truckMined')).toEqual([
      { type: 'truckMined', truckId: 2, hex: hexOf(ctx.s, ...at), cargoLost: 2 },
    ]);
    expect(ctx.s.trucks).toEqual([]);
    expect(ctx.s.mines).toEqual([]);
    expect(ctx.s.stats.trucksLost).toBe(1);
  });

  it('the mine goes off before an ambush by a hidden enemy on the same hex', () => {
    const at = firstStep();
    const ctx = createCtx(
      scenario(convoy({ mines: [{ at }], enemies: [{ kind: 'infantry', at }] })),
      NEVER,
    );
    moveTrucks(ctx);
    expect(eventsOf(ctx.events, 'truckAmbushed')).toHaveLength(0);
    expect(eventsOf(ctx.events, 'truckMined')).toHaveLength(1);
    expect(ctx.s.enemies[0]?.detected).toBe(false);
  });

  it('revealed mines are impassable for truck routing; hidden ones are unknown', () => {
    const at = firstStep();
    const hidden = scenario(convoy({ mines: [{ at }] }));
    const revealed = scenario(convoy({ mines: [{ at, revealed: true }] }));
    const h = hexOf(hidden, ...at);
    expect(truckCostField(hidden, R, grid)[h]).toBe(1);
    expect(truckCostField(revealed, R, grid)[h]).toBe(Infinity);
    const truck = revealed.trucks[0];
    if (!truck) throw new Error('no truck');
    const route = plannedRoute(revealed, R, grid, truck) ?? [];
    expect(route.length).toBeGreaterThan(0);
    expect(route).not.toContain(h);
  });

  it('a revealed mine on the only ford blocks the convoy', () => {
    const rows = openMap();
    rows[9] = '~~~~~=~~~~~';
    const s = scenario(convoy({ map: rows, mines: [{ at: [5, 9], revealed: true }] }));
    const ctx = createCtx(s, NEVER);
    moveTrucks(ctx);
    expect(eventsOf(ctx.events, 'truckBlocked')).toHaveLength(1);
    expect(view(s).units[0]).toMatchObject({ reachable: false });
  });
});

describe('clearing mines by FPV strike (DESIGN.md 5.28)', () => {
  const field = (extra: Partial<ScenarioSpec> = {}): GameState =>
    scenario({
      units: [{ kind: 'fpv', at: [5, 8] }],
      mines: [{ at: [5, 5], revealed: true }],
      queue: [{ kind: 'infantry', sector: 'N' }],
      ...extra,
    });

  it('a hit clears the mine, using a drone and the launch', () => {
    const s = field();
    const r = act(s, { type: 'strikeMine', unitId: 1, hex: hexOf(s, 5, 5) }, ALWAYS);
    expect(r.events).toEqual([
      {
        type: 'mineStrike',
        unitId: 1,
        from: hexOf(s, 5, 8),
        hex: hexOf(s, 5, 5),
        chance: 0.75,
        streakBonus: 0,
        outcome: 'cleared',
        possibleJamming: false,
      },
    ]);
    expect(r.state.mines).toEqual([]);
    expect(r.state.stats).toMatchObject({ minesCleared: 1, strikes: 1, duds: 0 });
    expect(r.state.units[0]).toMatchObject({ stock: 1, launches: 1, dudStreak: 0 });
  });

  it('a dud leaves the mine and extends the dud streak', () => {
    const s = field();
    const r = act(s, { type: 'strikeMine', unitId: 1, hex: hexOf(s, 5, 5) }, NEVER);
    expect(eventsOf(r.events, 'mineStrike')[0]).toMatchObject({ outcome: 'dud' });
    expect(r.state.mines).toHaveLength(1);
    expect(r.state.units[0]).toMatchObject({ dudStreak: 1 });
    expect(r.state.stats).toMatchObject({ minesCleared: 0, duds: 1 });
  });

  it('uses the strike chance on that hex: jamming and streak protection apply', () => {
    const jammed = field({ enemies: [{ kind: 'ew', at: [5, 2], detected: true }] });
    const r1 = act(jammed, { type: 'strikeMine', unitId: 1, hex: hexOf(jammed, 5, 5) }, NEVER);
    expect(eventsOf(r1.events, 'mineStrike')[0]).toMatchObject({
      chance: 0.4,
      possibleJamming: false,
    });
    const streak = field({ units: [{ kind: 'fpv', at: [5, 8], dudStreak: 2 }] });
    const r2 = act(streak, { type: 'strikeMine', unitId: 1, hex: hexOf(streak, 5, 5) }, NEVER);
    expect(eventsOf(r2.events, 'mineStrike')[0]).toMatchObject({ chance: 0.9, streakBonus: 0.15 });
    // A hidden jammer: shown 75%, real 40%; a roll of 0.5 is a dud with a hint.
    const hidden = field({ enemies: [{ kind: 'ew', at: [5, 2] }] });
    const r3 = act(hidden, { type: 'strikeMine', unitId: 1, hex: hexOf(hidden, 5, 5) }, () => 0.5);
    expect(eventsOf(r3.events, 'mineStrike')[0]).toMatchObject({
      chance: 0.75,
      outcome: 'dud',
      possibleJamming: true,
    });
  });

  it('rejects strikes on hidden mines and empty hexes alike, and the usual cases', () => {
    const s = field({
      units: [
        { kind: 'fpv', at: [5, 8] },
        { kind: 'recon', at: [6, 8] },
        { kind: 'fpv', at: [1, 13] },
        { kind: 'fpv', at: [4, 8], stock: 0 },
        { kind: 'fpv', at: [3, 8], launches: 1 },
      ],
      mines: [{ at: [5, 5], revealed: true }, { at: [5, 6] }],
    });
    const reason = (unitId: number, col: number, row: number): string | null =>
      checkAction(s, { type: 'strikeMine', unitId, hex: hexOf(s, col, row) });
    expect(reason(1, 5, 5)).toBeNull();
    expect(reason(1, 5, 6)).toBe('mineNotVisible');
    expect(reason(1, 5, 7)).toBe('mineNotVisible');
    expect(checkAction(s, { type: 'strikeMine', unitId: 1, hex: -1 })).toBe('mineNotVisible');
    expect(reason(2, 5, 5)).toBe('wrongUnitKind');
    expect(reason(3, 5, 5)).toBe('outOfRange');
    expect(reason(4, 5, 5)).toBe('noDrones');
    expect(reason(5, 5, 5)).toBe('alreadyLaunched');
    expect(reason(42, 5, 5)).toBe('unknownUnit');
    expect(
      checkAction({ ...s, phase: 'planning' }, { type: 'strikeMine', unitId: 1, hex: 1 }),
    ).toBe('notInWave');
    expect(tryAct(s, { type: 'strikeMine', unitId: 1 } as never).ok).toBe(false);
  });

  it('legal actions list strikes on revealed mines in range only', () => {
    const s = field({
      units: [
        { kind: 'fpv', at: [5, 8] },
        { kind: 'fpv', at: [1, 13] },
      ],
      mines: [{ at: [5, 5], revealed: true }, { at: [5, 6] }],
    });
    const mineStrikes = legalActions(s).filter((a) => a.type === 'strikeMine');
    expect(mineStrikes).toEqual([{ type: 'strikeMine', unitId: 1, hex: hexOf(s, 5, 5) }]);
    for (const a of legalActions(s)) expect(checkAction(s, a)).toBeNull();
  });
});

describe('mines and hidden information', () => {
  it('the view shows revealed mines with strike odds, never hidden ones', () => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 8] }],
      mines: [{ at: [5, 5], revealed: true }, { at: [5, 6] }],
      enemies: [{ kind: 'ew', at: [5, 2], detected: true }],
    });
    expect(view(s).mines).toEqual([
      {
        hex: hexOf(s, 5, 5),
        strikeChance: 0.4,
        jammed: true,
        cover: null,
        strikers: [1],
        strikerChances: [0.4],
      },
    ]);
  });

  it('a hidden mine changes nothing in the view, not even truck routes', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'fpv', at: [5, 6], stock: 0 }],
      trucks: [{ target: [5, 6], cargo: 2 }],
      truckTraffic: [[5, 12, 1]],
    };
    const without = scenario(spec);
    const truck = without.trucks[0];
    const onRoute = truck ? (plannedRoute(without, R, grid, truck) ?? [])[1] : undefined;
    if (onRoute === undefined) throw new Error('no route');
    const withMine = scenario({
      ...spec,
      mines: [{ at: [onRoute % 11, Math.floor(onRoute / 11)] }],
    });
    expect(view(withMine)).toEqual(view(without));
  });

  it("a hidden planting is not shown; a planting revealed at once is, without a hidden sapper's id", () => {
    const base: ScenarioSpec = {
      enemies: [{ kind: 'sapper', at: [5, 4] }],
      truckTraffic: [[5, 4, 1]],
    };
    const quiet = act(scenario(base), { type: 'endTurn' }, NEVER);
    expect(eventsOf(quiet.events, 'minePlanted')).toHaveLength(1);
    expect(eventsOf(visibleEvents(quiet.events, quiet.state), 'minePlanted')).toHaveLength(0);

    // A UAV over the hex: the sapper's roll fails (90%), the mine's succeeds.
    const center = hexOf(scenario(), 5, 4);
    const watched = scenario({
      ...base,
      units: [
        {
          kind: 'recon',
          at: [5, 8],
          uav: { status: 'flying', center, turnsLeft: 3 },
        },
      ],
    });
    const r = act(watched, { type: 'endTurn' }, scripted([0.95, 0.1], 0.99));
    expect(sapperOf(r.state).detected).toBe(false);
    const shown = visibleEvents(r.events, r.state);
    expect(eventsOf(shown, 'minePlanted')).toEqual([
      { type: 'minePlanted', hex: center, enemyId: null },
    ]);
    expect(eventsOf(shown, 'mineRevealed')).toEqual([
      { type: 'mineRevealed', hex: center, cause: 'sensor' },
    ]);
  });
});

describe('mines between waves (DESIGN.md 5.28)', () => {
  const lastKill = (mines: NonNullable<ScenarioSpec['mines']>): ReturnType<typeof act> => {
    const s = scenario({
      units: [{ kind: 'fpv', at: [5, 8] }],
      enemies: [{ kind: 'infantry', at: [5, 5], detected: true }],
      mines,
      truckTraffic: [[5, 9, 1]],
    });
    return act(s, { type: 'strike', unitId: 1, enemyId: 3 }, ALWAYS);
  };

  it('clearing the wave removes every mine and forgets truck traffic', () => {
    const r = lastKill([{ at: [5, 4], revealed: true }, { at: [5, 6] }]);
    expect(eventsOf(r.events, 'waveCleared')).toHaveLength(1);
    expect(eventsOf(r.events, 'minesSwept')).toEqual([
      { type: 'minesSwept', hexes: [hexOf(r.state, 5, 4)] },
    ]);
    expect(r.state.mines).toEqual([]);
    expect(r.state.truckTraffic.every((t) => t === 0)).toBe(true);
  });

  it('hidden mines vanish silently', () => {
    const r = lastKill([{ at: [5, 6] }]);
    expect(eventsOf(r.events, 'minesSwept')).toHaveLength(0);
    expect(r.state.mines).toEqual([]);
  });
});
