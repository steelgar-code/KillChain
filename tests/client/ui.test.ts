// @vitest-environment jsdom
/**
 * The DOM panels (src/client/ui/) mounted in jsdom over a real controller:
 * what each phase shows, buttons driven by the engine, notices, focus and the
 * game-over overlay. The canvas is not drawn here (see the e2e smoke test).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameController } from '../../src/client/controller.ts';
import { attachInput } from '../../src/client/input.ts';
import { MemoryStore } from '../../src/client/save.ts';
import { mountUi, NOTICE_MS, type UiShell } from '../../src/client/ui/app.ts';
import { scenario, type ScenarioSpec } from '../helpers/scenario.ts';

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.replaceChildren(root);
});

afterEach(() => {
  vi.useRealTimers();
});

function mount(c: GameController): UiShell {
  return mountUi(root, c);
}

function fresh(seed = 'ui-test'): GameController {
  return new GameController({ store: new MemoryStore(), makeSeed: () => seed });
}

function fromScenario(spec: ScenarioSpec): GameController {
  return new GameController({ initialState: scenario(spec), store: null });
}

/** The button whose label starts with `label`. */
function buttonNamed(label: string | RegExp): HTMLButtonElement {
  const all = [...root.querySelectorAll<HTMLButtonElement>('button')];
  const found = all.find((b) => {
    const name = b.querySelector('.lbl')?.textContent ?? b.textContent;
    return typeof label === 'string' ? name.startsWith(label) : label.test(name);
  });
  if (!found) {
    const names = all.map((b) => b.textContent).join(' | ');
    throw new Error(`no button ${String(label)} in: ${names}`);
  }
  return found;
}

function text(selector: string): string {
  return root.querySelector(selector)?.textContent ?? '';
}

describe('planning', () => {
  it('shows status, intel, build buttons and the seed', () => {
    const c = fresh();
    mount(c);
    expect(text('.stats')).toMatch(/Wave\s*1/);
    expect(text('.stats')).toContain('30/30');
    expect(text('[aria-label="Orders"]')).toContain('Wave 1 intel');
    expect(text('[data-testid="seed"]')).toBe('ui-test');
    for (const label of ['FPV spot', 'Recon wing', 'Outpost', 'Buy truck', 'Start wave 1']) {
      expect(buttonNamed(label).getAttribute('aria-disabled')).toBeNull();
    }
    expect(text('.log')).toContain('New game. Seed ui-test.');
    expect(text('.help')).toContain('How to play');
  });

  it('enters build mode with a hint and a Cancel button', () => {
    const c = fresh();
    const ui = mount(c);
    buttonNamed('Outpost').click();
    expect(c.mode).toEqual({ kind: 'build', unit: 'outpost' });
    expect(buttonNamed('Outpost').getAttribute('aria-pressed')).toBe('true');
    expect(text('.hint')).toContain('Tap a marked hex to place the Outpost (6 supply).');
    expect(ui.mapbox.classList.contains('aiming')).toBe(true);
    buttonNamed('Cancel').click();
    expect(c.mode.kind).toBe('none');
    expect(text('.hint')).toBe('');
  });

  it('explains disabled buttons when pressed', () => {
    vi.useFakeTimers();
    const c = fromScenario({ phase: 'planning', supply: 4 });
    mount(c);
    const recon = buttonNamed('Recon wing');
    expect(recon.getAttribute('aria-disabled')).toBe('true');
    expect(recon.title).toBe('Not enough supply (needs 10).');
    // Everything is too expensive, so the card says why once.
    expect(text('[aria-label="Orders"] .build + .mute')).toBe(
      'Not enough supply: the cheapest unit costs 6. Income arrives each turn.',
    );

    recon.click();
    expect(c.mode.kind).toBe('none');
    expect(text('.hint .notice')).toContain('Not enough supply (needs 10).');
    vi.advanceTimersByTime(NOTICE_MS + 10);
    expect(text('.hint')).toBe('');
  });

  it('keeps keyboard focus across re-renders', () => {
    const c = fresh();
    mount(c);
    buttonNamed('Enemy memory').focus();
    buttonNamed('Enemy memory').click();
    expect(c.showMemory).toBe(true);
    const active = document.activeElement as HTMLElement | null;
    expect(active?.dataset['key']).toBe('memory');
    expect(active?.getAttribute('aria-pressed')).toBe('true');
  });

  it('offers deployment orders in the unit card (DESIGN.md 6.6)', () => {
    const c = fromScenario({
      phase: 'planning',
      units: [
        { kind: 'outpost', at: [5, 7] },
        { kind: 'fpv', at: [5, 9], deploy: 'reserve', to: [5, 9] },
      ],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(() => buttonNamed('Cancel order')).toThrow();
    expect(buttonNamed('Return to base').textContent).toContain('+6 on arrival');
    buttonNamed('Return to base').click();
    expect(text('[aria-label="Selection"]')).toContain('Ordered back to base');
    buttonNamed('Cancel order').click();
    expect(text('[aria-label="Selection"]')).not.toContain('Deployment');
    buttonNamed('Move').click();
    expect(c.mode).toEqual({ kind: 'move', unitId: 1 });
    expect(text('.hint')).toContain('It packs up when the wave starts.');
    c.tapHex(4 * c.view.width + 3);
    expect(text('[aria-label="Selection"]')).toContain('Ordered to move');

    // A planned unit: change its hex for free or cancel it for a full refund.
    c.select({ kind: 'unit', id: 2 });
    expect(text('[aria-label="Selection"]')).toContain('Planned: drives out when the wave starts');
    expect(() => buttonNamed('Return to base')).toThrow();
    buttonNamed('Change hex').click();
    expect(text('.hint')).toContain('instead (free)');
    buttonNamed('Cancel (+8)').click();
    expect(c.mode.kind).toBe('none');
    expect(c.view.units).toHaveLength(1);
    expect(text('.log')).toContain('FPV spot placement cancelled (+8 supply).');
  });

  it('asks before starting over', () => {
    const c = fresh('first');
    mount(c);
    buttonNamed('New game').click();
    expect(c.seed).toBe('first');
    buttonNamed('Tap again to start over').click();
    expect(text('[data-testid="seed"]')).toBe('first');
  });
});

describe('wave', () => {
  const spec: ScenarioSpec = {
    units: [
      { kind: 'fpv', at: [5, 9], stock: 2 },
      { kind: 'recon', at: [5, 11] },
      { kind: 'outpost', at: [5, 7] },
    ],
    enemies: [
      { kind: 'armor', at: [5, 6], detected: true },
      { kind: 'infantry', at: [1, 1] },
    ],
  };

  it('shows the wave orders and logistics', () => {
    const c = fromScenario(spec);
    mount(c);
    expect(text('[aria-label="Orders"]')).toContain('Wave 1 · turn 1');
    expect(text('[aria-label="Orders"]')).toContain('1 enemy spotted');
    expect(buttonNamed('End turn').getAttribute('aria-disabled')).toBeNull();
    expect(text('[aria-label="Logistics"]')).toContain('Idle at the warehouse');
    expect(text('[aria-label="Logistics"]')).toMatch(/Hold convoy/);
  });

  it('unit-first: the enemy card names its strikers; the FPV card strikes', () => {
    const c = fromScenario(spec);
    mount(c);
    const enemy = c.view.enemies[0];
    if (!enemy) throw new Error('no visible enemy');
    c.tapHex(enemy.hex);
    expect(text('[aria-label="Selection"]')).toContain('Armor');
    // Selecting an enemy only shows it: no Strike button there.
    expect(() => buttonNamed(/^Strike/)).toThrow();
    expect(text('[aria-label="Selection"]')).toContain('In reach of these FPV spots');
    buttonNamed('FPV spot #1 · 75%').click();
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    const strike = buttonNamed(/^Strike/);
    expect(strike.textContent).toContain('Strike · 75% hit');
    expect(strike.textContent).toContain('Armor');
    strike.click();
    expect(text('.log')).toMatch(/FPV (hit|strike)/);
    // The spot already launched this turn: no strike button, a reason instead.
    expect(text('[aria-label="Selection"]')).toContain('Already launched this turn');
  });

  it('plans a UAV launch, shows it as planned and cancels it', () => {
    const c = fromScenario(spec);
    mount(c);
    c.select({ kind: 'unit', id: 2 });
    expect(buttonNamed('Launch UAV').textContent).toContain('moves at End turn');
    buttonNamed('Launch UAV').click();
    expect(text('.hint')).toContain('It moves at End turn.');
    const hex = [...c.targets()][0];
    if (hex === undefined) throw new Error('no UAV target');
    c.tapHex(hex);
    const sel = text('[aria-label="Selection"]');
    expect(sel).toContain('Ready to launch');
    expect(sel).toContain('Planned');
    expect(sel).toContain('Launch: moves at End turn');
    expect(text('.log')).toContain('Recon wing #2 will launch its UAV at End turn (planned).');
    buttonNamed('Cancel order').click();
    expect(text('[aria-label="Selection"]')).not.toContain('Planned');
    expect(() => buttonNamed('Cancel order')).toThrow();
  });

  it('a flying UAV: planned re-task, then a planned recall disables Recall', () => {
    const c = fromScenario({
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          uav: { status: 'flying', center: 5 * 11 + 5, turnsLeft: 4 },
          order: { kind: 'retask', hex: 6 * 11 + 5 },
        },
      ],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(buttonNamed('Change re-task').textContent).toContain('moves at End turn');
    expect(text('[aria-label="Selection"]')).toContain('Re-task: moves at End turn');
    buttonNamed('Recall').click();
    expect(text('[aria-label="Selection"]')).toContain('Recall (landing): moves at End turn');
    expect(buttonNamed('Re-task UAV')).toBeDefined();
    buttonNamed('Recall').click();
    expect(text('[role="status"], .notice')).toContain('That order is already planned.');
  });

  it('shows the fixed income in the header and the warehouse card', () => {
    const c = fromScenario(spec);
    mount(c);
    expect(text('.stats')).toContain('+5/turn');
    c.select({ kind: 'warehouse' });
    expect(text('[aria-label="Selection"]')).toContain('+5 per wave turn, +5 per cleared wave');
    expect(text('[aria-label="Selection"]')).not.toMatch(/village/i);
  });

  it('describes every kind of unit, a truck, the warehouse and a hex', () => {
    const c = fromScenario({
      ...spec,
      trucks: [{ at: [5, 10], target: [5, 9], cargo: 2 }, {}],
    });
    mount(c);
    const sel = (): string => text('[aria-label="Selection"]');
    c.select({ kind: 'unit', id: 1 });
    expect(sel()).toContain('FPV spot #1');
    expect(sel()).toMatch(/Drones/);
    c.select({ kind: 'unit', id: 2 });
    expect(sel()).toContain('Ready to launch');
    buttonNamed('Launch UAV').click();
    expect(c.mode).toMatchObject({ kind: 'aim', unitId: 2 });
    expect(text('.hint')).toContain('plan where the UAV of Recon wing #2 goes');
    c.escape();
    c.select({ kind: 'unit', id: 3 });
    expect(sel()).toContain('Hidden outpost #3');
    expect(buttonNamed('Hold fire').getAttribute('aria-pressed')).toBe('false');
    c.select({ kind: 'truck', id: 4 });
    expect(sel()).toContain('To FPV spot #1, 2 crates');
    expect(buttonNamed('Recall').getAttribute('aria-disabled')).toBeNull();
    c.select({ kind: 'warehouse' });
    expect(sel()).toContain('Warehouse');
    c.select({ kind: 'hex', hex: 3 * c.view.width + 2 });
    expect(sel()).toMatch(/Open field|Forest|Ruins|River|Ford|Village/);
  });
});

describe('scouts, sappers, mines and streaks', () => {
  const spec: ScenarioSpec = {
    units: [{ kind: 'fpv', at: [5, 9], dudStreak: 2 }],
    enemies: [
      { kind: 'scout', at: [5, 6], detected: true },
      { kind: 'sapper', at: [4, 7], detected: true },
    ],
    mines: [{ at: [6, 7], revealed: true }],
    truckTraffic: [[5, 10, 1]],
  };
  const sel = (): string => text('[aria-label="Selection"]');

  it('shows x/10 waves and the Sapper risk toggle during a wave', () => {
    const c = fromScenario(spec);
    mount(c);
    expect(text('.stats')).toMatch(/Wave\s*1\/10/);
    const toggle = buttonNamed('Sapper risk');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    expect(c.showSapperRisk).toBe(true);
    expect(buttonNamed('Sapper risk').getAttribute('aria-pressed')).toBe('true');
  });

  it('describes scouts and sappers with a tip and the streak bonus on Strike', () => {
    const c = fromScenario(spec);
    mount(c);
    const [scout, sapper] = c.view.enemies;
    if (!scout || !sapper) throw new Error('enemies not visible');
    c.select({ kind: 'enemy', id: scout.id });
    expect(sel()).toContain('Scout drone');
    expect(sel()).toContain('Airborne');
    expect(buttonNamed('FPV spot #1 · 90%')).toBeDefined();
    c.select({ kind: 'unit', id: 1 });
    expect(buttonNamed(/^Strike/).textContent).toContain('Strike · 90% hit (+15% streak)');
    c.select({ kind: 'enemy', id: sapper.id });
    expect(sel()).toContain('Sapper');
    expect(sel()).toContain('hidden until a sensor spots the hex');
  });

  it('shows the streak in the FPV card', () => {
    const c = fromScenario(spec);
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(sel()).toContain('+15% hit chance until a strike hits (2 duds in a row)');
  });

  it('selects a revealed mine and strikes it from the card', () => {
    const c = fromScenario(spec);
    mount(c);
    const mine = c.view.mines[0];
    if (!mine) throw new Error('mine not visible');
    c.tapHex(mine.hex);
    expect(c.selection).toEqual({ kind: 'mine', hex: mine.hex });
    expect(sel()).toContain('Mine');
    expect(sel()).toContain('Trucks now drive around it');
    expect(sel()).toContain('Clear chance90%');
    buttonNamed('FPV spot #1 · 90%').click();
    const strike = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent.endsWith('Mine'),
    );
    if (!strike) throw new Error('no mine strike button');
    expect(strike.textContent).toContain('Strike · 90% hit (+15% streak)');
    strike.click();
    expect(text('.log')).toMatch(/FPV strike (cleared the mine|on the mine was a dud)/);
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    expect(sel()).toContain('Already launched this turn');
  });

  it('marks recently used truck hexes as sapper risk in the hex card', () => {
    const c = fromScenario(spec);
    mount(c);
    c.select({ kind: 'hex', hex: 10 * c.view.width + 5 });
    expect(sel()).toContain('Sapper risk');
    c.select({ kind: 'hex', hex: 10 * c.view.width + 7 });
    expect(sel()).not.toContain('Sapper risk');
  });

  it('explains scouts, sappers and mines in How to play', () => {
    mount(fresh());
    expect(text('.help')).toContain('Scout drones');
    expect(text('.help')).toContain('Sappers and mines');
  });
});

describe('game over', () => {
  it('shows the result with a New game button', () => {
    const state = scenario({ phase: 'wave' });
    state.phase = 'over';
    state.outcome = 'defeat';
    const c = new GameController({ initialState: state, store: null, makeSeed: () => 'again' });
    const ui = mount(c);
    const dialog = root.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Warehouse lost');
    expect(dialog?.textContent).toContain('Enemies destroyed');
    expect(ui.mapbox.querySelector('.over')?.classList.contains('show')).toBe(true);
    const again = dialog?.querySelector('button');
    again?.click();
    expect(c.seed).toBe('again');
    expect(c.view.phase).toBe('planning');
    expect(ui.mapbox.querySelector('.over')?.classList.contains('show')).toBe(false);
  });
});

describe('map input', () => {
  it('turns clicks into hex taps and Escape into cancel', () => {
    const canvas = document.createElement('canvas');
    root.append(canvas);
    const tap = vi.fn();
    const hover = vi.fn();
    const escape = vi.fn();
    const locator = { hexAtClient: (x: number, y: number) => (x < 0 ? null : x + y) };
    const detach = attachInput(canvas, locator, { tap, hover, escape });

    canvas.dispatchEvent(new MouseEvent('click', { clientX: 10, clientY: 5, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('click', { clientX: -1, clientY: 5, bubbles: true }));
    expect(tap.mock.calls).toEqual([[15]]);

    canvas.dispatchEvent(new Event('pointerleave'));
    expect(hover).toHaveBeenCalledWith(null);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(escape).toHaveBeenCalledTimes(1);

    detach();
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 1, clientY: 1 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(tap).toHaveBeenCalledTimes(1);
    expect(escape).toHaveBeenCalledTimes(1);
  });
});
