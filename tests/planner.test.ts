/**
 * Enemy route planning (original spec, "(v1) improvements"; DESIGN.md 5.25
 * and 5.26): lane spread and the turn-scoped cost and distance field caches.
 */
import { describe, expect, it } from 'vitest';
import { moveEnemies } from '../src/core/ai.ts';
import { createCtx, type Ctx } from '../src/core/context.ts';
import { getGrid, hexDistance, type HexIndex } from '../src/core/hex.ts';
import { distanceField, enemyCostField } from '../src/core/pathfinding.ts';
import { MovePlanner } from '../src/core/planner.ts';
import type { GameState } from '../src/core/state.ts';
import { BASE_RULES, type Rules } from '../src/data/index.ts';
import { NEVER, hexOf, openMap, scenario, type EnemySpec } from './helpers/scenario.ts';

/** A river across row 7 with two fords, at columns 2 and 8. */
function twoFordMap(): string[] {
  const rows = openMap();
  rows[7] = '~~=~~~~~=~~';
  return rows;
}

const noSpread: Rules = { ...BASE_RULES, ai: { ...BASE_RULES.ai, laneSpreadCost: 0 } };

function ctxFor(spec: { enemies: EnemySpec[] }, rules?: Rules): Ctx {
  const base = createCtx(scenario({ map: twoFordMap(), ...spec }), NEVER);
  return rules ? { ...base, rules } : base;
}

const fordOf = (s: GameState, route: readonly HexIndex[]): HexIndex | undefined =>
  route.find((h) => s.map.terrain[h] === 'ford');

describe('lane spread (DESIGN.md 5.25)', () => {
  it('a second enemy from the same hex plans through the other ford', () => {
    const ctx = ctxFor({ enemies: [{ kind: 'infantry', at: [5, 1] }] });
    const planner = new MovePlanner(ctx);
    const from = hexOf(ctx.s, 5, 1);
    const target = { hex: ctx.s.map.warehouse, stopWithin: 0 };
    const first = planner.plannedRoute('infantry', from, target);
    planner.addTraffic('infantry', first);
    const second = planner.plannedRoute('infantry', from, target);
    expect(fordOf(ctx.s, first)).toBeDefined();
    expect(fordOf(ctx.s, second)).toBeDefined();
    expect(fordOf(ctx.s, second)).not.toBe(fordOf(ctx.s, first));
  });

  it('adds +0.5 per planned route on a hex, on top of the base costs', () => {
    const ctx = ctxFor({ enemies: [] });
    const planner = new MovePlanner(ctx);
    const base = enemyCostField(ctx.s, ctx.rules, ctx.grid, 'infantry');
    const route = [hexOf(ctx.s, 5, 3), hexOf(ctx.s, 5, 4)];
    planner.addTraffic('infantry', route);
    planner.addTraffic('infantry', [hexOf(ctx.s, 5, 3)]);
    const f = planner.costField('infantry');
    expect(f[hexOf(ctx.s, 5, 3)]).toBeCloseTo((base[hexOf(ctx.s, 5, 3)] ?? 0) + 1);
    expect(f[hexOf(ctx.s, 5, 4)]).toBeCloseTo((base[hexOf(ctx.s, 5, 4)] ?? 0) + 0.5);
    expect(f[hexOf(ctx.s, 0, 0)]).toBe(base[hexOf(ctx.s, 0, 0)]);
    // River stays impassable.
    expect(f[hexOf(ctx.s, 0, 7)]).toBe(Infinity);
    expect(planner.laneTraffic[hexOf(ctx.s, 5, 3)]).toBe(2);
  });

  it('a wave sharing a sector splits across both fords; without spread it does not', () => {
    const wave: EnemySpec[] = [
      { kind: 'infantry', at: [5, 0] },
      { kind: 'infantry', at: [5, 0] },
      { kind: 'infantry', at: [5, 1] },
      { kind: 'infantry', at: [5, 1] },
    ];
    const fordsUsed = (rules?: Rules): Set<HexIndex> => {
      let ctx = ctxFor({ enemies: wave }, rules);
      const fords = new Set<HexIndex>();
      for (let turn = 0; turn < 14; turn++) {
        moveEnemies(ctx);
        for (const e of ctx.s.enemies) {
          if (ctx.s.map.terrain[e.hex] === 'ford') fords.add(e.hex);
        }
        const next = createCtx(ctx.s, NEVER);
        ctx = rules ? { ...next, rules } : next;
      }
      return fords;
    };
    expect(fordsUsed().size).toBe(2);
    expect(fordsUsed(noSpread).size).toBe(1);
  });

  it("an enemy's own route never counts against it (only earlier movers count)", () => {
    const ctx = ctxFor({ enemies: [{ kind: 'infantry', at: [5, 1] }] });
    const planner = new MovePlanner(ctx);
    const from = hexOf(ctx.s, 5, 1);
    const target = { hex: ctx.s.map.warehouse, stopWithin: 0 };
    const before = planner.plannedRoute('infantry', from, target);
    // Moving the single enemy uses exactly the untrafficked route.
    moveEnemies(ctx);
    expect(ctx.s.enemies[0]?.hex).toBe(before[0]);
  });

  it('pinned enemies plan no route and add no traffic', () => {
    const ctx = createCtx(
      scenario({
        map: twoFordMap(),
        units: [{ kind: 'outpost', at: [5, 2] }],
        enemies: [
          { kind: 'infantry', at: [5, 1] }, // pinned by the outpost
          { kind: 'infantry', at: [5, 0] },
        ],
      }),
      NEVER,
    );
    const alone = createCtx(
      scenario({
        map: twoFordMap(),
        units: [{ kind: 'outpost', at: [5, 2] }],
        enemies: [{ kind: 'infantry', at: [5, 0] }],
      }),
      NEVER,
    );
    moveEnemies(ctx);
    moveEnemies(alone);
    expect(ctx.s.enemies[0]?.hex).toBe(hexOf(ctx.s, 5, 1));
    expect(ctx.s.enemies[1]?.hex).toBe(alone.s.enemies[0]?.hex);
  });

  it('a route stops at the first hex within stopWithin of the goal', () => {
    const ctx = ctxFor({ enemies: [] });
    const planner = new MovePlanner(ctx);
    const goal = hexOf(ctx.s, 5, 5);
    const route = planner.plannedRoute('aa', hexOf(ctx.s, 5, 1), { hex: goal, stopWithin: 1 });
    expect(hexDistance(ctx.grid, route.at(-1) ?? -1, goal)).toBe(1);
    expect(route).not.toContain(goal);
    expect(planner.plannedRoute('aa', hexOf(ctx.s, 5, 4), { hex: goal, stopWithin: 1 })).toEqual(
      [],
    );
  });
});

describe('turn-scoped field caches (DESIGN.md 5.26)', () => {
  it('shares one distance field per goal until traffic or costs change', () => {
    const ctx = ctxFor({ enemies: [] });
    const planner = new MovePlanner(ctx);
    const goal = ctx.s.map.warehouse;
    const a = planner.distanceTo('infantry', goal);
    expect(planner.distanceTo('infantry', goal)).toBe(a);
    expect(planner.costField('infantry')).toBe(planner.costField('infantry'));
    expect(Array.from(a)).toEqual(
      Array.from(
        distanceField(ctx.grid, goal, enemyCostField(ctx.s, ctx.rules, ctx.grid, 'infantry')),
      ),
    );
    planner.addTraffic('infantry', [hexOf(ctx.s, 5, 5)]);
    const b = planner.distanceTo('infantry', goal);
    expect(b).not.toBe(a);
    expect(planner.distanceTo('infantry', goal)).toBe(b);
    planner.addTraffic('infantry', []); // an empty route changes nothing
    expect(planner.distanceTo('infantry', goal)).toBe(b);
    planner.invalidate();
    expect(planner.distanceTo('infantry', goal)).not.toBe(b);
  });

  it('re-plans when a bump reveals an outpost mid-turn', () => {
    // The first raider bumps a hidden outpost on its route and reveals it; the
    // second raider, moving later in the same turn, then avoids its neighbours.
    // Lane spread is off so only the avoid cost can steer the second raider.
    const grid = getGrid(11, 15);
    const probe = scenario({ map: twoFordMap(), enemies: [{ kind: 'raider', at: [5, 2] }] });
    const pctx = createCtx(probe, NEVER);
    const next = new MovePlanner(pctx).nextStep('raider', hexOf(probe, 5, 2), probe.map.warehouse);
    if (next === null) throw new Error('no step');
    const col = next % 11;
    const row = Math.floor(next / 11);
    const ctx: Ctx = {
      ...createCtx(
        scenario({
          map: twoFordMap(),
          units: [{ kind: 'outpost', at: [col, row], holdFire: true }],
          enemies: [
            { kind: 'raider', at: [5, 2] },
            { kind: 'raider', at: [5, 1] },
          ],
        }),
        NEVER,
      ),
      rules: noSpread,
    };
    moveEnemies(ctx);
    expect(ctx.s.units[0]).toMatchObject({ revealed: true });
    const second = ctx.s.enemies[1];
    if (!second) throw new Error('no raider');
    // The second raider took two steps and keeps clear of the revealed outpost.
    expect(hexDistance(grid, second.hex, next)).toBeGreaterThan(1);
  });
});
