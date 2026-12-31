/**
 * The client's game controller (src/client/controller.ts): modes, selection,
 * dispatching through the engine, notices from reject reasons and the
 * autosave round trip. Runs without a DOM.
 */
import { describe, expect, it, vi } from 'vitest';
import { newGame, view, type GameEvent, type UnitView } from '../../src/core/index.ts';
import {
  GameController,
  sameSelection,
  unitMapHex,
  waveReport,
} from '../../src/client/controller.ts';
import { MemoryStore, SAVE_KEY, SaveSlot } from '../../src/client/save.ts';
import { noStrikeText } from '../../src/client/text.ts';
import { WAVES } from '../../src/data/index.ts';
import { scenario, type ScenarioSpec } from '../helpers/scenario.ts';

function fail(): never {
  throw new Error('missing');
}

/** Hex index of (col, row) on the controller's map. */
function at(c: GameController, col: number, row: number): number {
  return row * c.view.width + col;
}

/** A controller over a hand-made scenario (no saving unless a store is given). */
function controllerFor(spec: ScenarioSpec, store: MemoryStore | null = null): GameController {
  return new GameController({ initialState: scenario(spec), store });
}

/** A planning-phase controller over a real generated game. */
function freshGame(store = new MemoryStore()): { c: GameController; store: MemoryStore } {
  const c = new GameController({ store, makeSeed: () => 'unit-test-seed' });
  return { c, store };
}

/** The first hex where the engine allows placing a unit of this kind. */
function firstTarget(c: GameController): number {
  const hex = [...c.targets()][0];
  if (hex === undefined) throw new Error('no target hex');
  return hex;
}

describe('starting', () => {
  it('starts a new game with a fresh seed and saves it', () => {
    const { c, store } = freshGame();
    expect(c.seed).toBe('unit-test-seed');
    expect(c.view.phase).toBe('planning');
    expect(c.log[0]?.text).toBe('New game. Seed unit-test-seed.');
    expect(store.getItem(SAVE_KEY)).not.toBeNull();
  });

  it('uses the seed from the URL when there is no save', () => {
    const c = new GameController({ store: new MemoryStore(), seed: 'from-url' });
    expect(c.seed).toBe('from-url');
  });

  it('works without storage', () => {
    const c = new GameController({ store: null, makeSeed: () => 'no-store' });
    c.beginBuild('outpost');
    expect(c.dispatch({ type: 'place', unit: 'outpost', hex: firstTarget(c) })).toBe(true);
  });

  it('resumes the autosave after every action', () => {
    const { c, store } = freshGame();
    c.beginBuild('outpost');
    c.tapHex(firstTarget(c));
    c.toggleMemory();
    c.dispatch({ type: 'startWave' });
    c.dispatch({ type: 'endTurn' });

    const resumed = new GameController({ store, makeSeed: () => 'other' });
    expect(resumed.view).toEqual(c.view);
    expect(resumed.seed).toBe('unit-test-seed');
    expect(resumed.showMemory).toBe(true);
    expect(resumed.log.map((l) => l.text)).toEqual([...c.log.map((l) => l.text), 'Game resumed.']);
    // The resumed game continues identically.
    c.dispatch({ type: 'endTurn' });
    resumed.dispatch({ type: 'endTurn' });
    expect(resumed.view).toEqual(c.view);
  });

  it('resumes when the URL names the saved seed, else starts that seed', () => {
    const { c, store } = freshGame();
    c.dispatch({ type: 'startWave' });
    expect(new GameController({ store, seed: 'unit-test-seed' }).view.phase).toBe('wave');

    const other = new GameController({ store, seed: 'another-seed' });
    expect(other.seed).toBe('another-seed');
    expect(other.view.phase).toBe('planning');
    // ...and that new game replaced the save.
    expect(new GameController({ store }).seed).toBe('another-seed');
  });

  it.each([
    ['not JSON', '{oops'],
    ['an old envelope', JSON.stringify({ format: 0, game: '{}' })],
    ['a broken game', JSON.stringify({ format: 1, game: '{"version":1}' })],
    ['a number', '42'],
  ])('starts a new game when the save is %s', (_name, text) => {
    const store = new MemoryStore();
    store.setItem(SAVE_KEY, text);
    const c = new GameController({ store, makeSeed: () => 'recovered' });
    expect(c.seed).toBe('recovered');
    expect(c.log[0]).toMatchObject({ text: 'The saved game could not be loaded.', tone: 'bad' });
    expect(new SaveSlot(store).load().kind).toBe('ok');
  });
});

describe('build mode', () => {
  it('highlights legal hexes and places on tap', () => {
    const { c } = freshGame();
    const supply = c.view.supply;
    c.beginBuild('fpv');
    expect(c.mode).toEqual({ kind: 'build', unit: 'fpv' });
    const targets = c.targets();
    const legal = c.legalActions().filter((a) => a.type === 'place' && a.unit === 'fpv');
    expect(targets.size).toBe(legal.length);
    expect(targets.size).toBeGreaterThan(0);

    const hex = firstTarget(c);
    c.tapHex(hex);
    // A placement order: the unit waits in reserve, bound for the hex (DESIGN.md 6.6).
    const unit = c.view.units.find((u) => u.destination === hex);
    expect(unit).toMatchObject({ kind: 'fpv', deploy: 'reserve' });
    // The type stays armed and no sheet opens: the Orders rail confirms it.
    expect(c.mode).toEqual({ kind: 'build', unit: 'fpv' });
    expect(c.selection).toBeNull();
    expect(c.railNote).toMatchObject({ action: 'place', unitId: unit?.id });
    expect(c.view.supply).toBe(supply - c.view.rules.units.fpv.cost);
    expect(c.log.at(-1)?.text).toBe('FPV spot placed (−8 supply).');
    // A second tap places another; the chip again (or Escape) disarms.
    c.tapHex(firstTarget(c));
    expect(c.view.units.filter((u) => u.kind === 'fpv')).toHaveLength(2);
    c.beginBuild('fpv');
    expect(c.mode.kind).toBe('none');
  });

  it('leaves build mode to select a game unit tapped while armed', () => {
    const { c } = freshGame();
    c.beginBuild('outpost');
    c.tapHex(firstTarget(c));
    const placed = c.view.units[0];
    c.beginBuild('fpv');
    c.tapHex(placed?.destination ?? 0);
    expect(c.mode.kind).toBe('none');
    expect(c.selection).toEqual({ kind: 'unit', id: placed?.id });
  });

  it('disarms the type when nothing more can be placed', () => {
    const c = controllerFor({ phase: 'planning', supply: 16 });
    c.beginBuild('fpv');
    c.tapHex(firstTarget(c));
    expect(c.mode.kind).toBe('build');
    c.tapHex(firstTarget(c));
    // 0 supply left: no third FPV spot.
    expect(c.mode.kind).toBe('none');
  });

  it('explains an illegal tap and stays in build mode', () => {
    const { c } = freshGame();
    c.beginBuild('outpost');
    const listener = vi.fn();
    c.onChange(listener);
    c.tapHex(at(c, 5, 0)); // row 0 is never buildable
    expect(c.mode.kind).toBe('build');
    expect(c.notice?.text).toBe('You can’t build there. Use a highlighted hex.');
    expect(listener).toHaveBeenCalled();
  });

  it('toggles off with the same button, Escape or Cancel', () => {
    const { c } = freshGame();
    c.beginBuild('recon');
    c.beginBuild('recon');
    expect(c.mode.kind).toBe('none');
    c.beginBuild('recon');
    c.beginBuild('fpv');
    expect(c.mode).toEqual({ kind: 'build', unit: 'fpv' });
    c.escape();
    expect(c.mode.kind).toBe('none');
    expect(c.cancelMode()).toBe(false);
  });

  it('says why a unit cannot be built', () => {
    const poor = controllerFor({ phase: 'planning', supply: 5 });
    poor.beginBuild('recon');
    expect(poor.mode.kind).toBe('none');
    expect(poor.notice?.text).toBe('Not enough supply (needs 10).');
  });

  it('buys during a wave: the type stays armed until the turn ends (DESIGN.md 6.31)', () => {
    const c = controllerFor({ supply: 30, queue: [{ kind: 'infantry', sector: 'N' }] });
    c.togglePanel('units');
    c.beginBuild('outpost');
    c.tapHex(at(c, 5, 10));
    expect(c.view.units[0]).toMatchObject({ deploy: 'reserve', destination: at(c, 5, 10) });
    expect(c.placed).toMatchObject({ kind: 'outpost', hex: at(c, 5, 10) });
    expect(c.panel).toBe('units');
    expect(c.mode).toEqual({ kind: 'build', unit: 'outpost' });
    c.dispatch({ type: 'endTurn' });
    expect(c.mode.kind).toBe('none');
    expect(c.panel).toBe('none');
    expect(c.placed).toBeNull();
  });

  it('undoes a unit bought during a wave', () => {
    const c = controllerFor({ supply: 30, queue: [{ kind: 'infantry', sector: 'N' }] });
    c.togglePanel('units');
    c.beginBuild('outpost');
    c.tapHex(at(c, 5, 10));
    expect(c.view.supply).toBeLessThan(30);
    c.undo();
    expect(c.view.units).toEqual([]);
    expect(c.view.supply).toBe(30);
  });

  it('leaves build mode when the wave starts', () => {
    const { c } = freshGame();
    c.beginBuild('outpost');
    c.dispatch({ type: 'startWave' });
    expect(c.mode.kind).toBe('none');
  });
});

describe('deployment orders (DESIGN.md 6.6)', () => {
  it('a planned unit is shown and selected on its planned hex', () => {
    const c = controllerFor({
      phase: 'planning',
      units: [{ kind: 'outpost', at: [5, 7], deploy: 'reserve', to: [5, 7] }],
    });
    expect(unitMapHex(c.view.units[0] ?? fail())).toBe(at(c, 5, 7));
    c.tapHex(at(c, 5, 7));
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
  });

  it('move mode highlights the free hexes and orders the unit on tap', () => {
    const c = controllerFor({ phase: 'planning', units: [{ kind: 'outpost', at: [5, 7] }] });
    c.beginMove(1);
    expect(c.mode).toEqual({ kind: 'move', unitId: 1 });
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    expect(c.targets().size).toBe(c.view.buildable.length);
    expect(c.targets().has(at(c, 5, 7))).toBe(false);
    c.tapHex(at(c, 3, 8));
    expect(c.mode.kind).toBe('none');
    expect(c.view.units[0]?.destination).toBe(at(c, 3, 8));
    expect(c.view.units[0]?.route?.at(-1)).toBe(at(c, 3, 8));
    expect(c.log.at(-1)?.text).toBe('Outpost 1 ordered to move.');
  });

  it('move mode toggles off and explains why a unit cannot move', () => {
    const c = controllerFor({ phase: 'planning', units: [{ kind: 'outpost', at: [5, 7] }] });
    c.beginMove(1);
    c.beginMove(1);
    expect(c.mode.kind).toBe('none');
    const digging = controllerFor({
      units: [{ kind: 'outpost', at: [5, 7], deploy: 'diggingIn' }],
    });
    digging.beginMove(1);
    expect(digging.mode.kind).toBe('none');
    expect(digging.notice?.text).toMatch(/^Not ready/);
  });

  it('a move during a wave closes the sheet and says when the unit is ready (DESIGN.md 6.31)', () => {
    const c = controllerFor({ units: [{ kind: 'outpost', at: [5, 9] }] });
    c.beginMove(1);
    c.tapHex(at(c, 5, 10));
    expect(c.selection).toBeNull();
    // Turn 1: it packs up in turn 2, travels in turn 3 and is ready in turn 4.
    expect(c.notice).toMatchObject({ text: 'Outpost 1 will move · ready T4', tone: 'neutral' });
  });

  it('leaves move mode when the wave starts', () => {
    const c = controllerFor({
      phase: 'planning',
      queue: [{ kind: 'infantry', sector: 'N' }],
      units: [{ kind: 'outpost', at: [5, 7] }],
    });
    c.beginMove(1);
    c.dispatch({ type: 'startWave' });
    expect(c.mode.kind).toBe('none');
  });
});

describe('selection', () => {
  const stacked: ScenarioSpec = {
    units: [{ kind: 'outpost', at: [5, 7] }],
    enemies: [
      { kind: 'infantry', at: [5, 6], detected: true },
      { kind: 'raider', at: [5, 6], detected: true },
      { kind: 'infantry', at: [2, 3] },
    ],
  };

  it('cycles through everything on a stacked hex', () => {
    const c = controllerFor(stacked);
    const ids = c.view.enemies.filter((e) => e.hex === at(c, 5, 6)).map((e) => e.id);
    expect(ids).toHaveLength(2);
    c.tapHex(at(c, 5, 6));
    expect(c.selection).toEqual({ kind: 'enemy', id: ids[0] });
    c.tapHex(at(c, 5, 6));
    expect(c.selection).toEqual({ kind: 'enemy', id: ids[1] });
    c.tapHex(at(c, 5, 6));
    expect(c.selection).toEqual({ kind: 'enemy', id: ids[0] });
  });

  it('selects units, the warehouse and empty hexes', () => {
    const c = controllerFor(stacked);
    c.tapHex(at(c, 5, 7));
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    c.tapHex(c.view.warehouse);
    expect(c.selection).toEqual({ kind: 'warehouse' });
    // A hidden enemy is never selectable: the hex looks empty, so a tap shows
    // the terrain pill instead of a sheet.
    c.tapHex(at(c, 2, 3));
    expect(c.selection).toBeNull();
    expect(c.pill).toBe(at(c, 2, 3));
    // Its Details chevron opens the terrain sheet.
    c.pillDetails();
    expect(c.selection).toEqual({ kind: 'hex', hex: at(c, 2, 3) });
    expect(c.pill).toBeNull();
    c.escape();
    expect(c.selection).toBeNull();
    // Tapping the same terrain twice hides the pill; Escape does too.
    c.tapHex(at(c, 2, 3));
    c.tapHex(at(c, 2, 3));
    expect(c.pill).toBeNull();
    c.tapHex(at(c, 2, 3));
    c.escape();
    expect(c.pill).toBeNull();
    // Any other tap closes it.
    c.tapHex(at(c, 2, 3));
    c.tapHex(at(c, 5, 7));
    expect(c.pill).toBeNull();
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
  });

  it('lists the recon wings whose UAV watches a hex (the pill observer chips)', () => {
    const w = scenario().map.width;
    const c = controllerFor({
      units: [
        { kind: 'recon', at: [3, 12], uav: { status: 'flying', center: 6 * w + 3, turnsLeft: 2 } },
        { kind: 'recon', at: [6, 12], uav: { status: 'flying', center: 6 * w + 5, turnsLeft: 5 } },
        { kind: 'recon', at: [8, 12] },
      ],
    });
    expect(c.observersAt(at(c, 4, 6))).toEqual([
      { unitId: 1, turnsLeft: 2 },
      { unitId: 2, turnsLeft: 5 },
    ]);
    expect(c.observersAt(at(c, 7, 6))).toEqual([{ unitId: 2, turnsLeft: 5 }]);
    expect(c.observersAt(at(c, 9, 1))).toEqual([]);
  });

  it('selects a truck on the road', () => {
    const c = controllerFor({
      units: [{ kind: 'fpv', at: [5, 9] }],
      trucks: [{ at: [5, 11], target: [5, 9], cargo: 2 }],
    });
    const truck = c.view.trucks[0];
    c.tapHex(at(c, 5, 11));
    expect(c.selection).toEqual({ kind: 'truck', id: truck?.id });
  });

  it('drops the selection when its unit is gone', () => {
    const c = controllerFor({
      phase: 'planning',
      units: [{ kind: 'outpost', at: [5, 7], deploy: 'reserve', to: [5, 7] }],
    });
    c.select({ kind: 'unit', id: 1 });
    expect(c.dispatch({ type: 'cancelUnitOrder', unitId: 1 })).toBe(true);
    expect(c.selection).toBeNull();
  });

  it('compares selections', () => {
    expect(sameSelection({ kind: 'unit', id: 1 }, { kind: 'unit', id: 1 })).toBe(true);
    expect(sameSelection({ kind: 'unit', id: 1 }, { kind: 'enemy', id: 1 })).toBe(false);
    expect(sameSelection({ kind: 'hex', hex: 3 }, { kind: 'hex', hex: 4 })).toBe(false);
    expect(sameSelection({ kind: 'warehouse' }, { kind: 'warehouse' })).toBe(true);
    expect(sameSelection({ kind: 'mine', hex: 3 }, { kind: 'mine', hex: 3 })).toBe(true);
    expect(sameSelection({ kind: 'mine', hex: 3 }, { kind: 'hex', hex: 3 })).toBe(false);
    expect(sameSelection(null, null)).toBe(true);
    expect(sameSelection(null, { kind: 'warehouse' })).toBe(false);
  });
});

describe('mines (DESIGN.md 5.28)', () => {
  const spec: ScenarioSpec = {
    units: [
      { kind: 'fpv', at: [5, 9] },
      { kind: 'fpv', at: [5, 14] },
    ],
    enemies: [{ kind: 'sapper', at: [5, 7], detected: true }],
    mines: [{ at: [5, 7], revealed: true }, { at: [2, 3] }],
  };

  it('targets a revealed mine after the enemies on its hex, never a hidden one', () => {
    const c = controllerFor(spec);
    const sapper = c.view.enemies[0];
    // The target panel opens with the spot in reach previewed; tapping the
    // hex again moves on to the next target there (DESIGN.md 6.9).
    c.tapHex(at(c, 5, 7));
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    expect(c.target).toEqual({ kind: 'enemy', id: sapper?.id });
    c.tapHex(at(c, 5, 7));
    expect(c.target).toEqual({ kind: 'mine', hex: at(c, 5, 7) });
    c.tapHex(at(c, 5, 7));
    expect(c.target).toEqual({ kind: 'enemy', id: sapper?.id });
    c.tapHex(at(c, 2, 3));
    expect(c.pill).toBe(at(c, 2, 3));
    // Out of a wave nothing can strike: the mine alone is selected.
    const quiet = controllerFor({ ...spec, phase: 'planning' });
    quiet.select({ kind: 'mine', hex: at(quiet, 5, 7) });
    expect(quiet.selection).toEqual({ kind: 'mine', hex: at(quiet, 5, 7) });
  });

  it('strikes a mine from the chosen spot, then explains a second launch', () => {
    const c = controllerFor(spec);
    const hex = at(c, 5, 7);
    expect(c.view.mines[0]?.strikers).toEqual([1]);
    const events: GameEvent[][] = [];
    c.onEvents((evs) => events.push([...evs]));
    expect(c.strikeMine(1, hex)).toBe(true);
    expect(events[0]?.[0]).toMatchObject({ type: 'mineStrike', unitId: 1, hex });
    expect(c.log.at(-1)?.text).toMatch(/^FPV 1 (cleared the mine|missed the mine)/);
    if (c.view.mines.some((m) => m.hex === hex)) {
      expect(c.strikeMine(1, hex)).toBe(false);
      expect(c.notice?.text).toBe('This FPV spot already launched this turn.');
    }
    expect(c.strikeMine(2, hex)).toBe(false);
  });

  it('a tap on a hex with an enemy and a mine chooses the enemy first; STRIKE confirms', () => {
    const c = controllerFor(spec);
    c.select({ kind: 'unit', id: 1 });
    const events: GameEvent[][] = [];
    c.onEvents((evs) => events.push([...evs]));
    c.tapHex(at(c, 5, 7));
    expect(events).toHaveLength(0);
    expect(c.target).toEqual({ kind: 'enemy', id: c.view.enemies[0]?.id });
    expect(c.confirmStrike()).toBe(true);
    expect(events[0]?.[0]).toMatchObject({ type: 'strike', unitId: 1 });
  });

  it('refuses hidden or missing mines without revealing them', () => {
    const c = controllerFor(spec);
    expect(c.strikeMine(1, at(c, 2, 3))).toBe(false);
    expect(c.notice?.text).toBe('No known mine there.');
    expect(c.strikeMine(1, at(c, 9, 9))).toBe(false);
    expect(c.notice?.text).toBe('No known mine there.');
  });

  it('explains why no spot can strike a mine', () => {
    const c = controllerFor({
      ...spec,
      units: [
        { kind: 'fpv', at: [5, 9], launches: 1 },
        { kind: 'fpv', at: [5, 14] },
      ],
    });
    const hex = at(c, 5, 7);
    expect(c.view.mines[0]?.strikers).toEqual([]);
    expect(c.mineStrikeReasons(hex)).toEqual(['alreadyLaunched', 'outOfRange']);
    expect(noStrikeText(c.mineStrikeReasons(hex), c.view.rules)).toBe(
      'No FPV spot can strike now: 1 spot already launched this turn, 1 spot out of range.',
    );
    expect(c.strikeTargets(1)).toEqual([]);
  });

  it('toggles the Sapper risk overlay', () => {
    const c = controllerFor(spec);
    const changed = vi.fn();
    c.onChange(changed);
    expect(c.showSapperRisk).toBe(false);
    c.toggleSapperRisk();
    expect(c.showSapperRisk).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    c.toggleSapperRisk();
    expect(c.showSapperRisk).toBe(false);
  });
});

describe('UAV orders on the map', () => {
  const spec: ScenarioSpec = {
    units: [
      { kind: 'recon', at: [5, 11], uav: { status: 'flying', center: 7 * 11 + 5, turnsLeft: 4 } },
      { kind: 'fpv', at: [4, 11] },
    ],
    // A distant enemy keeps the wave going.
    enemies: [{ kind: 'infantry', at: [0, 1] }],
  };
  const wingOf = (c: GameController): Extract<UnitView, { kind: 'recon' }> => {
    const u = c.view.units[0];
    if (u?.kind !== 'recon') throw new Error('no wing');
    return u;
  };

  it('Go to spot sends the UAV where the player taps, at End turn (DESIGN.md 6.3)', () => {
    const c = controllerFor(spec);
    c.beginAim(1);
    expect(c.mode).toEqual({ kind: 'aim', unitId: 1 });
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    const legal = c.legalActions().filter((a) => a.type === 'retaskUav');
    expect(c.targets().size).toBe(legal.length);

    c.tapHex(at(c, 5, 6));
    expect(c.mode.kind).toBe('none');
    expect(wingOf(c).order).toEqual({ kind: 'retask', hex: at(c, 5, 6) });
    expect(c.log.at(-1)?.text).toBe('Wing 1 will move its UAV at End turn (planned).');
    // Nothing more to do here: the wing's sheet closes. Undo opens it again.
    expect(c.selection).toBeNull();
    c.undo();
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    c.beginAim(1);
    c.tapHex(at(c, 5, 6));

    // The plan can be changed: aiming again excludes the planned hex.
    c.beginAim(1);
    expect(c.targets().has(at(c, 5, 6))).toBe(false);
    c.tapHex(at(c, 4, 6));
    expect(wingOf(c).order).toEqual({ kind: 'retask', hex: at(c, 4, 6) });
    c.dispatch({ type: 'endTurn' });
    expect(wingOf(c).uav).toMatchObject({ status: 'flying', center: at(c, 4, 6) });
  });

  it('cancels a planned order', () => {
    const c = controllerFor(spec);
    c.beginAim(1);
    c.tapHex(at(c, 5, 6));
    expect(c.dispatch({ type: 'cancelUavOrder', unitId: 1 })).toBe(true);
    expect(wingOf(c).order).toBeNull();
    expect(c.log.at(-1)?.text).toBe('UAV order of Wing 1 cancelled.');
    expect(c.dispatch({ type: 'cancelUavOrder', unitId: 1 })).toBe(false);
    expect(c.notice?.text).toBe('No UAV order to cancel.');
  });

  it('explains taps out of range and keeps the mode', () => {
    const c = controllerFor(spec);
    c.beginAim(1);
    c.tapHex(at(c, 5, 0));
    expect(c.mode.kind).toBe('aim');
    expect(c.notice?.text).toBe('Too far: the UAV must circle within 6 hexes of its wing.');
    c.beginPlan(1);
    c.tapHex(at(c, 5, 0));
    expect(c.mode.kind).toBe('plan');
    expect(c.notice?.text).toBe('Too far: mission points must be within 6 hexes of the wing.');
  });

  it('refuses units without a UAV', () => {
    const c = controllerFor(spec);
    for (const begin of [
      (id: number) => {
        c.beginAim(id);
      },
      (id: number) => {
        c.beginPlan(id);
      },
    ]) {
      begin(2);
      expect(c.notice?.text).toBe('That unit cannot do this.');
      begin(99);
      expect(c.notice?.text).toBe('That unit no longer exists.');
      expect(c.mode.kind).toBe('none');
    }
  });

  it('plans a mission point by point; tapping a point removes it (DESIGN.md 6.15)', () => {
    const c = controllerFor(spec);
    c.beginPlan(1);
    expect(c.mode).toEqual({ kind: 'plan', unitId: 1 });
    expect(c.canUndo).toBe(false);
    c.tapHex(at(c, 5, 6));
    c.tapHex(at(c, 3, 8));
    expect(c.mode.kind).toBe('plan');
    expect(wingOf(c).mission).toEqual([at(c, 5, 6), at(c, 3, 8)]);
    c.tapHex(at(c, 5, 6));
    expect(wingOf(c).mission).toEqual([at(c, 3, 8)]);
  });

  it('Undo in plan mode takes back only this session’s points and keeps the mode', () => {
    const c = controllerFor(spec);
    c.dispatch({ type: 'toggleHoldConvoy' });
    c.beginPlan(1);
    expect(c.undo()).toBe(false);
    expect(c.view.holdConvoy).toBe(true);
    c.tapHex(at(c, 5, 6));
    c.tapHex(at(c, 3, 8));
    expect(c.undo()).toBe(true);
    expect(wingOf(c).mission).toEqual([at(c, 5, 6)]);
    expect(c.mode.kind).toBe('plan');
    c.undo();
    expect(wingOf(c).mission).toEqual([]);
    expect(c.canUndo).toBe(false);
    c.cancelMode();
    expect(c.canUndo).toBe(true);
    c.undo();
    expect(c.view.holdConvoy).toBe(false);
  });
});

describe('notice popups (DESIGN.md 6.9)', () => {
  /** An outbound truck next to the warehouse, in the way of an infantry unit. */
  const doomed: ScenarioSpec = {
    units: [{ kind: 'fpv', at: [1, 8], stock: 0 }],
    trucks: [{ at: [5, 12], target: [1, 8], cargo: 2 }],
    enemies: [{ kind: 'infantry', at: [5, 11] }],
    supply: 0,
  };

  it('a lost truck opens one notice after the turn; OK closes it', () => {
    const c = controllerFor(doomed);
    expect(c.alert).toBeNull();
    c.dispatch({ type: 'endTurn' });
    expect(c.alert).toMatchObject({ title: 'Losses this turn', tone: 'loss' });
    expect(c.alert?.lines).toEqual(['Truck 1 (overrun).']);
    expect(c.dismissAlert()).toBe(true);
    expect(c.alert).toBeNull();
    expect(c.dismissAlert()).toBe(false);
  });

  it('"Pause on alerts" off: no notices (a saved preference)', () => {
    const store = new MemoryStore();
    const c = controllerFor(doomed, store);
    expect(c.pauseOnAlerts).toBe(true);
    c.togglePauseOnAlerts();
    c.dispatch({ type: 'endTurn' });
    expect(c.alert).toBeNull();
    expect(new GameController({ store }).pauseOnAlerts).toBe(false);
  });
});

describe('strikes and dispatch', () => {
  /** Two FPV spots in range of one armor, plus a revealed mine in range of spot 2 only. */
  const twoSpots: ScenarioSpec = {
    units: [
      { kind: 'fpv', at: [5, 9] },
      { kind: 'fpv', at: [6, 9] },
    ],
    enemies: [{ kind: 'armor', at: [5, 6], detected: true }],
    mines: [{ at: [9, 7], revealed: true }],
  };

  it('unit-first: select an FPV spot, tap a target to choose it, STRIKE strikes from THAT spot', () => {
    const c = controllerFor(twoSpots);
    const enemy = c.view.enemies[0];
    if (!enemy) throw new Error('enemy not visible');
    expect(enemy.strikers).toEqual([1, 2]);
    const events: GameEvent[][] = [];
    c.onEvents((evs) => events.push([...evs]));

    c.select({ kind: 'unit', id: 2 });
    c.tapHex(enemy.hex);
    expect(events).toHaveLength(0);
    expect(c.chosenStrike()).toMatchObject({ unitId: 2, target: { kind: 'enemy', id: enemy.id } });
    expect(c.confirmStrike()).toBe(true);
    expect(events[0]?.[0]).toMatchObject({ type: 'strike', unitId: 2, enemyId: enemy.id });
    expect(c.log.at(-1)?.text).toMatch(/^FPV 2 (hit|missed)/);
    // The armor survives one drone: the panel stays open with the next spot.
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    expect(c.target).toEqual({ kind: 'enemy', id: enemy.id });
    expect(c.confirmStrike()).toBe(true);
    expect(events[1]?.[0]).toMatchObject({ type: 'strike', unitId: 1, enemyId: enemy.id });
    // No spot left this turn: the target stays selected on its own.
    if (c.view.enemies.some((e) => e.id === enemy.id)) {
      expect(c.selection).toEqual({ kind: 'enemy', id: enemy.id });
      expect(c.target).toBeNull();
      c.tapHex(enemy.hex);
      expect(events).toHaveLength(2);
      expect(c.selection).toEqual({ kind: 'enemy', id: enemy.id });
    }
  });

  it('selecting an enemy previews the best spot (hit chance, then drones), without striking', () => {
    const c = controllerFor({
      ...twoSpots,
      units: [
        { kind: 'fpv', at: [5, 9], stock: 1 },
        { kind: 'fpv', at: [6, 9], stock: 3 },
      ],
    });
    const events = vi.fn();
    c.onEvents(events);
    const enemy = c.view.enemies[0];
    if (!enemy) throw new Error('enemy not visible');
    expect(enemy.strikerChances).toEqual([0.75, 0.75]);
    c.tapHex(enemy.hex);
    expect(c.selection).toEqual({ kind: 'unit', id: 2 });
    expect(c.target).toEqual({ kind: 'enemy', id: enemy.id });
    expect(events).not.toHaveBeenCalled();
  });

  it('a destroyed target closes the panel', () => {
    const c = controllerFor({
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'fpv', at: [6, 9] },
      ],
      enemies: [{ kind: 'infantry', at: [5, 6], detected: true, hp: 1 }],
      queue: [{ kind: 'infantry', sector: 'N' }],
    });
    const enemy = c.view.enemies[0];
    if (!enemy) throw new Error('enemy not visible');
    c.select({ kind: 'enemy', id: enemy.id });
    for (let i = 0; i < 2 && c.view.enemies.length > 0; i++) c.confirmStrike();
    if (c.view.enemies.length === 0) {
      expect(c.selection).toBeNull();
      expect(c.target).toBeNull();
    }
  });

  it("lists a spot's targets (enemies, then mines) with its own odds", () => {
    const c = controllerFor(twoSpots);
    const enemy = c.view.enemies[0];
    if (!enemy) throw new Error('enemy not visible');
    expect(c.strikeTargets(1)).toEqual([
      { kind: 'enemy', id: enemy.id, hex: enemy.hex, chance: 0.75, jammed: false },
    ]);
    expect(c.strikeTargets(2)).toEqual([
      { kind: 'enemy', id: enemy.id, hex: enemy.hex, chance: 0.75, jammed: false },
      { kind: 'mine', hex: at(c, 9, 7), chance: 0.75, jammed: false },
    ]);
    // A tap on the mine with spot 2 selected chooses it; STRIKE clears it from spot 2.
    const events: GameEvent[][] = [];
    c.onEvents((evs) => events.push([...evs]));
    c.select({ kind: 'unit', id: 2 });
    c.tapHex(at(c, 9, 7));
    expect(c.target).toEqual({ kind: 'mine', hex: at(c, 9, 7) });
    c.confirmStrike();
    expect(events[0]?.[0]).toMatchObject({ type: 'mineStrike', unitId: 2 });
  });

  it('explains strikes on enemies out of sight', () => {
    const c = controllerFor({ units: [{ kind: 'fpv', at: [5, 9] }] });
    expect(c.strike(1, 77)).toBe(false);
    expect(c.notice?.text).toBe('That enemy is not in sight.');
  });

  it('reports rejected actions as notices without changing the game', () => {
    const { c, store } = freshGame();
    const saved = store.getItem(SAVE_KEY);
    const before = c.view;
    const events = vi.fn();
    c.onEvents(events);
    expect(c.dispatch({ type: 'endTurn' })).toBe(false);
    expect(c.notice).toMatchObject({ text: 'Only possible during a wave.', tone: 'bad' });
    expect(c.view).toBe(before);
    expect(events).not.toHaveBeenCalled();
    expect(store.getItem(SAVE_KEY)).toBe(saved);
    expect(c.reasonText({ type: 'endTurn' })).toBe('Only possible during a wave.');
    expect(c.reasonText({ type: 'startWave' })).toBeNull();
  });

  it('passes only visible events and both views to listeners', () => {
    const { c } = freshGame();
    c.dispatch({ type: 'startWave' });
    const calls: { events: readonly GameEvent[]; turnBefore: number; turnAfter: number }[] = [];
    c.onEvents((events, before, after) => {
      calls.push({ events, turnBefore: before.turn, turnAfter: after.turn });
    });
    c.dispatch({ type: 'endTurn' });
    expect(calls).toHaveLength(1);
    const { events, turnBefore, turnAfter } = calls[0] ?? {
      events: [],
      turnBefore: 0,
      turnAfter: 0,
    };
    expect(turnAfter).toBe(turnBefore + 1);
    const visibleIds = new Set(c.view.enemies.map((e) => e.id));
    for (const e of events) {
      if (e.type === 'enemyMoved' || e.type === 'enemySpawned') {
        expect(visibleIds.has(e.enemyId)).toBe(true);
      }
    }
  });

  it('caches legal actions per state', () => {
    const { c } = freshGame();
    const first = c.legalActions();
    expect(c.legalActions()).toBe(first);
    c.dispatch({ type: 'startWave' });
    expect(c.legalActions()).not.toBe(first);
  });

  it('unsubscribes listeners', () => {
    const { c } = freshGame();
    const fn = vi.fn();
    const off = c.onChange(fn);
    off();
    c.toggleMemory();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('new game and log', () => {
  it('starts over with a fresh seed and clears the UI state', () => {
    const seeds = ['first', 'second'];
    const store = new MemoryStore();
    const c = new GameController({ store, makeSeed: () => seeds.shift() ?? 'later' });
    c.beginBuild('outpost');
    c.tapHex(firstTarget(c));
    const events = vi.fn();
    c.onEvents(events);

    c.newGame();
    expect(c.seed).toBe('second');
    expect(c.view.units).toHaveLength(0);
    expect(c.selection).toBeNull();
    expect(c.mode.kind).toBe('none');
    expect(c.log.map((l) => l.text)[0]).toBe('New game. Seed second.');
    expect(events).toHaveBeenCalledWith([], expect.anything(), c.view);
    expect(new GameController({ store }).seed).toBe('second');

    c.newGame('chosen');
    expect(c.seed).toBe('chosen');
  });

  it('keeps the log bounded with increasing ids', () => {
    const c = new GameController({ store: null, makeSeed: () => 'log', maxLog: 5 });
    c.dispatch({ type: 'startWave' });
    for (let i = 0; i < 6 && c.view.phase === 'wave'; i++) c.dispatch({ type: 'endTurn' });
    expect(c.log.length).toBeLessThanOrEqual(5);
    const ids = c.log.map((l) => l.id);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });

  it('explains things on request', () => {
    const { c } = freshGame();
    const fn = vi.fn();
    c.onChange(fn);
    c.explain('Not enough supply.');
    expect(c.notice).toMatchObject({ text: 'Not enough supply.', tone: 'neutral' });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('clears only the current notice', () => {
    const { c } = freshGame();
    c.dispatch({ type: 'endTurn' });
    const first = c.notice?.id;
    c.dispatch({ type: 'endTurn' });
    const second = c.notice?.id;
    expect(first).toBeDefined();
    expect(second).not.toBe(first);
    c.clearNotice(first ?? -1);
    expect(c.notice?.id).toBe(second);
    c.clearNotice(second ?? -1);
    expect(c.notice).toBeNull();
  });

  it('never exposes the game state', () => {
    const { c } = freshGame();
    const keys = Object.keys(c);
    expect(keys).toEqual([]);
    expect(JSON.stringify(c.view)).not.toContain('"queue"');
    expect(c.view).toEqual(view(newGame('unit-test-seed')));
  });
});

describe('unit numbers, panels and the field log groups', () => {
  it('numbers units and trucks per kind and keeps the numbers across a reload', () => {
    const { c, store } = freshGame();
    c.beginBuild('fpv');
    c.tapHex(firstTarget(c));
    c.beginBuild('outpost');
    c.tapHex(firstTarget(c));
    c.beginBuild('fpv');
    c.tapHex(firstTarget(c));
    const [fpv1, outpost, fpv2] = c.view.units;
    expect(c.name(fpv1?.id ?? 0)).toBe('FPV 1');
    expect(c.name(outpost?.id ?? 0)).toBe('Outpost 1');
    expect(c.name(fpv2?.id ?? 0)).toBe('FPV 2');
    expect(c.name(c.view.trucks[0]?.id ?? 0)).toBe('Truck 1');
    // A cancelled unit's number is not handed out again.
    c.dispatch({ type: 'cancelUnitOrder', unitId: fpv1?.id ?? 0 });
    // FPV spots are still armed.
    c.tapHex(firstTarget(c));
    expect(c.name(c.view.units.at(-1)?.id ?? 0)).toBe('FPV 3');
    const again = new GameController({ store });
    expect(again.name(fpv2?.id ?? 0)).toBe('FPV 2');
    expect(again.name(c.view.units.at(-1)?.id ?? 0)).toBe('FPV 3');
  });

  it('opens one panel at a time; selecting something closes it', () => {
    const c = controllerFor({ units: [{ kind: 'fpv', at: [5, 9] }] });
    c.select({ kind: 'unit', id: 1 });
    c.togglePanel('trucks');
    expect(c.panel).toBe('trucks');
    expect(c.selection).toBeNull();
    c.togglePanel('log');
    expect(c.panel).toBe('log');
    c.togglePanel('log');
    expect(c.panel).toBe('none');
    c.togglePanel('menu');
    c.select({ kind: 'warehouse' });
    expect(c.panel).toBe('none');
    c.togglePanel('wave');
    c.escape();
    expect(c.panel).toBe('none');
  });

  it('groups log lines by wave, turn and side', () => {
    const c = controllerFor({
      units: [{ kind: 'fpv', at: [5, 9] }],
      enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
    });
    c.dispatch({ type: 'togglePriority', unitId: 1 });
    expect(c.log.at(-1)).toMatchObject({ wave: 1, turn: 1, side: 'you' });
    c.dispatch({ type: 'endTurn' });
    expect(c.log.at(-1)).toMatchObject({ wave: 1, turn: 1, side: 'enemy' });
  });

  it('counts only important lines added while the feed is hidden', () => {
    const c = controllerFor({
      units: [{ kind: 'fpv', at: [5, 9] }],
      enemies: [
        { kind: 'infantry', at: [5, 6], detected: true },
        { kind: 'infantry', at: [1, 1] },
      ],
    });
    c.toggleFeed();
    expect(c.feedHidden).toBe(true);
    expect(c.feedUnseen).toBe(0);
    // A toggle confirmation is routine: no count.
    c.dispatch({ type: 'togglePriority', unitId: 1 });
    expect(c.log.at(-1)?.important).toBe(false);
    expect(c.feedUnseen).toBe(0);
    // A strike result is important.
    c.strike(1, c.view.enemies[0]?.id ?? 0);
    expect(c.log.at(-1)?.text).toMatch(/^FPV 1 hit/);
    expect(c.log.at(-1)?.important).toBe(true);
    expect(c.feedUnseen).toBe(1);
    // Viewing the field log counts as seeing them.
    c.togglePanel('log');
    expect(c.feedUnseen).toBe(0);
    c.toggleFeed();
    expect(c.feedUnseen).toBe(0);
  });

  it('remembers the field log "Show all" choice', () => {
    const { c, store } = freshGame();
    expect(c.logShowAll).toBe(false);
    c.toggleLogShowAll();
    expect(c.logShowAll).toBe(true);
    const resumed = new GameController({ store, makeSeed: () => 'other' });
    expect(resumed.logShowAll).toBe(true);
    // "Game resumed" is routine: the feed does not show it.
    expect(resumed.log.at(-1)).toMatchObject({ text: 'Game resumed.', important: false });
  });

  it('previews an action without taking it', () => {
    const c = controllerFor({ phase: 'planning', units: [{ kind: 'outpost', at: [5, 7] }] });
    const after = c.preview({ type: 'returnUnit', unitId: 1 });
    expect(after?.units[0]?.destination).toBe(c.view.warehouse);
    expect(after?.units[0]?.route?.length).toBeGreaterThan(0);
    expect(c.view.units[0]?.destination).toBeNull();
    expect(c.preview({ type: 'returnUnit', unitId: 99 })).toBeNull();
  });
});

describe('undo (docs/UI.md section 6)', () => {
  it('reverts planning orders, the log, the unit numbers and the autosave', () => {
    const { c, store } = freshGame();
    const logLength = c.log.length;
    c.beginBuild('fpv');
    c.tapHex(firstTarget(c));
    expect(c.canUndo).toBe(true);
    expect(c.railNote).not.toBeNull();
    expect(c.undo()).toBe(true);
    expect(c.railNote).toBeNull();
    expect(c.view.units).toHaveLength(0);
    expect(c.view.supply).toBe(30);
    expect(c.log).toHaveLength(logLength);
    expect(c.selection).toBeNull();
    expect(c.canUndo).toBe(false);
    const reloaded = new GameController({ store });
    expect(reloaded.view.units).toHaveLength(0);
    expect(reloaded.log.filter((l) => l.text.startsWith('FPV spot placed'))).toHaveLength(0);
    // The number given to the undone unit is free again.
    c.beginBuild('fpv');
    c.tapHex(firstTarget(c));
    expect(c.name(c.view.units[0]?.id ?? 0)).toBe('FPV 1');
  });

  it('undoes several steps in order', () => {
    const c = controllerFor({ units: [{ kind: 'fpv', at: [5, 9] }] });
    c.dispatch({ type: 'togglePriority', unitId: 1 });
    c.dispatch({ type: 'toggleHoldConvoy' });
    c.dispatch({ type: 'buyTruck' });
    expect(c.view.fleet.onOrder).toBe(1);
    expect(c.view.supply).toBe(24);
    c.undo();
    expect(c.view.fleet.onOrder).toBe(0);
    expect(c.view.supply).toBe(30);
    expect(c.view.holdConvoy).toBe(true);
    c.undo();
    expect(c.view.holdConvoy).toBe(false);
    c.undo();
    expect(c.view.units[0]?.kind === 'fpv' && c.view.units[0].priority).toBe(false);
    expect(c.undo()).toBe(false);
    expect(c.notice?.text).toMatch(/^Nothing to undo/);
  });

  it('cannot undo strikes, End turn or Start wave, and they clear the undo history', () => {
    const c = controllerFor({
      units: [{ kind: 'fpv', at: [5, 9] }],
      enemies: [{ kind: 'armor', at: [5, 6], detected: true }],
    });
    c.dispatch({ type: 'togglePriority', unitId: 1 });
    expect(c.canUndo).toBe(true);
    c.strike(1, c.view.enemies[0]?.id ?? 0);
    expect(c.canUndo).toBe(false);
    c.dispatch({ type: 'toggleHoldConvoy' });
    c.dispatch({ type: 'endTurn' });
    expect(c.canUndo).toBe(false);

    const p = controllerFor({ phase: 'planning', units: [{ kind: 'outpost', at: [5, 7] }] });
    p.dispatch({ type: 'returnUnit', unitId: 1 });
    expect(p.canUndo).toBe(true);
    p.dispatch({ type: 'startWave' });
    expect(p.canUndo).toBe(false);
  });

  it('undoes UAV orders during a wave', () => {
    const c = controllerFor({
      units: [{ kind: 'recon', at: [5, 11] }],
      enemies: [{ kind: 'infantry', at: [0, 1] }],
    });
    c.dispatch({ type: 'launchUav', unitId: 1, hex: at(c, 5, 6) });
    const wing = (): unknown => (c.view.units[0]?.kind === 'recon' ? c.view.units[0].order : null);
    expect(wing()).toEqual({ kind: 'launch', hex: at(c, 5, 6) });
    c.undo();
    expect(wing()).toBeNull();
  });
});

describe('wave intel brief (DESIGN.md 6.8)', () => {
  it('opens the brief card on a new game, with every kind of wave 1 new', () => {
    const c = new GameController({ store: new MemoryStore(), makeSeed: () => 'brief' });
    expect(c.panel).toBe('brief');
    expect(c.report).toBeNull();
    expect(c.newKinds).toEqual(c.view.intel.kinds);
    c.closePanel();
    c.newGame('brief-2');
    expect(c.panel).toBe('brief');
  });

  it('reopens when a wave ends and marks only kinds no earlier wave had', () => {
    const c = new GameController({
      initialState: scenario({ phase: 'wave', wave: 1, turn: 4, enemies: [], queue: [] }),
      store: null,
    });
    c.select({ kind: 'warehouse' });
    expect(c.panel).toBe('none');
    expect(c.dispatch({ type: 'endTurn' })).toBe(true);
    expect(c.view.phase).toBe('planning');
    expect(c.view.wave).toBe(2);
    expect(c.panel).toBe('brief');
    expect(c.report).toMatchObject({ wave: 1, bonus: c.view.rules.economy.waveBonus });
    // The wave began before this controller existed: no stats line.
    expect(c.report?.stopped).toBeNull();
    const earlier = new Set(Object.keys(WAVES[0]?.composition ?? {}));
    expect(c.newKinds).toEqual(c.view.intel.kinds.filter((k) => !earlier.has(k)));
    // Selecting something closes it: one sheet at a time.
    c.select({ kind: 'warehouse' });
    expect(c.panel).toBe('none');
  });

  it('reports the rewards, enemy units stopped and losses of a cleared wave', () => {
    const spec: ScenarioSpec = {
      phase: 'wave',
      turn: 4,
      supply: 20,
      units: [
        { kind: 'fpv', at: [5, 9], stock: 1 },
        { kind: 'outpost', at: [5, 7], hp: 1 },
        { kind: 'recon', at: [5, 11], uav: { status: 'recharging', turnsLeft: 2 } },
      ],
      enemies: [],
      queue: [],
    };
    const c = controllerFor(spec);
    c.dispatch({ type: 'endTurn' });
    expect(c.panel).toBe('brief');
    const r = c.report;
    expect(r).toMatchObject({ wave: 1, bonus: 8, healed: 1, uavsReady: 1, stopped: null });
    expect(r?.drones).toBeGreaterThan(0);
    expect(r?.restockCost).toBe((r?.drones ?? 0) * c.view.rules.logistics.crateCost);
    // With the stats at the wave start, the card counts kills and losses.
    const before = view(scenario(spec));
    const after = { ...before, stats: { ...before.stats, kills: 4, unitsLost: 1, trucksLost: 1 } };
    expect(waveReport([], before, after, { kills: 1, lost: 0 })).toMatchObject({
      stopped: 3,
      losses: 2,
    });
  });
});

describe('the game unit just placed (DESIGN.md 6.25)', () => {
  const spec: ScenarioSpec = {
    phase: 'planning',
    units: [{ kind: 'outpost', at: [5, 8] }],
    queue: [{ kind: 'infantry', sector: 'N' }],
  };

  it('is known until something else is chosen or building ends', () => {
    const c = controllerFor(spec);
    expect(c.placed).toBeNull();
    c.beginBuild('fpv');
    expect(c.placed).toBeNull();
    c.tapHex(at(c, 4, 9));
    expect(c.placed).toMatchObject({ kind: 'fpv', hex: at(c, 4, 9) });
    c.tapHex(at(c, 6, 9));
    expect(c.placed).toMatchObject({ hex: at(c, 6, 9) });
    c.cancelMode();
    expect(c.placed).toBeNull();
    expect(c.railNote).toBeNull();
  });

  it('also a unit that moves, on the hex it goes to', () => {
    const c = controllerFor(spec);
    c.beginMove(1);
    c.tapHex(at(c, 3, 8));
    expect(c.placed).toEqual({ id: 1, kind: 'outpost', hex: at(c, 3, 8) });
    c.select({ kind: 'unit', id: 1 });
    expect(c.placed).toBeNull();
  });
});

describe('FPV scouting (DESIGN.md 6.24)', () => {
  const spec: ScenarioSpec = {
    units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
    enemies: [{ kind: 'infantry', at: [5, 6] }],
    queue: [{ kind: 'infantry', sector: 'N' }],
  };

  it('a tap chooses the hex, another tap changes it, the button launches', () => {
    const c = controllerFor(spec);
    c.beginScout(1);
    expect(c.mode).toEqual({ kind: 'scout', unitId: 1, hex: null });
    expect(c.targets().size).toBe(c.legalActions().filter((a) => a.type === 'scout').length);
    expect(c.confirmScout()).toBe(false);

    c.tapHex(at(c, 5, 6));
    expect(c.mode).toMatchObject({ hex: at(c, 5, 6) });
    c.tapHex(at(c, 5, 7));
    expect(c.mode).toMatchObject({ hex: at(c, 5, 7) });
    // Too far: the choice stays, and the player is told why.
    c.tapHex(at(c, 5, 1));
    expect(c.mode).toMatchObject({ hex: at(c, 5, 7) });
    expect(c.notice).not.toBeNull();
    expect(c.view.units[0]).toMatchObject({ stock: 2 });

    expect(c.confirmScout()).toBe(true);
    expect(c.mode.kind).toBe('none');
    expect(c.view.units[0]).toMatchObject({ stock: 1, launches: 1 });
    // A dice roll cannot be taken back.
    expect(c.canUndo).toBe(false);
    expect(c.log.some((l) => l.text.startsWith('FPV 1 searched'))).toBe(true);
  });

  it('can start with the hex chosen, and explains when it cannot launch', () => {
    const c = controllerFor(spec);
    c.beginScout(1, at(c, 5, 6));
    expect(c.mode).toEqual({ kind: 'scout', unitId: 1, hex: at(c, 5, 6) });
    c.cancelMode();
    expect(c.mode.kind).toBe('none');
    const empty = controllerFor({ ...spec, units: [{ kind: 'fpv', at: [5, 9], stock: 0 }] });
    empty.beginScout(1);
    expect(empty.mode.kind).toBe('none');
    expect(empty.notice).not.toBeNull();
  });

  /** A search that finds the infantry and misses it, with a second spot in reach. */
  function foundAndMissed(): GameController {
    for (let seed = 0; seed < 200; seed++) {
      const units: ScenarioSpec['units'] = [
        { kind: 'fpv', at: [5, 9], stock: 2 },
        { kind: 'fpv', at: [6, 9], stock: 2 },
      ];
      const initialState = { ...scenario({ ...spec, units }), rng: seed };
      const c = new GameController({ initialState, store: null });
      c.beginScout(1, at(c, 5, 6));
      c.confirmScout();
      if (c.view.enemies.length > 0) return c;
    }
    throw new Error('no such roll');
  }

  it('the target panel opens only once the search has played', () => {
    const c = foundAndMissed();
    const enemy = c.view.enemies[0]?.id;
    expect(c.followUp).toBe(true);
    expect(c.selection).toBeNull();
    c.showFollowUp();
    expect(c.followUp).toBe(false);
    expect(c.selection).toEqual({ kind: 'unit', id: 2 });
    expect(c.target).toEqual({ kind: 'enemy', id: enemy });
  });

  it('it does not open over something the player chose meanwhile', () => {
    const c = foundAndMissed();
    c.select({ kind: 'unit', id: 1 });
    c.showFollowUp();
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    const next = foundAndMissed();
    next.dispatch({ type: 'endTurn' });
    expect(next.followUp).toBe(false);
  });
});
