import { describe, expect, it } from 'vitest';
import { createCtx } from '../src/core/context.ts';
import { runDetection } from '../src/core/detection.ts';
import { coverage, lastSeenMarkers } from '../src/core/knowledge.ts';
import { BASE_RULES } from '../src/data/index.ts';
import {
  NEVER,
  act,
  eventsOf,
  hexOf,
  justOver,
  justUnder,
  openMap,
  scenario,
  scripted,
  type ScenarioSpec,
} from './helpers/scenario.ts';

/** Runs the detection step on a scenario with a forced random source. */
function detect(spec: ScenarioSpec, random: () => number) {
  const ctx = createCtx(scenario(spec), random);
  runDetection(ctx);
  return ctx;
}

// 11 x 15 open map; warehouse at (5, 13). Enemies far from it unless noted.
const forestAt = (c: number, r: number): string[] => {
  const rows = openMap();
  const row = rows[r] ?? '';
  rows[r] = row.slice(0, c) + 'F' + row.slice(c + 1);
  return rows;
};

describe('ground sensors (outposts and warehouse)', () => {
  it('always spot enemies 1 hex away without rolling', () => {
    const ctx = detect(
      {
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [{ kind: 'infantry', at: [6, 5] }],
      },
      scripted([]),
    );
    expect(ctx.s.enemies[0]?.detected).toBe(true);
  });

  it('also spot when holding fire', () => {
    const ctx = detect(
      {
        units: [{ kind: 'outpost', at: [5, 5], holdFire: true }],
        enemies: [{ kind: 'infantry', at: [6, 5] }],
      },
      scripted([]),
    );
    expect(ctx.s.enemies[0]?.detected).toBe(true);
  });

  it('spot at 2 hexes with 60% on open ground', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [{ kind: 'infantry', at: [7, 5] }],
    };
    expect(detect(spec, scripted([justUnder(0.6)])).s.enemies[0]?.detected).toBe(true);
    expect(detect(spec, scripted([justOver(0.6)])).s.enemies[0]?.detected).toBe(false);
  });

  it('spot at 2 hexes with 30% in forest', () => {
    const spec: ScenarioSpec = {
      map: forestAt(7, 5),
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [{ kind: 'infantry', at: [7, 5] }],
    };
    expect(detect(spec, scripted([justUnder(0.3)])).s.enemies[0]?.detected).toBe(true);
    expect(detect(spec, scripted([justOver(0.3)])).s.enemies[0]?.detected).toBe(false);
  });

  it('multiply the 2-hex chance by 0.6 when an EW truck is within 3 hexes', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'outpost', at: [5, 5] }],
      enemies: [
        { kind: 'infantry', at: [7, 5] },
        { kind: 'ew', at: [9, 3] },
      ],
    };
    // The EW truck is 3 hexes from the target and out of every sensor's range.
    expect(detect(spec, scripted([justUnder(0.36)])).s.enemies[0]?.detected).toBe(true);
    expect(detect(spec, scripted([justOver(0.36)])).s.enemies[0]?.detected).toBe(false);
  });

  it('do not jam the sure 1-hex spot', () => {
    const ctx = detect(
      {
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [
          { kind: 'infantry', at: [6, 5] },
          { kind: 'ew', at: [7, 4] },
        ],
      },
      NEVER,
    );
    expect(ctx.s.enemies[0]?.detected).toBe(true);
  });

  it('include the warehouse', () => {
    const ctx = detect({ enemies: [{ kind: 'infantry', at: [5, 12] }] }, scripted([]));
    expect(ctx.s.enemies[0]?.detected).toBe(true);
    const far = detect(
      { enemies: [{ kind: 'infantry', at: [5, 11] }] },
      scripted([justUnder(0.6)]),
    );
    expect(far.s.enemies[0]?.detected).toBe(true);
  });

  it('do not see beyond 2 hexes', () => {
    const ctx = detect(
      {
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [{ kind: 'infantry', at: [8, 5] }],
      },
      scripted([]),
    );
    expect(ctx.s.enemies[0]?.detected).toBe(false);
  });
});

describe('UAV detection', () => {
  const flying = (center: [number, number], s = scenario()) => ({
    status: 'flying' as const,
    center: hexOf(s, center[0], center[1]),
    turnsLeft: 6,
  });

  it.each([
    ['field', '.', 0.9],
    ['forest', 'F', 0.4],
    ['ruins', 'R', 0.6],
    ['village', 'V', 0.75],
    ['ford', '=', 0.9],
  ])('rolls the terrain chance on %s', (_name, ch, chance) => {
    const rows = openMap();
    rows[3] = `...${ch}.......`;
    const spec: ScenarioSpec = {
      map: rows,
      units: [{ kind: 'recon', at: [5, 9], uav: flying([4, 3]) }],
      enemies: [{ kind: 'infantry', at: [3, 3] }],
    };
    expect(detect(spec, scripted([justUnder(chance)])).s.enemies[0]?.detected).toBe(true);
    expect(detect(spec, scripted([justOver(chance)])).s.enemies[0]?.detected).toBe(false);
  });

  it('is multiplied by 0.6 under jamming', () => {
    const spec: ScenarioSpec = {
      units: [{ kind: 'recon', at: [5, 9], uav: flying([4, 3]) }],
      enemies: [
        { kind: 'infantry', at: [3, 3] },
        { kind: 'ew', at: [1, 1] },
      ],
    };
    const ok = detect(spec, scripted([justUnder(0.54), justOver(0.54)]));
    expect(ok.s.enemies[0]?.detected).toBe(true);
    const fail = detect(spec, scripted([justOver(0.54), justOver(0.54)]));
    expect(fail.s.enemies[0]?.detected).toBe(false);
  });

  it('covers the loiter radius (2) only', () => {
    const ctx = detect(
      {
        units: [{ kind: 'recon', at: [5, 9], uav: flying([4, 3]) }],
        enemies: [{ kind: 'infantry', at: [7, 3] }],
      },
      scripted([]),
    );
    expect(ctx.s.enemies[0]?.detected).toBe(false);
  });

  it('placing a launch or re-task order rolls nothing: no immediate scan (DESIGN.md 6.3)', () => {
    const s = scenario({
      units: [
        { kind: 'recon', at: [5, 9] },
        { kind: 'recon', at: [6, 9], uav: flying([6, 9]) },
      ],
      enemies: [{ kind: 'infantry', at: [5, 5] }],
    });
    // scripted([]) throws on any roll.
    const l = act(s, { type: 'launchUav', unitId: 1, hex: hexOf(s, 5, 5) }, scripted([]));
    const r = act(l.state, { type: 'retaskUav', unitId: 2, hex: hexOf(s, 5, 4) }, scripted([]));
    expect(r.state.enemies[0]?.detected).toBe(false);
    expect(eventsOf([...l.events, ...r.events], 'enemySpotted')).toEqual([]);
  });
});

describe('detection step', () => {
  it('loses an enemy unit outside the range of every sensor, without a roll', () => {
    const ctx = detect(
      { enemies: [{ kind: 'infantry', at: [3, 3], detected: true }] },
      scripted([]),
    );
    expect(ctx.s.enemies[0]?.detected).toBe(false);
    expect(ctx.s.enemies[0]?.lastSeenTurn).toBe(1);
  });

  it.each([
    ['field', '.', 0.975],
    ['forest', 'F', 0.85],
    ['ruins', 'R', 0.9],
    ['village', 'V', 0.9375],
  ])('keeps a watched enemy unit in sight of a UAV on %s (DESIGN.md 6.21)', (_name, ch, chance) => {
    const rows = openMap();
    rows[3] = `...${ch}.......`;
    const spec: ScenarioSpec = {
      map: rows,
      units: [
        {
          kind: 'recon',
          at: [5, 9],
          uav: { status: 'flying', center: hexOf(scenario(), 4, 3), turnsLeft: 6 },
        },
      ],
      enemies: [{ kind: 'infantry', at: [3, 3], detected: true }],
    };
    const kept = detect(spec, scripted([justUnder(chance)]));
    expect(kept.s.enemies[0]?.detected).toBe(true);
    expect(eventsOf(kept.events, 'enemySpotted')).toEqual([]);
    expect(detect(spec, scripted([justOver(chance)])).s.enemies[0]?.detected).toBe(false);
  });

  it('keeps a watched enemy unit 2 hexes from an outpost, less surely when jammed', () => {
    const watched = { kind: 'infantry', at: [7, 5], detected: true } as const;
    const outpost = { kind: 'outpost', at: [5, 5] } as const;
    const open: ScenarioSpec = { units: [outpost], enemies: [watched] };
    expect(detect(open, scripted([justUnder(0.9)])).s.enemies[0]?.detected).toBe(true);
    expect(detect(open, scripted([justOver(0.9)])).s.enemies[0]?.detected).toBe(false);
    const jammed: ScenarioSpec = {
      units: [outpost],
      enemies: [watched, { kind: 'ew', at: [9, 3] }],
    };
    expect(detect(jammed, scripted([justUnder(0.84)])).s.enemies[0]?.detected).toBe(true);
    expect(detect(jammed, scripted([justOver(0.84)])).s.enemies[0]?.detected).toBe(false);
  });

  it('records the sighting and emits enemySpotted only when newly detected', () => {
    const ctx = detect(
      {
        turn: 4,
        units: [{ kind: 'outpost', at: [5, 5] }],
        enemies: [
          { kind: 'infantry', at: [6, 5] },
          { kind: 'raider', at: [4, 5], detected: true },
        ],
      },
      NEVER,
    );
    expect(ctx.s.enemies.map((e) => [e.detected, e.lastSeenTurn])).toEqual([
      [true, 4],
      [true, 4],
    ]);
    // Ids: outpost 1, truck 2, enemies 3 and 4.
    expect(eventsOf(ctx.events, 'enemySpotted').map((e) => e.enemyId)).toEqual([3]);
  });
});

describe('last-seen markers', () => {
  it('show undetected enemies for 2 turns at the last known hex', () => {
    const base = {
      enemies: [
        {
          kind: 'infantry' as const,
          at: [1, 1] as const,
          lastSeen: { at: [2, 2] as const, turn: 3 },
        },
      ],
    };
    const at = (turn: number) => lastSeenMarkers(scenario({ ...base, turn }), BASE_RULES);
    const s = scenario(base);
    expect(at(3)).toEqual([]);
    expect(at(4)).toEqual([{ hex: hexOf(s, 2, 2), enemyKind: 'infantry', age: 1 }]);
    expect(at(5)).toEqual([{ hex: hexOf(s, 2, 2), enemyKind: 'infantry', age: 2 }]);
    expect(at(6)).toEqual([]);
  });

  it('are not shown for detected or never-seen enemies', () => {
    const s = scenario({
      turn: 4,
      enemies: [
        { kind: 'infantry', at: [1, 1], detected: true },
        { kind: 'infantry', at: [2, 1] },
      ],
    });
    expect(lastSeenMarkers(s, BASE_RULES)).toEqual([]);
  });
});

describe('coverage', () => {
  it('marks UAV areas 2, ground-sensor areas 1, the rest 0', () => {
    const s = scenario({
      units: [
        { kind: 'outpost', at: [2, 5] },
        {
          kind: 'recon',
          at: [8, 9],
          uav: { status: 'flying', center: 3 * 11 + 8, turnsLeft: 3 },
        },
      ],
    });
    const c = coverage(s, BASE_RULES, { ...createCtx(s).grid });
    expect(c[hexOf(s, 8, 3)]).toBe(2);
    expect(c[hexOf(s, 8, 5)]).toBe(2);
    expect(c[hexOf(s, 2, 7)]).toBe(1);
    expect(c[hexOf(s, 5, 13)]).toBe(1);
    expect(c[hexOf(s, 0, 0)]).toBe(0);
  });
});
