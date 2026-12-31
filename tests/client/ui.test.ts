// @vitest-environment jsdom
/**
 * The one-screen shell (src/client/ui/) mounted in jsdom over a real
 * controller: top bar, event feed, dock, the single bottom sheet in each of
 * its states (docs/UI.md section 3), notices, undo, keyboard shortcuts, the
 * game-over overlay, and where the map layer puts timing badges and edge
 * arrows. The canvas is not drawn here (see the e2e tests).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameController } from '../../src/client/controller.ts';
import { MemoryStore } from '../../src/client/save.ts';
import {
  AUTO_STEP_MS,
  CLEARED_DELAY_MS,
  mountUi,
  NOTICE_MS,
  panelAtSide,
  type UiShell,
} from '../../src/client/ui/app.ts';
import { badgeSpot, edgeOf, pillText } from '../../src/client/ui/map-layer.ts';
import { ENEMY_KINDS } from '../../src/data/index.ts';
import { openMap, scenario, type ScenarioSpec } from '../helpers/scenario.ts';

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

/**
 * A new game. It opens on the wave intel brief (DESIGN.md 6.8); most tests
 * start from the build bar, so the brief is closed unless `brief` is set.
 */
function fresh(seed = 'ui-test', brief = false): GameController {
  const c = new GameController({ store: new MemoryStore(), makeSeed: () => seed });
  if (!brief) c.closePanel();
  return c;
}

/** An enemy unit still to arrive, so the wave does not end. */
const LATER: ScenarioSpec['queue'] = [{ kind: 'infantry', sector: 'W' }];

function fromScenario(spec: ScenarioSpec): GameController {
  return new GameController({ initialState: scenario(spec), store: null });
}

/** The button whose visible label starts with `label` (or matches it). */
function buttonNamed(label: string | RegExp): HTMLButtonElement {
  const all = [...root.querySelectorAll<HTMLButtonElement>('button')];
  const found = all.find((b) => {
    const name = (b.querySelector('.lbl')?.textContent ?? b.textContent).trim();
    return typeof label === 'string' ? name.startsWith(label) : label.test(name);
  });
  if (!found) {
    const names = all.map((b) => b.textContent.trim()).join(' | ');
    throw new Error(`no button ${String(label)} in: ${names}`);
  }
  return found;
}

function text(selector: string): string {
  return root.querySelector(selector)?.textContent ?? '';
}

const sheet = (): string => text('.sheet');
const sheetKind = (): string | undefined =>
  root.querySelector<HTMLElement>('.sheet')?.dataset['sheet'];

/** The open modal card (Menu, New game, How to play), and its text. */
const modalKind = (): string | undefined =>
  root.querySelector<HTMLElement>('.modalcard')?.dataset['modal'];
const modal = (): string => text('.modalcard');
const keyed = (key: string): HTMLButtonElement | null =>
  root.querySelector<HTMLButtonElement>(`[data-key="${key}"]`);

function press(ui: UiShell, key: string, mods: Partial<KeyboardEvent> = {}): boolean {
  return ui.key({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
}

describe('where the panels stand (docs/UI.md section 2)', () => {
  it('puts them beside the map on wide screens and on a phone held sideways', () => {
    for (const [w, h] of [
      [1440, 900],
      [900, 1200],
      [915, 412],
      [800, 360],
      [640, 320],
    ] as const) {
      expect(panelAtSide(w, h), `${w} x ${h}`).toBe(true);
    }
  });

  it('keeps them below the map on an upright phone or tablet', () => {
    for (const [w, h] of [
      [390, 844],
      [360, 480],
      [768, 1024],
      [540, 400],
    ] as const) {
      expect(panelAtSide(w, h), `${w} x ${h}`).toBe(false);
    }
  });
});

describe('shell', () => {
  it('opens on the briefing: game units, main enemy units and the first intel', () => {
    const c = fresh('ui-test', true);
    const ui = mount(c);
    expect(c.panel).toBe('brief');
    // The card stands alone: no sheet under it.
    expect(sheetKind()).toBeUndefined();
    expect(text('#brief-title')).toBe('Defend your land!');
    const names = (side: string) =>
      [...root.querySelectorAll(`.in-group.${side} li b`)].map((b) => b.textContent);
    expect(names('own')).toEqual(['Outposts', 'Recon UAVs', 'FPV drones', 'Trucks']);
    expect(text('.in-group.enemy h3')).toBe('Main enemies');
    expect(names('enemy')).toEqual(['Infantry', 'Raiders', 'Armor']);
    // A drawn piece beside each, blue or red.
    expect(root.querySelectorAll('.in-group.own .piecepic.own')).toHaveLength(4);
    expect(root.querySelectorAll('.in-group.enemy .piecepic.enemy')).toHaveLength(3);
    expect(text('.in-plan')).toMatch(/^Strategy: .*guard your truck roads\.$/);
    expect(text('.in-intel')).toMatch(/^Wave 1: ~\d+ enemies · /);
    // New game and the rules are one tap away, and lead back here.
    keyed('brief-new-game')?.click();
    expect(modalKind()).toBe('newGame');
    keyed('modal-back')?.click();
    keyed('brief-help')?.click();
    expect(modal()).toContain('How to play');
    press(ui, 'Escape');
    expect(c.panel).toBe('brief');
    // "Deploy forces" opens planning: the wave does not start with an empty map.
    buttonNamed('Deploy forces').click();
    expect(c.panel).toBe('none');
    expect(c.view.phase).toBe('planning');
    c.newGame('ui-test-2');
    // Enter does the same, not START WAVE.
    press(ui, 'Enter');
    expect(c.panel).toBe('none');
    expect(c.view.phase).toBe('planning');
    expect(sheetKind()).toBe('planning');
    expect(root.querySelector('[data-testid="brief-card"]')).toBeNull();
    // The wave pill still opens the regular intel sheet.
    root.querySelector<HTMLButtonElement>('[data-key="wave"]')?.click();
    expect(sheetKind()).toBe('wave');
    expect(sheet()).toContain('Wave 1 intel');
  });

  it('shows the Area cleared card when a wave is cleared', () => {
    vi.useFakeTimers();
    const c = fromScenario({
      phase: 'wave',
      turn: 4,
      units: [
        { kind: 'fpv', at: [5, 9], stock: 1 },
        { kind: 'outpost', at: [5, 7], hp: 1 },
      ],
      enemies: [],
      queue: [],
    });
    mount(c);
    c.dispatch({ type: 'endTurn' });
    expect(c.panel).toBe('brief');
    vi.advanceTimersByTime(CLEARED_DELAY_MS);
    expect(text('.bc-head h2')).toBe('AREA CLEARED · WAVE 1');
    const pills = [...root.querySelectorAll('.bc-rewards li')].map((li) => li.textContent);
    expect(pills[0]).toBe('+8 supply');
    expect(pills).toContain('1 outpost healed');
    expect(pills.some((p) => /^\+\d+ drones? restocked \(−\d+ supply\)$/.test(p))).toBe(true);
    expect(text('.bc-label')).toBe('Wave 2 intel');
    // Wave 2 has raiders, so intel names its likely plan (DESIGN.md 6.30).
    const plan =
      /^Likely plan: (Raid|Assault|Breakthrough) · (raiders|all) come (first|together|last)$/;
    expect(text('.bc-plan')).toMatch(plan);
    buttonNamed('Field log').click();
    expect(c.panel).toBe('log');
    expect(sheetKind()).toBe('log');
    c.togglePanel('brief');
    buttonNamed('Plan wave 2').click();
    expect(c.panel).toBe('none');
    expect(sheetKind()).toBe('planning');
    c.togglePanel('wave');
    expect(text('[data-testid="plan"]')).toMatch(plan);
  });

  it('waits a moment before the Area cleared card; a tap or a key shows it at once', () => {
    vi.useFakeTimers();
    const clear = () => {
      const c = fromScenario({ phase: 'wave', turn: 4, enemies: [], queue: [] });
      root.replaceChildren();
      const ui = mount(c);
      c.dispatch({ type: 'endTurn' });
      return { c, ui };
    };
    const card = () => root.querySelector('[data-testid="brief-card"]');
    const over = () => root.querySelector<HTMLElement>('.over');

    const { c } = clear();
    // The map stays clear, with a layer over it that takes the taps.
    expect(card()).toBeNull();
    expect(sheetKind()).toBeUndefined();
    expect([...(over()?.classList ?? [])]).toEqual(['over', 'show', 'pausing']);
    vi.advanceTimersByTime(CLEARED_DELAY_MS - 1);
    expect(card()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(card()).not.toBeNull();
    expect(over()?.classList.contains('pausing')).toBe(false);
    expect(c.view.phase).toBe('planning');

    // A tap shows the card instead of closing it.
    const tapped = clear();
    over()?.click();
    expect(card()).not.toBeNull();
    expect(tapped.c.panel).toBe('brief');

    // Enter shows it too (it does not start the next wave); other keys wait.
    const keyed = clear();
    expect(press(keyed.ui, 't')).toBe(true);
    expect(card()).toBeNull();
    expect(press(keyed.ui, 'Enter')).toBe(true);
    expect(card()).not.toBeNull();
    expect(keyed.c.view.phase).toBe('planning');
  });

  it('opens later games on a short briefing; the full one stays one tap away', () => {
    const store = new MemoryStore();
    const c = new GameController({ store, makeSeed: () => 'short' });
    const ui = mount(c);
    // Another map size before the first deployment: still the full briefing.
    c.togglePanel('newGame');
    buttonNamed('START ·').click();
    expect(root.querySelectorAll('.in-group')).toHaveLength(2);
    buttonNamed('Deploy forces').click();
    c.newGame('short-2');
    expect(text('#brief-title')).toBe('Defend your land!');
    expect(root.querySelectorAll('.in-group')).toHaveLength(0);
    expect(text('.in-forecast')).toMatch(/^Wave 1 of 10~\d+ enemies likely from/);
    expect(root.querySelectorAll('.in-forecast li')).toHaveLength(c.view.intel.sectors.length);
    keyed('brief-full')?.click();
    expect(root.querySelectorAll('.in-group')).toHaveLength(2);
    buttonNamed('Back').click();
    expect(c.panel).toBe('brief');
    press(ui, 'Enter');
    expect(c.panel).toBe('none');
    // The menu shows the full one at any time.
    keyed('menu')?.click();
    buttonNamed('Briefing').click();
    expect(text('.in-plan')).toContain('guard your truck roads');
    // It is remembered with the saved game.
    expect(new GameController({ store }).briefed).toBe(true);
  });

  it('marks only kinds met for the first time, and reopens the brief when a wave ends', () => {
    const c = fromScenario({ phase: 'planning', wave: 2 });
    mount(c);
    c.togglePanel('wave');
    const known = c.view.intel.kinds.filter((k) => !c.newKinds.includes(k));
    expect(root.querySelectorAll('.kindrow.new')).toHaveLength(c.newKinds.length);
    expect(root.querySelectorAll('.kindrow:not(.new)')).toHaveLength(known.length);
    // Selecting something closes the brief (one sheet at a time).
    c.select({ kind: 'warehouse' });
    expect(sheetKind()).toBe('warehouse');
  });

  it('shows the top bar, the feed, the dock and the planning sheet', () => {
    const c = fresh();
    mount(c);
    expect(text('.wavepill')).toBe('W1/10 · PLAN');
    expect(text('.supply')).toBe('30/30+5');
    expect(root.querySelectorAll('.wpip.full')).toHaveLength(3);
    // The welcome lines are routine: the feed shows important events only.
    expect(root.querySelector('.feedlines')).toBeNull();
    expect(sheetKind()).toBe('planning');
    expect(sheet()).toMatch(/Wave 1 orders~\d+ enemy units/);
    // The Orders rail: a chip per kind with its cost, and + Truck.
    for (const label of ['FPV spot', 'Recon wing', 'Outpost', 'Truck']) {
      expect(buttonNamed(label).getAttribute('aria-disabled')).toBeNull();
    }
    expect(text('.bbtn[data-key="build-fpv"] .cost')).toBe('8');
    expect(text('.bbtn[data-key="build-truck"] .cost')).toBe('6');
    expect(text('[data-testid="rail-status"]')).toBe('Tap an order, then a marked hex');
    const main = buttonNamed('START WAVE 1');
    expect(main.classList.contains('primary')).toBe(true);
    expect(main.textContent).toContain('no orders yet');
    expect(text('.dock .trucks')).toContain('1/1');
    expect(buttonNamed('Undo').getAttribute('aria-disabled')).toBe('true');
  });

  it('opens one panel at a time from the chrome; selecting closes it', () => {
    const c = fresh();
    mount(c);
    buttonNamed(/^1\/1/).click();
    expect(c.panel).toBe('trucks');
    expect(sheetKind()).toBe('trucks');
    root.querySelector<HTMLButtonElement>('[data-key="menu"]')?.click();
    // The menu is a card of its own: no sheet under it.
    expect(modalKind()).toBe('menu');
    expect(sheetKind()).toBeUndefined();
    expect(text('[data-testid="seed"]')).toBe('ui-test');
    keyed('modal-close')?.click();
    expect(c.panel).toBe('none');
    c.select({ kind: 'warehouse' });
    expect(sheetKind()).toBe('warehouse');
    root.querySelector<HTMLButtonElement>('[data-key="wave"]')?.click();
    expect(sheetKind()).toBe('wave');
    expect(c.selection).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-key="sheet-close"]')?.click();
    expect(sheetKind()).toBe('planning');
  });

  it('blocks the game under a modal card, and Back returns to the card before', () => {
    const c = fresh();
    const ui = mount(c);
    let zoomed = 0;
    ui.map = { ...ui.map, zoom: () => (zoomed += 1), fit: () => (zoomed += 1) };
    keyed('menu')?.click();
    const under = ['.stage', '.topbar', '.dock'].map((s) => root.querySelector(s));
    for (const el of under) expect(el?.closest('[inert]')).not.toBeNull();
    expect(root.querySelector('.modalcard')?.contains(document.activeElement)).toBe(true);
    // No key ends the turn, starts the wave, zooms or opens another panel.
    for (const k of ['Enter', '+', '-', 'f', 'm', 't', 'l', 'z']) press(ui, k);
    expect(c.view.phase).toBe('planning');
    expect(zoomed).toBe(0);
    expect(c.panel).toBe('menu');
    buttonNamed('New game').click();
    expect(modalKind()).toBe('newGame');
    keyed('modal-back')?.click();
    expect(modalKind()).toBe('menu');
    buttonNamed('Glossary').click();
    press(ui, 'Escape');
    expect(modalKind()).toBe('menu');
    // The menu has nothing before it: Escape closes it.
    expect(keyed('modal-back')).toBeNull();
    press(ui, 'Escape');
    expect(c.panel).toBe('none');
    for (const el of under) expect(el?.closest('[inert]')).toBeNull();
    // A tap beside a card closes it, with all cards before it.
    keyed('menu')?.click();
    buttonNamed('New game').click();
    root.querySelector<HTMLElement>('.over')?.click();
    expect(c.panel).toBe('none');
  });

  it('shows the rules and the glossary of units, enemy units and terrain', () => {
    const c = fresh();
    mount(c);
    const entries = () =>
      [...root.querySelectorAll<HTMLElement>('.glossary > li')].map((e) => e.dataset['entry']);
    keyed('menu')?.click();
    buttonNamed('How to play').click();
    expect(modalKind()).toBe('help');
    // The light markup of the texts is drawn, not shown.
    expect(modal()).toContain('Survive 10 waves. Your warehouse can take 3 hits.');
    expect([...root.querySelectorAll('.help kbd')].map((k) => k.textContent)).toContain('Space');
    expect(modal()).not.toMatch(/[*`]/);
    // Sappers are in no wave for now (DESIGN.md 6.12).
    expect(modal()).not.toContain('Mines');
    buttonNamed('Your units').click();
    expect(entries()).toEqual(['fpv', 'recon', 'outpost', 'truck', 'warehouse']);
    expect(root.querySelectorAll('.glossary .piecepic.own')).toHaveLength(5);
    expect(modal()).not.toMatch(/[*`]/);
    buttonNamed('Enemies').click();
    expect(new Set(entries())).toEqual(c.kindsInPlay);
    expect(entries()).not.toContain('sapper');
    expect(root.querySelectorAll('.glossary .piecepic.enemy')).toHaveLength(entries().length);
    buttonNamed('Terrain').click();
    expect(entries()).toEqual(['field', 'forest', 'ruins', 'river', 'ford', 'village']);
    // The menu's Glossary opens on the units; How to play opens on the rules again.
    keyed('modal-back')?.click();
    buttonNamed('Glossary').click();
    expect(entries()).toContain('fpv');
    keyed('modal-back')?.click();
    buttonNamed('How to play').click();
    expect(entries()).toEqual([]);
  });

  it('hides and shows the event feed and opens the field log from it', () => {
    const c = fresh();
    mount(c);
    buttonNamed('Events').click();
    expect(c.feedHidden).toBe(true);
    expect(root.querySelector('.feedlines')).toBeNull();
    // A routine order confirmation is not counted; the wave start is.
    buttonNamed('FPV spot').click();
    c.tapHex(c.view.buildable[0] ?? 0);
    expect(text('.feedtgl')).toBe('Events');
    c.dispatch({ type: 'startWave' });
    expect(text('.feedtgl')).toBe('Events · 1 new');
    buttonNamed('Events').click();
    expect(text('.feedlines')).toContain('Wave 1 begins.');
    expect(text('.feedlines')).not.toContain('FPV spot placed');
    expect(root.querySelectorAll('.feedlines .fl').length).toBeLessThanOrEqual(2);
    root.querySelector<HTMLButtonElement>('.feedlines')?.click();
    expect(sheetKind()).toBe('log');
    expect(text('.lgroup h3')).toBe('Wave 1 · Planning');
    // Important lines by default; "Show all" adds the routine ones.
    expect(text('.loglist')).toContain('Wave 1 begins.');
    expect(text('.loglist')).not.toContain('New game. Seed ui-test.');
    root.querySelector<HTMLInputElement>('.chk input')?.click();
    expect(c.logShowAll).toBe(true);
    expect(text('.loglist')).toContain('New game. Seed ui-test.');
    expect(root.querySelector<HTMLInputElement>('.chk input')?.checked).toBe(true);
  });

  it('explains disabled buttons when pressed, then the notice fades', () => {
    vi.useFakeTimers();
    const c = fromScenario({ phase: 'planning', supply: 4 });
    mount(c);
    const recon = root.querySelector<HTMLButtonElement>('[data-key="build-recon"]');
    expect(recon?.getAttribute('aria-disabled')).toBe('true');
    expect(recon?.title).toBe('Not enough supply (needs 10).');
    recon?.click();
    expect(c.mode.kind).toBe('none');
    expect(text('.toast')).toContain('Not enough supply (needs 10).');
    vi.advanceTimersByTime(NOTICE_MS + 10);
    expect(text('.toast')).toBe('');
  });

  it('keeps keyboard focus across re-renders', () => {
    const c = fresh();
    mount(c);
    c.togglePanel('menu');
    buttonNamed('Enemy memory').focus();
    buttonNamed('Enemy memory').click();
    expect(c.showMemory).toBe(true);
    const active = document.activeElement as HTMLElement | null;
    expect(active?.dataset['key']).toBe('memory');
    expect(active?.getAttribute('aria-checked')).toBe('true');
  });

  it('New game opens the size picker first, on the current size (DESIGN.md 6.14)', () => {
    const c = fresh('first');
    mount(c);
    c.togglePanel('menu');
    buttonNamed('New game').click();
    expect(c.seed).toBe('first');
    expect(modalKind()).toBe('newGame');
    expect(buttonNamed('Standard').getAttribute('aria-pressed')).toBe('true');
    // Nothing has been done in this game yet, so nothing would be lost.
    expect(modal()).not.toContain('ends the current game');
    c.closePanel();
    c.dispatch({ type: 'place', unit: 'outpost', hex: c.view.buildable[0] ?? 0 });
    c.togglePanel('newGame');
    buttonNamed('Large').click();
    expect(c.seed).toBe('first');
    expect(modal()).toContain('ends the current game');
    buttonNamed('START · Normal · 15 × 20').click();
    expect([c.view.width, c.view.height]).toEqual([15, 20]);
    expect(c.mapSize).toBe('large');
    // The new game opens on its intel brief.
    expect(c.panel).toBe('brief');
    c.togglePanel('menu');
    expect(text('[data-testid="seed"]')).toBe('first');
  });

  it('New game sets the difficulty and shows its numbers (DESIGN.md 6.29)', () => {
    const c = fresh('first');
    mount(c);
    c.togglePanel('newGame');
    const info = () => text('[data-testid="mode-info"]');
    expect(buttonNamed('Normal').getAttribute('aria-pressed')).toBe('true');
    expect(info()).toContain('Supply 30, +5/turn · warehouse 3 hits · 10 waves');
    buttonNamed('Easy').click();
    expect(info()).toContain('Supply 40, +7/turn · warehouse 4 hits · 10 waves');
    buttonNamed('Survival').click();
    expect(info()).toContain('endless waves');
    buttonNamed('Hard').click();
    expect(info()).toContain('Supply 25, +4/turn · warehouse 2 hits · 15 waves');
    buttonNamed('START · Hard · 11 × 15').click();
    expect(c.view).toMatchObject({ mode: 'hard', totalWaves: 15, supply: 25, warehouseHits: 2 });
    // The next game starts from the same choices.
    c.togglePanel('newGame');
    expect(buttonNamed('Hard').getAttribute('aria-pressed')).toBe('true');
  });

  it('the top bar and the rules of a survival game name no last wave', () => {
    const c = fresh('endless');
    mount(c);
    c.newGame('endless', 'standard', 'survival');
    c.closePanel();
    expect(root.querySelector('[data-key="wave"]')?.textContent).toBe('W1 · PLAN');
    c.togglePanel('help');
    expect(modal()).toContain('the waves keep growing');
  });

  it('the menu sets the speed of the animations, and it is saved', () => {
    const c = fromScenario({ units: [{ kind: 'fpv', at: [5, 9] }] });
    mount(c);
    expect(c.animation).toBe('normal');
    c.togglePanel('menu');
    buttonNamed('Fast').click();
    expect(c.animation).toBe('fast');
    expect(buttonNamed('Fast').getAttribute('aria-checked')).toBe('true');
    expect(buttonNamed('Normal').getAttribute('aria-checked')).toBe('false');
    buttonNamed('Off').click();
    expect(c.animation).toBe('off');
  });

  it('the menu turns the Speed readout on and off (docs/RENDERING.md)', () => {
    const c = fresh();
    const ui = mount(c);
    c.togglePanel('menu');
    expect(ui.readout.hidden).toBe(true);
    buttonNamed('Speed readout').click();
    expect(ui.readout.hidden).toBe(false);
    c.closePanel();
    expect(ui.readout.hidden).toBe(false);
    c.togglePanel('menu');
    buttonNamed('Speed readout').click();
    expect(ui.readout.hidden).toBe(true);
  });

  it('starts a game on a custom size set with the sliders', () => {
    const c = fresh('first');
    mount(c);
    c.togglePanel('newGame');
    buttonNamed('Custom').click();
    for (const [side, value] of [
      ['width', '8'],
      ['height', '30'],
    ] as const) {
      const slider = root.querySelector<HTMLInputElement>(`[data-key="map-${side}"]`);
      if (!slider) throw new Error('no slider');
      slider.value = value;
      slider.dispatchEvent(new Event('input'));
    }
    buttonNamed('START · Normal · 8 × 30').click();
    expect(c.mapSize).toEqual({ width: 8, height: 30 });
    expect(c.view.terrain).toHaveLength(240);
    // Reopened, the picker starts from the current custom size.
    c.togglePanel('newGame');
    expect(buttonNamed('Custom').getAttribute('aria-pressed')).toBe('true');
    expect(buttonNamed('START · Normal · 8 × 30')).toBeDefined();
  });

  it('shows rule text in an (i) popover', () => {
    const c = fresh();
    mount(c);
    const info = (): HTMLButtonElement | null =>
      root.querySelector<HTMLButtonElement>('.sheet .ibtn.info');
    info()?.click();
    expect(text('.pop')).toContain('Pick a unit, then tap a marked hex.');
    info()?.click();
    expect(root.querySelector<HTMLElement>('.pop')?.hidden).toBe(true);
  });
});

describe('planning orders (DESIGN.md 6.6)', () => {
  it('orders from the Orders rail without closing sheets, and undoes for free', () => {
    const c = fresh();
    const ui = mount(c);
    buttonNamed('Outpost').click();
    expect(c.mode).toEqual({ kind: 'build', unit: 'outpost' });
    expect(buttonNamed('Outpost').getAttribute('aria-pressed')).toBe('true');
    expect(text('[data-testid="rail-status"]')).toBe(
      'Tap a marked hex for outpost · tap the chip again to stop',
    );
    expect(root.classList.contains('aiming')).toBe(true);
    press(ui, 'Escape');
    expect(c.mode.kind).toBe('none');

    buttonNamed('Outpost').click();
    const hex = c.view.buildable[0];
    if (hex === undefined) throw new Error('nowhere to build');
    c.tapHex(hex);
    expect(c.view.units).toHaveLength(1);
    expect(c.view.supply).toBe(24);
    // The rail stays, still armed, and confirms the order with its timing.
    expect(sheetKind()).toBe('planning');
    expect(c.mode).toEqual({ kind: 'build', unit: 'outpost' });
    expect(text('[data-testid="rail-status"]')).toMatch(
      /^Outpost 1 ordered · travel \d+ · dig in 1$/,
    );
    expect(buttonNamed('START WAVE 1').textContent).toContain('1 order set off');
    // The truck chip buys a truck at once.
    buttonNamed('Truck').click();
    expect(c.view.supply).toBe(18);
    expect(text('[data-testid="rail-status"]')).toMatch(/^Truck/);
    c.undo();

    const undo = buttonNamed('Undo');
    expect(undo.getAttribute('aria-disabled')).toBeNull();
    undo.click();
    expect(c.view.units).toHaveLength(0);
    expect(c.view.supply).toBe(30);
    expect(c.log.some((l) => l.text.startsWith('Hidden outpost placed'))).toBe(false);
    expect(buttonNamed('Undo').getAttribute('aria-disabled')).toBe('true');
  });

  it('offers Move, Cancel order and Return to base with timing tags; each returns to the rail', () => {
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
    const back = buttonNamed('Return to base');
    expect(back.textContent).toMatch(/pack 1 · travel \d+ · \+6 on arrival/);
    back.click();
    expect(sheetKind()).toBe('planning');
    expect(text('[data-testid="rail-status"]')).toMatch(
      /^Outpost 1 returns to base · pack 1 · travel \d+ · \+6 on arrival$/,
    );
    c.select({ kind: 'unit', id: 1 });
    expect(sheet()).toContain('return ordered');
    buttonNamed('Cancel order').click();
    expect(sheetKind()).toBe('planning');
    c.select({ kind: 'unit', id: 1 });
    expect(sheet()).toContain('ready');
    buttonNamed('Move').click();
    expect(c.mode).toEqual({ kind: 'move', unitId: 1 });
    expect(text('.modebar')).toContain('Tap a hex for Outpost 1');
    c.tapHex(4 * c.view.width + 3);
    expect(sheetKind()).toBe('planning');
    expect(text('[data-testid="rail-status"]')).toMatch(
      /^Outpost 1 will move · pack 1 · travel \d+ · dig in 1$/,
    );
    c.select({ kind: 'unit', id: 1 });
    expect(sheet()).toContain('move ordered');
    expect(buttonNamed('Change destination').textContent).toMatch(/pack 1 · travel \d+ · dig in 1/);

    // A planned unit: change its hex for free or cancel it for a full refund.
    c.select({ kind: 'unit', id: 2 });
    expect(sheet()).toContain('placement ordered');
    expect(() => buttonNamed('Return to base')).toThrow();
    expect(buttonNamed('Change hex').textContent).toMatch(/travel \d+ · dig in 1/);
    const cancel = buttonNamed('Cancel order');
    expect(cancel.textContent).toContain('free · +8 back');
    cancel.click();
    expect(c.view.units).toHaveLength(1);
    expect(c.log.at(-1)?.text).toBe('FPV spot placement cancelled (+8 supply).');
  });
});

describe('auto-strike (DESIGN.md 6.22)', () => {
  const spots: ScenarioSpec = {
    units: [
      { kind: 'fpv', at: [5, 9] },
      { kind: 'fpv', at: [4, 9] },
    ],
    // Armor takes more than one hit: one strike never ends it.
    enemies: [
      { kind: 'armor', at: [5, 6], detected: true },
      { kind: 'armor', at: [4, 6], detected: true },
    ],
    queue: LATER,
  };
  const launches = (c: GameController): number =>
    c.view.units.reduce((n, u) => n + (u.kind === 'fpv' ? u.launches : 0), 0);
  const step = (n = 1): void => {
    vi.advanceTimersByTime(n * AUTO_STEP_MS);
  };

  it('one tap strikes with every spot, one after another, then ends the turn', () => {
    vi.useFakeTimers();
    const c = fromScenario(spots);
    mount(c);
    expect(keyed('auto-strike')?.getAttribute('aria-label')).toBe('Auto-strike · 2');
    expect(text('[data-key="auto-strike"] .count')).toBe('2');
    keyed('auto-strike')?.click();
    expect(text('.waiting')).toBe('Striking · tap to stop');
    expect(launches(c)).toBe(0);
    step();
    expect(launches(c)).toBe(1);
    // Nothing is selected in between: the map stays free.
    expect(c.selection).toBeNull();
    step();
    expect(launches(c)).toBe(2);
    expect(c.view.turn).toBe(1);
    step();
    // No question: nothing was left to strike.
    expect(c.view.turn).toBe(2);
    expect(c.question).toBeNull();
    expect(c.autoStriking).toBe(false);
    expect(keyed('auto-stop')).toBeNull();
    step(5);
    expect(c.view.turn).toBe(2);
  });

  it('a tap anywhere stops it before the next strike; the turn stays open', () => {
    vi.useFakeTimers();
    const c = fromScenario(spots);
    const ui = mount(c);
    const layer = root.querySelector<HTMLElement>('.alertover');
    keyed('auto-strike')?.click();
    expect(layer?.hidden).toBe(false);
    // The second tap of a double tap on the button does not count.
    layer?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(c.autoStriking).toBe(true);
    step();
    layer?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(c.autoStriking).toBe(false);
    expect(layer?.hidden).toBe(true);
    step(5);
    expect(launches(c)).toBe(1);
    expect(c.view.turn).toBe(1);
    // The keyboard does the same: A starts it, Escape stops it.
    press(ui, 'a');
    expect(c.autoStriking).toBe(true);
    press(ui, 'Escape');
    step(5);
    expect(launches(c)).toBe(1);
    expect(c.view.turn).toBe(1);
  });

  it('leaves the turn open while an enemy unit could hit the warehouse next', () => {
    vi.useFakeTimers();
    const c = fromScenario({
      units: [{ kind: 'fpv', at: [5, 9] }],
      enemies: [{ kind: 'armor', at: [5, 11], detected: true }],
      queue: LATER,
    });
    mount(c);
    keyed('auto-strike')?.click();
    step(5);
    expect(launches(c)).toBe(1);
    expect(c.view.turn).toBe(1);
    expect(text('.toast')).toContain('can reach the warehouse next. The turn is still yours.');
    keyed('main')?.click();
    expect(c.view.turn).toBe(2);
  });

  it('ends with the wave when the last enemy unit is destroyed', () => {
    vi.useFakeTimers();
    const c = fromScenario({
      units: [5, 4, 6, 3].map((col) => ({ kind: 'fpv', at: [col, 9] })),
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
    mount(c);
    keyed('auto-strike')?.click();
    step(5);
    expect(c.autoStriking).toBe(false);
    expect(c.view.phase).toBe('planning');
    expect(c.panel).toBe('brief');
  });

  it('is offered only with a target in reach and nothing selected', () => {
    const c = fromScenario({ ...spots, enemies: [{ kind: 'armor', at: [5, 2], detected: true }] });
    const ui = mount(c);
    expect(keyed('auto-strike')).toBeNull();
    press(ui, 'a');
    expect(c.autoStriking).toBe(false);
    const near = fromScenario(spots);
    mount(near);
    near.select({ kind: 'unit', id: 1 });
    expect(keyed('auto-strike')).toBeNull();
    near.select(null);
    expect(keyed('auto-strike')).not.toBeNull();
  });
});

describe('the Trucks button (DESIGN.md 6.33)', () => {
  const spec: ScenarioSpec = {
    supply: 20,
    units: [
      { kind: 'fpv', at: [5, 9], stock: 0 },
      { kind: 'fpv', at: [4, 10], stock: 1 },
    ],
    queue: [{ kind: 'infantry', sector: 'N' }],
  };
  const open = (over: ScenarioSpec): GameController => {
    const c = new GameController({ initialState: scenario({ ...spec, ...over }), store: null });
    mount(c);
    return c;
  };
  const trucks = (): HTMLButtonElement | null => root.querySelector('.dock .trucks');

  it('is red without trucks, and orange once one is on order', () => {
    const c = open({ trucks: [] });
    expect(trucks()?.textContent).toBe('0/0No trucks');
    expect(trucks()?.classList).toContain('none');
    trucks()?.click();
    expect(root.querySelector('.sheet')?.textContent).toContain('No trucks: nothing gets deliv');
    c.dispatch({ type: 'buyTruck' });
    expect(trucks()?.textContent).toBe('0/0On order');
    expect(trucks()?.classList).toContain('ordered');
    expect(root.querySelector('.sheet')?.textContent).toContain('Your truck arrives next turn');
  });

  it('is orange while units wait for a free truck', () => {
    open({ trucks: [{}] });
    expect(trucks()?.textContent).toBe('1/11 waiting');
    expect(trucks()?.classList).toContain('short');
    expect(trucks()?.getAttribute('aria-label')).toBe(
      'Trucks: 1 of 1 idle; 1 unit waiting for a free truck',
    );
    trucks()?.click();
    expect(root.querySelector('.sheet')?.textContent).toContain(
      '1 unit waiting, no free truck. One more would help.',
    );
  });

  it('looks as always when there are enough', () => {
    open({ trucks: [{}, {}] });
    expect(trucks()?.textContent).toBe('2/2Trucks');
    expect(trucks()?.classList).toContain('ok');
  });
});

describe('questions before the turn goes on (DESIGN.md 6.19)', () => {
  const card = (): Element | null => root.querySelector('[data-testid="question"]');
  const main = (): void => {
    keyed('main')?.click();
  };
  const inReach: ScenarioSpec = {
    units: [
      { kind: 'fpv', at: [5, 9] },
      { kind: 'fpv', at: [1, 13] },
      { kind: 'fpv', at: [6, 9], stock: 0 },
    ],
    enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
  };

  it('End turn asks while an FPV spot can still strike an enemy unit', () => {
    const c = fromScenario(inReach);
    const ui = mount(c);
    main();
    expect(c.view.turn).toBe(1);
    // It names the spots that can: not the one out of reach, nor the empty one.
    expect(card()?.textContent).toContain('You still have units that can target enemies: FPV 1.');
    expect(card()?.textContent).toContain('Are you sure you want to end your turn?');
    // Nothing under it reacts.
    expect(root.querySelector('.stage')?.hasAttribute('inert')).toBe(true);
    expect(root.querySelector('.col')?.hasAttribute('inert')).toBe(true);
    for (const k of ['t', 'l', 'm', ' ']) expect(press(ui, k)).toBe(true);
    expect(c.panel).toBe('none');
    // No, Escape and a tap beside the card go back to the turn.
    keyed('question-no')?.click();
    expect(card()).toBeNull();
    expect(root.querySelector('.stage')?.hasAttribute('inert')).toBe(false);
    main();
    press(ui, 'Escape');
    expect(card()).toBeNull();
    main();
    root.querySelector<HTMLElement>('.alertover')?.click();
    expect(card()).toBeNull();
    expect(c.view.turn).toBe(1);
    // Yes ends it.
    main();
    keyed('question-yes')?.click();
    expect(c.question).toBeNull();
    expect(c.view.turn).toBe(2);
  });

  it('No is the default: on the right, primary, and what Enter answers', () => {
    const c = fromScenario(inReach);
    const ui = mount(c);
    press(ui, 'Enter');
    const answers = [...(card()?.querySelectorAll('button') ?? [])];
    expect(answers.map((b) => b.dataset['key'])).toEqual(['question-yes', 'question-no']);
    expect(answers.map((b) => b.classList.contains('primary'))).toEqual([false, true]);
    press(ui, 'Enter');
    expect(card()).toBeNull();
    expect(c.view.turn).toBe(1);
  });

  it('End turn from the keyboard: Enter asks, Y is Yes', () => {
    const c = fromScenario(inReach);
    const ui = mount(c);
    press(ui, 'Enter');
    press(ui, 'y');
    expect(card()).toBeNull();
    expect(c.view.turn).toBe(2);
  });

  it('End turn does not ask for a mine, a hidden outpost or a used spot', () => {
    const c = fromScenario({
      units: [
        { kind: 'fpv', at: [5, 9], stock: 0 },
        { kind: 'fpv', at: [2, 9] },
        { kind: 'outpost', at: [8, 5], holdFire: true },
      ],
      enemies: [{ kind: 'infantry', at: [8, 4], detected: true }],
      queue: LATER,
      mines: [{ at: [2, 7], revealed: true }],
    });
    mount(c);
    main();
    expect(card()).toBeNull();
    expect(c.view.turn).toBe(2);
  });

  it('Start wave asks while the supply pays for a game unit or a truck', () => {
    const c = fresh();
    mount(c);
    main();
    expect(c.view.phase).toBe('planning');
    expect(card()?.textContent).toContain('You still have available resources: 30 supply.');
    expect(card()?.textContent).toContain('Start the wave anyway?');
    keyed('question-no')?.click();
    expect(c.view.phase).toBe('planning');
    main();
    keyed('question-yes')?.click();
    expect(c.view.phase).toBe('wave');
    // With too little for the cheapest order, the wave starts at once.
    const poor = fromScenario({ phase: 'planning', supply: 5, queue: LATER });
    mount(poor);
    main();
    expect(card()).toBeNull();
    expect(poor.view.phase).toBe('wave');
  });
});

describe('a press and a turn are seen (DESIGN.md 6.19)', () => {
  it('puts a pressed button down until it is let go', () => {
    mount(fresh());
    const fire = (el: EventTarget | null, type: string): void => {
      el?.dispatchEvent(new Event(type, { bubbles: true }));
    };
    const main = keyed('main');
    fire(main?.querySelector('.lbl') ?? null, 'pointerdown');
    expect(main?.classList.contains('down')).toBe(true);
    fire(window, 'pointerup');
    expect(main?.classList.contains('down')).toBe(false);
    // A disabled button does not move.
    fire(keyed('undo'), 'pointerdown');
    expect(root.querySelector('.down')).toBeNull();
  });

  it('flashes the main button and names the turn when it goes on', () => {
    const c = fromScenario({ units: [], enemies: [{ kind: 'infantry', at: [1, 1] }] });
    mount(c);
    expect(text('.turntag')).toBe('');
    expect(root.querySelector('.fired')).toBeNull();
    keyed('main')?.click();
    expect(text('.turntag b')).toBe('Turn 2');
    expect(keyed('main')?.classList.contains('fired')).toBe(true);
    expect(root.querySelector('.wavepill')?.classList.contains('fired')).toBe(true);
    // Once: a later render does not flash again.
    c.togglePanel('trucks');
    expect(root.querySelector('.fired')).toBeNull();
    root.querySelector('.turntag')?.dispatchEvent(new Event('animationend'));
    expect(text('.turntag')).toBe('');
    // A new wave names the wave.
    const next = fromScenario({ phase: 'planning', supply: 0, queue: LATER });
    mount(next);
    keyed('main')?.click();
    expect(text('.turntag b')).toBe('Wave 1');
  });
});

describe('the results of an action that plays on the map', () => {
  it('come to the feed after it; then a search goes on with its target', () => {
    vi.useFakeTimers();
    try {
      const c = fromScenario({
        units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
        enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
        queue: LATER,
      });
      const ui = mount(c);
      ui.map = { ...ui.map, playing: () => 800 };
      c.dispatch({ type: 'strike', unitId: 1, enemyId: c.view.enemies[0]?.id ?? 0 });
      expect(text('.feedlines')).not.toContain('FPV 1');
      vi.advanceTimersByTime(799);
      expect(text('.feedlines')).not.toContain('FPV 1');
      vi.advanceTimersByTime(1);
      expect(text('.feedlines')).toContain('FPV 1');

      // Ended by a tap: told at once.
      const again = fromScenario({
        units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
        queue: LATER,
      });
      const shell = mount(again);
      shell.map = { ...shell.map, playing: () => 800 };
      again.beginScout(1, 6 * 11 + 5);
      again.confirmScout();
      expect(text('.feedlines')).not.toContain('FPV 1');
      shell.tellResults();
      expect(text('.feedlines')).toContain('FPV 1 searched');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('notice popups', () => {
  it('wait until the turn has played on the map; a tap or Enter shows them at once', () => {
    vi.useFakeTimers();
    const skip = vi.fn();
    try {
      const lossNow = (): { c: GameController; ui: UiShell } => {
        const c = fromScenario({
          units: [{ kind: 'fpv', at: [1, 8], stock: 0 }],
          trucks: [{ at: [5, 12], target: [1, 8], cargo: 2 }],
          enemies: [{ kind: 'infantry', at: [5, 11] }],
          supply: 0,
        });
        const ui = mount(c);
        ui.map = { ...ui.map, playing: () => 800, skip };
        c.dispatch({ type: 'endTurn' });
        return { c, ui };
      };
      const card = (): Element | null => root.querySelector('[data-testid="alert"]');
      lossNow();
      expect(card()).toBeNull();
      vi.advanceTimersByTime(800);
      expect(card()).not.toBeNull();
      expect(skip).not.toHaveBeenCalled();

      const second = lossNow();
      press(second.ui, 'Enter');
      expect(skip).toHaveBeenCalledTimes(1);
      expect(card()).not.toBeNull();
      expect(second.c.alert).not.toBeNull();

      const third = lossNow();
      root.querySelector<HTMLElement>('.alertover')?.click();
      expect(card()).not.toBeNull();
      expect(third.c.alert).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a loss opens a notice above everything; Enter closes it before any shortcut', () => {
    const c = fromScenario({
      units: [{ kind: 'fpv', at: [1, 8], stock: 0 }],
      trucks: [{ at: [5, 12], target: [1, 8], cargo: 2 }],
      enemies: [{ kind: 'infantry', at: [5, 11] }],
      supply: 0,
    });
    const ui = mount(c);
    expect(root.querySelector('[data-testid="alert"]')).toBeNull();
    c.dispatch({ type: 'endTurn' });
    expect(text('[data-testid="alert"] h2')).toBe('Losses this turn');
    expect(text('[data-testid="alert"]')).toContain('Truck 1 (overrun).');
    const turn = c.view.turn;
    press(ui, 'Enter');
    expect(c.alert).toBeNull();
    expect(root.querySelector('[data-testid="alert"]')).toBeNull();
    // Enter closed the notice only: no turn was ended.
    expect(c.view.turn).toBe(turn);
    // The menu turns notices off.
    c.togglePanel('menu');
    buttonNamed('Pause on alerts').click();
    expect(c.pauseOnAlerts).toBe(false);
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

  it('says so when the truck fleet is complete, instead of an order button', () => {
    const c = fromScenario({ ...spec, trucks: 4 });
    mount(c);
    c.togglePanel('trucks');
    expect(sheet()).toContain('Fleet complete: 4 trucks.');
    expect(keyed('buy-truck')).toBeNull();
  });

  it('shows no sheet with nothing selected, END TURN and the trucks overview', () => {
    const c = fromScenario(spec);
    const ui = mount(c);
    expect(root.querySelector<HTMLElement>('.sheet')?.hidden).toBe(true);
    expect(text('.wavepill')).toBe('W1/10 · T1');
    expect(buttonNamed('END TURN').getAttribute('aria-disabled')).toBeNull();
    press(ui, 't');
    expect(sheetKind()).toBe('trucks');
    expect(sheet()).toContain('1 of 1 idle · up to 4');
    expect(sheet()).toContain('Truck 1 idle');
    expect(sheet()).toContain('leaves for FPV 1 at the end of the turn');
    expect(text('.qrow')).toContain('FPV 1 2/4');
    expect(text('.qrow')).toContain('Truck 1 · this turn');
    // Ordering a truck comes first, before the list of trucks (DESIGN.md 6.30).
    const order = buttonNamed('Order truck 2');
    expect(order.textContent).toContain('6 supply · arrives next turn');
    expect(order.classList.contains('primary')).toBe(true);
    expect(root.querySelector('.trklist')?.previousElementSibling).toBe(order);
    buttonNamed('Hold convoy').click();
    expect(c.view.holdConvoy).toBe(true);
    expect(text('.qrow')).toContain('convoy on hold');
    buttonNamed('Undo').click();
    expect(c.view.holdConvoy).toBe(false);
  });

  it('one target panel: tapping the enemy previews the best spot; STRIKE confirms', () => {
    const c = fromScenario(spec);
    const ui = mount(c);
    const enemy = c.view.enemies[0];
    if (!enemy) throw new Error('no visible enemy');
    c.tapHex(enemy.hex);
    expect(sheetKind()).toBe('target');
    expect(text('.sh-title')).toContain('Armor');
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    expect(c.target).toEqual({ kind: 'enemy', id: enemy.id });
    const chip = buttonNamed('FPV 1 · 75% · 2');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    const strike = buttonNamed('STRIKE 75%');
    expect(strike.classList.contains('strike')).toBe(true);
    expect(strike.textContent).toContain('from FPV 1 · uses 1 of 2 drones');
    // While STRIKE is shown, END TURN drops to the secondary tier.
    expect(buttonNamed('END TURN').classList.contains('secondary')).toBe(true);
    press(ui, ' ');
    expect(c.log.some((l) => /^FPV 1 (hit|missed)/.test(l.text))).toBe(true);
    // The armor survives: the panel stays open, the spot shows as used and
    // no spot is left this turn.
    expect(sheetKind()).toBe('target');
    expect(c.selection).toEqual({ kind: 'enemy', id: enemy.id });
    expect(buttonNamed('FPV 1 · used').classList.contains('off')).toBe(true);
    // The hidden outpost next to it can still make a surprise attack (DESIGN.md 6.10).
    expect(sheet()).toContain('Tap the hidden outpost for a surprise attack');
    buttonNamed('Outpost 1 · 50% · surprise').click();
    expect(buttonNamed('ATTACK 50%').textContent).toContain('reveals Outpost 1');
    press(ui, ' ');
    expect(c.log.some((l) => l.text.startsWith('Outpost 1, surprise attack on the armor'))).toBe(
      true,
    );
    expect(() => buttonNamed(/^STRIKE/)).toThrow();
    c.select({ kind: 'unit', id: 1 });
    expect(sheet()).toContain('Already launched this turn.');
    // A strike cannot be undone.
    expect(c.canUndo).toBe(false);
  });

  it('lists targets in reach with keys, and switches the acting spot', () => {
    const c = fromScenario({
      units: [
        { kind: 'fpv', at: [5, 9] },
        { kind: 'fpv', at: [6, 9] },
      ],
      enemies: [{ kind: 'armor', at: [5, 6], detected: true }],
    });
    const ui = mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(sheet()).toContain('Targets in reach · 1');
    expect(text('.trow')).toContain('Armor · Open field75%');
    press(ui, '1');
    expect(c.target?.kind).toBe('enemy');
    expect(sheetKind()).toBe('target');
    // Spot first: that spot is previewed; one tap on a chip switches it.
    expect(buttonNamed('FPV 1 · 75%').getAttribute('aria-pressed')).toBe('true');
    expect(text('.spotchips')).toContain('FPV 2 · 75% · 2');
    buttonNamed('FPV 2 · 75%').click();
    expect(c.selection).toEqual({ kind: 'unit', id: 2 });
    expect(c.target?.kind).toBe('enemy');
    expect(buttonNamed('STRIKE 75%').textContent).toContain('from FPV 2');
    press(ui, 'Escape');
    expect(c.target).toBeNull();
    expect(c.selection).toEqual({ kind: 'unit', id: 2 });
    press(ui, 'Escape');
    expect(c.selection).toBeNull();
  });

  it('plans a mission with the bar in place of END TURN (DESIGN.md 6.15)', () => {
    const c = fromScenario({
      ...spec,
      enemies: [{ kind: 'aa', at: [5, 6], detected: true }],
    });
    const ui = mount(c);
    const at = (col: number, row: number): number => row * c.view.width + col;
    expect(keyed('uav-waiting')?.textContent).toBe('Wing 1: UAV has no mission');
    keyed('uav-waiting')?.click();
    expect(c.selection).toEqual({ kind: 'unit', id: 2 });
    expect(sheet()).toContain('UAV ready');
    buttonNamed('Plan mission').click();
    // The button is gone: the bar takes over, so a second tap cannot leave the mode.
    expect(c.mode).toEqual({ kind: 'plan', unitId: 2 });
    expect(root.querySelector('.sheet')?.hasAttribute('hidden')).toBe(true);
    expect(() => buttonNamed('END TURN')).toThrow();
    expect(text('.modebar')).toContain('Tap point 1');
    c.tapHex(at(5, 7));
    c.tapHex(at(3, 9));
    expect(text('.modebar')).toContain('Tap point 3');
    buttonNamed('Undo').click();
    expect(text('.modebar')).toContain('Tap point 2');
    buttonNamed('Clear').click();
    expect(text('.modebar')).toContain('Tap point 1');
    buttonNamed('Undo').click();
    c.tapHex(at(3, 9));
    // Enter is Done here, not End turn.
    press(ui, 'Enter');
    expect(c.mode.kind).toBe('none');
    expect(c.view.turn).toBe(1);
    expect(buttonNamed('END TURN')).toBeDefined();
    expect(sheet()).toContain('Launches to point 1 of 2');
    expect(text('.aawarn')).toBe('Danger: next area in AA range · 30% a turn');
    expect(buttonNamed('Auto-launch').getAttribute('aria-checked')).toBe('true');

    // Wait for order: nothing flies until Launch mission.
    buttonNamed('Wait for order').click();
    expect(sheet()).toContain('Waits for your order');
    c.select(null);
    expect(keyed('uav-waiting')?.textContent).toBe('Wing 1: UAV waits for launch');
    c.select({ kind: 'unit', id: 2 });
    buttonNamed('Launch mission').click();
    // Nothing more to set: the sheet closes, and nothing waits any more.
    expect(c.selection).toBeNull();
    expect(keyed('uav-waiting')).toBeNull();
    c.select({ kind: 'unit', id: 2 });
    expect(text('.frag')).toBe('Launch orderedNext turn');
    buttonNamed('Cancel order').click();
    expect(text('.frag')).toBe('UAV readyWaits for your order');
    expect(() => buttonNamed('Cancel order')).toThrow();
  });

  /** An enemy unit still to come, so the wave goes on. */
  const later: ScenarioSpec['queue'] = [{ kind: 'infantry', sector: 'W' }];

  it('mentions waiting UAVs during a wave only, not in planning', () => {
    const wing = {
      kind: 'recon',
      at: [5, 11],
      autoLaunch: false,
      mission: [[5, 8]],
    } as const;
    const planning = fromScenario({ phase: 'planning', units: [wing], queue: later });
    mount(planning);
    planning.select(null);
    expect(text('.waiting')).toBe('');
    const wave = fromScenario({ units: [wing], queue: later });
    mount(wave);
    wave.select(null);
    expect(text('.waiting')).toBe('UnitsWing 1: UAV waits for launch');
  });

  it('buys units during a wave with the Units button (DESIGN.md 6.31)', () => {
    const c = fromScenario({ supply: 30, units: [], queue: later });
    mount(c);
    c.select(null);
    buttonNamed('Units').click();
    expect(text('.sheet')).toContain('set off when you end the turn');
    buttonNamed('Outpost').click();
    c.tapHex(10 * c.view.width + 5);
    expect(text('[data-testid="rail-status"]')).toMatch(/^Outpost 1 ordered · ready T\d+$/);
    root.querySelector<HTMLButtonElement>('.sheet [aria-label="Close"]')?.click();
    expect(c.panel).toBe('none');
    expect(c.mode.kind).toBe('none');
  });

  it('moves a unit during a wave from its sheet, and the order can be cancelled', () => {
    const c = fromScenario({ units: [{ kind: 'outpost', at: [5, 9] }], queue: later });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    buttonNamed('Move').click();
    expect(c.mode).toEqual({ kind: 'move', unitId: 1 });
    expect(text('.mbtext')).toContain('free to change until you end the turn');
    c.tapHex(10 * c.view.width + 5);
    c.select({ kind: 'unit', id: 1 });
    expect(text('.frag')).toMatch(/^move ordered · ready T\d+$/);
    buttonNamed('Cancel order').click();
    expect(c.view.units[0]?.destination).toBeNull();
  });

  it('shows the next step and the mission settings in planning too', () => {
    const c = fromScenario({
      phase: 'planning',
      units: [
        { kind: 'recon', at: [5, 11], mission: [[5, 8]] },
        { kind: 'recon', at: [3, 11], uav: { status: 'lost', ordered: false } },
      ],
      queue: later,
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(text('.frag')).toBe('Launches to point 1 of 1Wave start');
    buttonNamed('Wait for order').click();
    expect(c.view.units[0]).toMatchObject({ autoLaunch: false });
    expect(text('.frag')).toBe('UAV readyWaits for your order');
    buttonNamed('Fly through').click();
    expect(c.view.units[0]).toMatchObject({ watchContacts: false });
    c.select({ kind: 'unit', id: 2 });
    expect(sheet()).toContain('A new UAV is ordered at Start wave · 4 supply.');
  });

  it('closes the sheet of a wing on Auto when End turn launches its UAV', () => {
    const c = fromScenario({
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          mission: [
            [5, 8],
            [3, 9],
          ],
        },
      ],
      queue: later,
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    c.dispatch({ type: 'endTurn' });
    expect(c.selection).toBeNull();
    // Once it is up, the sheet stays open from turn to turn.
    c.select({ kind: 'unit', id: 1 });
    c.dispatch({ type: 'endTurn' });
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
  });

  it('a UAV that follows: says which unit, and Resume mission and Stay here steer it', () => {
    const at = (col: number, row: number): number => row * 11 + col;
    const c = fromScenario({
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          uav: { status: 'flying', center: at(5, 8), turnsLeft: 5 },
          mission: [
            [5, 8],
            [3, 9],
          ],
          lastPoint: [5, 8],
        },
      ],
      enemies: [{ kind: 'infantry', at: [5, 7], detected: true }],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(text('.frag')).toBe('Follows: Infantry');
    buttonNamed('Resume mission').click();
    expect(text('.frag')).toBe('Flies to point 2 of 2Next turn');
    buttonNamed('Stay here').click();
    expect(text('.frag')).toBe('Stays at this spotPaused');
    buttonNamed('Resume mission').click();
    c.undo();
    c.undo();
    c.undo();
    buttonNamed('Fly through').click();
    expect(buttonNamed('Follow').getAttribute('aria-checked')).toBe('false');
    expect(sheet()).toContain('Flies to point 2 of 2');
    buttonNamed('Go to spot').click();
    expect(text('.modebar')).toContain('Tap the new spot');
    buttonNamed('Cancel').click();
    expect(c.mode.kind).toBe('none');
  });

  it('a target panel offers every wing in reach to follow it (DESIGN.md 6.27)', () => {
    const at = (col: number, row: number): number => row * 11 + col;
    const c = fromScenario({
      units: [
        { kind: 'recon', at: [5, 11] },
        {
          kind: 'recon',
          at: [4, 11],
          uav: { status: 'flying', center: at(4, 8), turnsLeft: 4 },
          watchContacts: false,
        },
        { kind: 'recon', at: [6, 11], uav: { status: 'recharging', turnsLeft: 2 } },
      ],
      enemies: [{ kind: 'raider', at: [5, 7], detected: true }],
    });
    const id = c.view.enemies[0]?.id ?? 0;
    mount(c);
    c.select({ kind: 'enemy', id });
    const chips = (): string[] =>
      [...root.querySelectorAll('.followrow .btn')].map(
        (b) => `${b.textContent} ${b.getAttribute('aria-pressed') ?? ''}`,
      );
    expect(text('.followrow .lbl')).toBe('Follow with');
    expect(chips()).toEqual(['Wing 1 false', 'Wing 2 false']);
    keyed('follow-1')?.click();
    expect(chips()).toEqual(['Wing 1 true', 'Wing 2 false']);
    // One UAV per enemy unit: another wing takes it over.
    keyed('follow-2')?.click();
    expect(chips()).toEqual(['Wing 1 false', 'Wing 2 true']);
    c.select({ kind: 'unit', id: 2 });
    expect(text('.frag')).toBe('Will follow: RaiderNext turn');
    // A second tap cancels the order.
    c.select({ kind: 'enemy', id });
    keyed('follow-2')?.click();
    expect(chips()).toEqual(['Wing 1 false', 'Wing 2 false']);
    // Without a mission, a UAV that follows has a button to stop.
    keyed('follow-2')?.click();
    c.dispatch({ type: 'endTurn' });
    c.select({ kind: 'unit', id: 2 });
    if (c.view.enemies.some((e) => e.id === id)) {
      expect(text('.frag')).toBe('Follows: Raider');
    } else {
      expect(text('.frag')).toBe('Searches: RaiderTarget lost');
    }
    buttonNamed('Stop following').click();
    expect(text('.frag')).toBe('UAV in the air');
  });

  it('says how many mission points a move left out of range', () => {
    const c = fromScenario({
      ...spec,
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          mission: [
            [5, 8],
            [5, 2],
          ],
        },
      ],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(sheet()).toContain('1 of 2 points out of range: skipped');
    expect(sheet()).toContain('Launches to point 1 of 2');
  });

  it('a UAV that stays in AA range is marked in danger; a lost one is ordered by itself', () => {
    const at = (col: number, row: number): number => row * 11 + col;
    const c = fromScenario({
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          uav: { status: 'flying', center: at(5, 8), turnsLeft: 5 },
          mission: [[5, 8]],
          lastPoint: [5, 8],
        },
        {
          kind: 'recon',
          at: [3, 11],
          uav: { status: 'lost', ordered: false },
          mission: [[3, 9]],
          autoLaunch: false,
        },
      ],
      enemies: [{ kind: 'aa', at: [5, 6], detected: true }],
      queue: later,
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(text('.aawarn')).toBe('UAV in danger: in AA range · 30% a turn');
    c.select({ kind: 'unit', id: 2 });
    expect(text('.frag')).toBe('UAV lost');
    expect(sheet()).toContain('A new UAV is ordered at End turn · 4 supply.');
    expect(buttonNamed('Wait for order').getAttribute('aria-checked')).toBe('true');
    // No switch and no button: it is always ordered (DESIGN.md 6.15).
    expect(() => buttonNamed(/order UAV/i)).toThrow();
    expect(() => buttonNamed('Order new UAV')).toThrow();
    c.dispatch({ type: 'endTurn' });
    c.select({ kind: 'unit', id: 2 });
    // The truck brought it; it waits, although the mission is kept.
    expect(text('.frag')).toBe('UAV readyWaits for your order');
  });

  it('a flying UAV: Go to spot and Recall, a second Recall explains itself', () => {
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
    expect(text('.frag')).toBe('New spot orderedNext turn');
    // The battery, and what a recall would bring: 1 turn of recharge, not 3.
    expect(text('.battery')).toBe('4/6 turns leftRecall: ready in 1 turn');
    expect(root.querySelectorAll('.turnbar i')).toHaveLength(6);
    expect(root.querySelectorAll('.turnbar i.full')).toHaveLength(4);
    expect(buttonNamed('Recall').textContent).toContain('saves 2 turns');
    buttonNamed('Recall').click();
    expect(sheet()).toContain('Recall ordered');
    buttonNamed('Recall').click();
    expect(text('.toast')).toContain('That order is already planned.');
  });

  it('Recall switches When ready to Wait for order; Cancel order switches it back', () => {
    const at = (col: number, row: number): number => row * 11 + col;
    const c = fromScenario({
      units: [
        {
          kind: 'recon',
          at: [5, 11],
          uav: { status: 'flying', center: at(5, 8), turnsLeft: 4 },
          mission: [[5, 8]],
          lastPoint: [5, 8],
        },
      ],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    const lit = (label: string) => buttonNamed(label).getAttribute('aria-checked');
    expect(lit('Auto-launch')).toBe('true');
    buttonNamed('Recall').click();
    expect(text('.frag')).toBe('Recall orderedNext turn');
    expect(lit('Wait for order')).toBe('true');
    buttonNamed('Cancel order').click();
    expect(lit('Auto-launch')).toBe('true');
  });

  it('describes an outpost, a truck, the warehouse and a hex', () => {
    const c = fromScenario({
      ...spec,
      trucks: [{ at: [5, 10], target: [5, 9], cargo: 2 }, {}],
    });
    mount(c);
    c.select({ kind: 'unit', id: 3 });
    expect(sheet()).toContain('Outpost 1');
    expect(sheet()).toContain('hidden');
    const hold = buttonNamed('Hold fire');
    expect(hold.getAttribute('aria-checked')).toBe('false');
    hold.click();
    expect(buttonNamed('Hold fire').getAttribute('aria-checked')).toBe('true');
    c.select({ kind: 'truck', id: 4 });
    expect(sheet()).toContain('Truck 1');
    expect(sheet()).toContain('To FPV 1, 2 crates');
    expect(sheet()).toMatch(/arrives in \d+ turn/);
    expect(buttonNamed('Recall').getAttribute('aria-disabled')).toBeNull();
    c.select({ kind: 'warehouse' });
    expect(sheet()).toContain('3/3 hits left · +5 a turn');
    c.select({ kind: 'hex', hex: 3 * c.view.width + 2 });
    expect(sheet()).toMatch(/Open field|Forest|Ruins|River|Ford|Village/);
  });

  it('ends the turn with Enter, groups the field log by turn', () => {
    const c = fromScenario(spec);
    const ui = mount(c);
    // FPV 1 has a target: Enter asks first, and Y is Yes.
    expect(press(ui, 'Enter')).toBe(true);
    expect(press(ui, 'y')).toBe(true);
    expect(c.view.turn).toBe(2);
    c.togglePanel('log');
    const titles = [...root.querySelectorAll('.lgroup h3')].map((h) => h.textContent);
    expect(titles[0]).toBe('Wave 1 · Turn 1 · Enemy turn');
  });
});

describe('UAV states (docs/UI.md section 4)', () => {
  it('shows a recharging wing with a progress bar instead of Launch', () => {
    const c = fromScenario({
      turn: 16,
      units: [{ kind: 'recon', at: [5, 11], uav: { status: 'recharging', turnsLeft: 2 } }],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(text('.frag')).toBe('UAV recharging');
    expect(text('.battery')).toBe('Turn 2 of 3 · ready T18');
    expect(root.querySelector('.turnbar')?.getAttribute('aria-valuenow')).toBe('2');
    expect(() => buttonNamed('Launch mission')).toThrow();
    expect(() => buttonNamed('Order new UAV')).toThrow();
  });

  it('marks a UAV on its last turn and feeds the warning once', () => {
    const c = fromScenario({
      units: [{ kind: 'recon', at: [5, 11], uav: { status: 'flying', center: 40, turnsLeft: 2 } }],
      enemies: [{ kind: 'infantry', at: [1, 1] }],
    });
    mount(c);
    c.dispatch({ type: 'endTurn' });
    expect(c.view.units[0]).toMatchObject({ uav: { status: 'flying', turnsLeft: 1 } });
    const warn = c.log.filter((l) => l.text === 'Wing 1: UAV returns to recharge after this turn');
    expect(warn).toHaveLength(1);
    expect(warn[0]?.important).toBe(true);
    expect(text('.feedlines')).toContain('UAV returns to recharge after this turn');
    c.select({ kind: 'unit', id: 1 });
    expect(text('.frag')).toBe('Returns to rechargeLast turn');
    expect(text('.battery')).toBe('1/6 turns left');
    // Nothing left to order: both buttons are off and say why (DESIGN.md 6.11).
    for (const label of ['Go to spot', 'Recall']) {
      expect(buttonNamed(label).getAttribute('aria-disabled')).toBe('true');
    }
    buttonNamed('Recall').click();
    expect(text('.toast')).toContain('the UAV returns to recharge after this turn');
    expect(c.view.units[0]).toMatchObject({ order: null });
  });

  it('Hold fire is off for a revealed outpost and says why (DESIGN.md 6.11)', () => {
    const c = fromScenario({ units: [{ kind: 'outpost', at: [5, 9], revealed: true }] });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    const hold = buttonNamed('Hold fire');
    expect(hold.getAttribute('aria-disabled')).toBe('true');
    hold.click();
    expect(c.view.units[0]).toMatchObject({ holdFire: false });
    expect(text('.toast')).toContain('can’t hold fire');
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
  /** A campaign whose waves have every enemy kind. */
  const withSappers = (c: GameController): GameController => {
    vi.spyOn(c, 'kindsInPlay', 'get').mockReturnValue(new Set(ENEMY_KINDS));
    return c;
  };

  it('hides Sapper risk while no wave has sappers (DESIGN.md 6.12)', () => {
    const c = fromScenario(spec);
    mount(c);
    c.togglePanel('menu');
    expect(() => buttonNamed('Sapper risk')).toThrow();
    c.select({ kind: 'hex', hex: 10 * c.view.width + 5 });
    expect(sheet()).not.toContain('Sapper risk');
  });

  it('shows the Sapper risk toggle in the menu', () => {
    const c = withSappers(fromScenario(spec));
    mount(c);
    c.togglePanel('menu');
    const toggle = buttonNamed('Sapper risk');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    toggle.click();
    expect(c.showSapperRisk).toBe(true);
  });

  it('describes scouts and sappers and shows the streak bonus', () => {
    const c = fromScenario(spec);
    mount(c);
    const [scout] = c.view.enemies;
    if (!scout) throw new Error('enemies not visible');
    c.select({ kind: 'enemy', id: scout.id });
    expect(sheet()).toContain('Scout drone');
    expect(buttonNamed('FPV 1 · 90% · 2')).toBeDefined();
    c.clearTarget();
    expect(sheet()).toContain('2 misses in a row: +15% until it hits');
  });

  it('selects a revealed mine and clears it from the spot that reaches it', () => {
    const c = fromScenario(spec);
    mount(c);
    const mine = c.view.mines[0];
    if (!mine) throw new Error('mine not visible');
    c.tapHex(mine.hex);
    expect(c.selection).toEqual({ kind: 'unit', id: 1 });
    expect(c.target).toEqual({ kind: 'mine', hex: mine.hex });
    expect(sheet()).toContain('clear chance 90%');
    expect(text('.sh-title')).toContain('Mine');
    expect(buttonNamed('FPV 1 · 90%').getAttribute('aria-pressed')).toBe('true');
    buttonNamed('STRIKE 90%').click();
    expect(c.log.some((l) => /^FPV 1 (cleared the mine|missed the mine)/.test(l.text))).toBe(true);
  });

  it('marks recently used truck hexes as sapper risk in the hex sheet', () => {
    const c = withSappers(fromScenario(spec));
    mount(c);
    c.select({ kind: 'hex', hex: 10 * c.view.width + 5 });
    expect(sheet()).toContain('Sapper risk');
    c.select({ kind: 'hex', hex: 10 * c.view.width + 7 });
    expect(sheet()).not.toContain('Sapper risk');
  });
});

describe('game over', () => {
  it('shows the result with a New game button', () => {
    const state = scenario({ phase: 'wave' });
    state.phase = 'over';
    state.outcome = 'defeat';
    const c = new GameController({ initialState: state, store: null, makeSeed: () => 'again' });
    mount(c);
    const dialog = root.querySelector('.over [role="dialog"]');
    expect(dialog?.textContent).toContain('Warehouse lost');
    expect(dialog?.textContent).toContain('Enemy units destroyed');
    expect(root.querySelector('.over')?.classList.contains('show')).toBe(true);
    expect(buttonNamed('NEW GAME')).toBeDefined();
    buttonNamed('New game').click();
    expect(modalKind()).toBe('newGame');
    buttonNamed('START').click();
    expect(c.seed).toBe('again');
    expect(c.view.phase).toBe('planning');
    // The new game opens on the briefing instead of the result.
    expect(root.querySelector('.over [role="dialog"]')?.textContent).toContain('Defend your land!');
  });
});

describe('after a win on Hard (DESIGN.md 6.29)', () => {
  /** The last enemy unit of the last wave has just been destroyed. */
  const won = (mode: 'normal' | 'hard'): GameController => {
    const wave = mode === 'hard' ? 15 : 10;
    const c = fromScenario({ mode, phase: 'wave', wave, turn: 4, supply: 5, warehouseHits: 1 });
    mount(c);
    c.dispatch({ type: 'endTurn' });
    expect(c.view.outcome).toBe('victory');
    return c;
  };

  it('asks whether to go on in Survival, and does', () => {
    vi.useFakeTimers();
    const c = won('hard');
    const dialog = () => root.querySelector('.over [role="dialog"]')?.textContent;
    expect(dialog()).toContain('All 15 waves stopped');
    expect(dialog()).toContain('Continue in Survival?');
    expect(dialog()).toContain('from wave 16 on');
    expect(buttonNamed('New game')).toBeDefined();
    buttonNamed('Continue').click();
    expect(c.view).toMatchObject({ phase: 'planning', wave: 16, totalWaves: null, outcome: null });
    vi.advanceTimersByTime(CLEARED_DELAY_MS);
    expect(text('.bc-head h2')).toBe('AREA CLEARED · WAVE 15');
    const pills = [...root.querySelectorAll('.bc-rewards li')].map((li) => li.textContent);
    // The last turn paid its income of 4 before the restock.
    expect(pills).toEqual(['+16 supply', 'Warehouse repaired']);
    buttonNamed('Plan wave 16').click();
    expect(c.canUndo).toBe(false);
  });

  it('does not ask after a win on Normal', () => {
    won('normal');
    expect(root.querySelector('.over [role="dialog"]')?.textContent).not.toContain('Survival');
  });
});

describe('map layer placement', () => {
  it('puts a timing badge under its tile, or above when a token is in the way', () => {
    const p = { x: 200, y: 300 };
    const below = badgeSpot(p, 1, 'travel 3 · dig in 1', []);
    expect(below.y).toBeGreaterThan(p.y);
    // A neighbouring tile down-left (odd-row offset at hex radius 30).
    const blocked = badgeSpot(p, 1, 'travel 3 · dig in 1', [{ x: 174, y: 345 }]);
    expect(blocked.y).toBeLessThan(p.y);
    // Blocked both ways: it stays under the tile.
    const both = badgeSpot(p, 1, 'travel 3 · dig in 1', [
      { x: 174, y: 345 },
      { x: 226, y: 255 },
    ]);
    expect(both.y).toBeGreaterThan(p.y);
    // Another badge already under the tile also sends it above.
    const taken = badgeSpot(p, 1, 'ready T9', [], [{ x: 150, y: 330, w: 100, h: 24 }]);
    expect(taken.y).toBeLessThan(p.y);
  });

  it('writes the terrain pill: terrain name and its effects', () => {
    const c = fromScenario({ phase: 'planning' });
    const v = c.view;
    const ford = v.terrain.indexOf('ford');
    const field = v.terrain.indexOf('field');
    if (ford >= 0)
      expect(pillText(v, ford)).toMatch(
        /^Ford \(river crossing\): Wing detection chance \(\d+%\), No cover/,
      );
    expect(pillText(v, field)).toMatch(/^Open field: Wing detection chance \(\d+%\), No cover$/);
    // The full terrain sheet says "Buildable" in plain words.
    mount(c);
    c.select({ kind: 'hex', hex: v.buildable[0] ?? 0 });
    expect(sheet()).toContain('Buildable');
  });

  it('finds the screen edge an off-screen point lies beyond', () => {
    const r = { x: 0, y: 50, w: 390, h: 500 };
    expect(edgeOf(r, { x: 200, y: 300 })).toBeNull();
    expect(edgeOf(r, { x: -80, y: 300 })).toBe('left');
    expect(edgeOf(r, { x: 500, y: 300 })).toBe('right');
    expect(edgeOf(r, { x: 200, y: -40 })).toBe('top');
    expect(edgeOf(r, { x: 200, y: 900 })).toBe('bottom');
  });
});

describe('FPV scouting (DESIGN.md 6.24)', () => {
  const spec: ScenarioSpec = {
    units: [{ kind: 'fpv', at: [5, 9], stock: 2 }],
    enemies: [{ kind: 'infantry', at: [5, 6] }],
    queue: LATER,
  };

  it('Search a hex: the bar shows both odds, SEARCH launches', () => {
    const c = fromScenario(spec);
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    buttonNamed('Search a hex').click();
    expect(sheetKind()).toBeUndefined();
    expect(text('.dock')).toContain('Tap a hex to search');
    expect(keyed('scout-go')).toBeNull();
    c.tapHex(6 * 11 + 5);
    expect(text('.mbtext b')).toBe('Find 50%');
    expect(text('.mbtext .then')).toBe('then hit 75%');
    expect(text('.dock')).toContain('this hex and all next to it');
    keyed('scout-go')?.click();
    expect(c.mode.kind).toBe('none');
    expect(c.view.units[0]).toMatchObject({ stock: 1, launches: 1 });
  });

  it('Space or Enter launches, Escape leaves; no search without drones', () => {
    const c = fromScenario(spec);
    const ui = mount(c);
    c.beginScout(1);
    press(ui, 'Enter');
    expect(c.mode.kind).toBe('scout');
    c.tapHex(6 * 11 + 5);
    press(ui, 'Escape');
    expect(c.mode.kind).toBe('none');
    c.beginScout(1, 6 * 11 + 5);
    press(ui, ' ');
    expect(c.view.units[0]).toMatchObject({ stock: 1, launches: 1 });

    const empty = fromScenario({ ...spec, units: [{ kind: 'fpv', at: [5, 9], stock: 0 }] });
    mount(empty);
    empty.select({ kind: 'unit', id: 1 });
    expect(keyed('scout')?.getAttribute('aria-disabled')).toBe('true');
  });

  it("a unit's panel shows its rank, the next one and what it changes (DESIGN.md 6.32)", () => {
    const at = (col: number, row: number): number => row * 11 + col;
    const c = fromScenario({
      ...spec,
      units: [
        { kind: 'fpv', at: [5, 9], rank: 'newbie' },
        {
          kind: 'recon',
          at: [4, 11],
          rank: 'newbie',
          uav: { status: 'flying', center: at(5, 4), turnsLeft: 4 },
        },
        { kind: 'outpost', at: [7, 9], rank: 'newbie' },
        { kind: 'fpv', at: [2, 9] },
        { kind: 'fpv', at: [8, 9], rank: 'elite' },
      ],
      enemies: [
        { kind: 'infantry', at: [5, 6], detected: true },
        { kind: 'aa', at: [5, 5], detected: true },
      ],
    });
    mount(c);
    c.select({ kind: 'unit', id: 1 });
    expect(text('.line.rank')).toBe('Newbie0/8 to Trained');
    expect(sheet()).toContain('Hit chance 53% in the open (Veteran 75%)');
    // The (i) text tells how to gain it, with its markup drawn.
    document.querySelector<HTMLElement>('.sheet .ibtn.info')?.click();
    const pop = document.querySelector('.popcard');
    expect(pop?.textContent).toContain(
      'Experience: 1 for a turn with a launch, hit or miss, 0.5 for a quiet turn',
    );
    expect(pop?.textContent).not.toContain('**');
    expect(pop?.querySelector('p b')?.textContent).toBe('Search');
    c.select({ kind: 'unit', id: 2 });
    expect(sheet()).toContain('Spots 63% in the open (Veteran 90%) · landing accident 15%');
    // The danger is that of this wing.
    expect(text('.aawarn')).toContain('39% a turn');
    c.select({ kind: 'unit', id: 3 });
    expect(sheet()).toContain('In the open: hits 39%, is hit 85% (Veteran 55% and 65%)');
    c.select({ kind: 'unit', id: 4 });
    expect(text('.line.rank')).toBe('Veteran30/75 to Elite');
    expect(sheet()).not.toContain('in the open');
    c.select({ kind: 'unit', id: 5 });
    expect(text('.line.rank')).toBe('Elitehighest rank');
    expect(sheet()).toContain('Hit chance 78% in the open (Veteran 75%)');
  });

  it('the target panel says what the rank of the chosen unit changes', () => {
    const c = fromScenario({
      ...spec,
      units: [
        { kind: 'fpv', at: [5, 9], rank: 'newbie' },
        { kind: 'fpv', at: [4, 9] },
        { kind: 'outpost', at: [5, 7], rank: 'newbie', holdFire: true },
      ],
      enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
    });
    mount(c);
    const enemy = c.view.enemies[0]?.id ?? 0;
    c.chooseStrike(1, { kind: 'enemy', id: enemy });
    expect(sheet()).toContain('Newbie: hit chance −22%');
    expect(sheet()).toContain('53%');
    c.chooseStrike(2, { kind: 'enemy', id: enemy });
    expect(sheet()).not.toContain('Veteran: hit chance');
    c.chooseStrike(3, { kind: 'enemy', id: enemy });
    expect(sheet()).toContain('Newbie: hit chance −22%');
  });

  it('the target panel says how much the cover takes', () => {
    const map = openMap().map((r, i) => (i === 6 ? '.....V.....' : r));
    const c = fromScenario({
      ...spec,
      map,
      enemies: [{ kind: 'infantry', at: [5, 6], detected: true }],
    });
    mount(c);
    c.select({ kind: 'enemy', id: 3 });
    expect(sheet()).toContain('Cover: village, hit chance −20%');
  });
});
