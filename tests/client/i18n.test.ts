// @vitest-environment jsdom
/**
 * The languages of the game (src/client/i18n, src/client/language.ts):
 * choosing and remembering one, what every language file must keep to, and the
 * whole interface in Ukrainian: nothing on it may be left in English.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameController } from '../../src/client/controller.ts';
import { glossary } from '../../src/client/glossary.ts';
import { LANGUAGES, setLanguage, txt, type LanguageId } from '../../src/client/i18n/index.ts';
import {
  LANGUAGE_KEY,
  pickLanguage,
  startLanguage,
  switchLanguage,
} from '../../src/client/language.ts';
import { MemoryStore } from '../../src/client/save.ts';
import { howToPlay } from '../../src/client/text.ts';
import { mountUi, type UiShell } from '../../src/client/ui/app.ts';
import { ENEMY_KINDS } from '../../src/data/index.ts';
import { scenario } from '../helpers/scenario.ts';

const IDS = Object.keys(LANGUAGES) as LanguageId[];

afterEach(() => {
  setLanguage('en');
});

/** Every plain text of a language file, with its path. */
function plainTexts(node: unknown, path = ''): [path: string, text: string][] {
  if (typeof node === 'string') return [[path, node]];
  if (typeof node !== 'object' || node === null) return [];
  return Object.entries(node).flatMap(([key, child]) => plainTexts(child, `${path}.${key}`));
}

describe('choosing the language', () => {
  it('takes the stored choice, then the first browser language the game has, then English', () => {
    expect(pickLanguage(null, ['uk-UA', 'en'])).toBe('uk');
    expect(pickLanguage(null, ['de-DE', 'UK', 'en'])).toBe('uk');
    expect(pickLanguage(null, ['en-US', 'uk'])).toBe('en');
    expect(pickLanguage(null, ['de', 'fr'])).toBe('en');
    expect(pickLanguage(null, [])).toBe('en');
    expect(pickLanguage('en', ['uk-UA'])).toBe('en');
    expect(pickLanguage('uk', ['en-US'])).toBe('uk');
    // A stored value the game does not know (or an object's own words) is no choice.
    expect(pickLanguage('xx', ['uk'])).toBe('uk');
    expect(pickLanguage('toString', ['constructor'])).toBe('en');
  });

  it('remembers a switch for the next start', () => {
    const store = new MemoryStore();
    startLanguage(store, ['uk-UA']);
    expect(txt.lang).toBe('uk');
    switchLanguage(store, 'en');
    expect(txt.lang).toBe('en');
    expect(store.getItem(LANGUAGE_KEY)).toBe('en');
    startLanguage(store, ['uk-UA']);
    expect(txt.lang).toBe('en');
  });

  it('switches without a store and with a full one', () => {
    startLanguage(null, ['uk']);
    expect(txt.lang).toBe('uk');
    const full = new MemoryStore();
    full.setItem = () => {
      throw new Error('full');
    };
    switchLanguage(full, 'en');
    expect(txt.lang).toBe('en');
  });
});

describe.each(IDS)('language file %s', (id) => {
  const texts = LANGUAGES[id];

  it('knows its own id and has no empty text', () => {
    expect(texts.lang).toBe(id);
    const all = plainTexts(texts);
    expect(all.length).toBeGreaterThan(200);
    expect(all.filter(([, text]) => text.trim() === '')).toEqual([]);
  });

  it('gives every enemy kind its own letter', () => {
    const letters = Object.values(texts.names.enemyLetter);
    expect(letters.every((l) => l.length === 1)).toBe(true);
    expect(new Set(letters).size).toBe(letters.length);
  });

  it('names controls in How to play as the controls are named', () => {
    setLanguage(id);
    const { rules, totalWaves } = scenarioView();
    const kinds = new Set(ENEMY_KINDS);
    const labels = new Set(plainTexts(texts).map(([, text]) => text));
    const help = [
      ...plainTexts(howToPlay(rules, totalWaves, kinds)),
      ...plainTexts(glossary(rules, kinds)),
    ];
    const named = help.flatMap(([, text]) =>
      [...text.matchAll(/(?<!\*)\*([^*]+)\*(?!\*)/g)].flatMap((m) => (m[1] ?? '').split(' > ')),
    );
    expect(named.length).toBeGreaterThan(3);
    expect(named.filter((name) => !labels.has(name))).toEqual([]);
  });
});

/** A wave under way with a unit of every kind, enemy units in sight and the truck out. */
function scenarioState(): ReturnType<typeof scenario> {
  return scenario({
    units: [
      { kind: 'fpv', at: [5, 9], stock: 1 },
      { kind: 'outpost', at: [8, 5], holdFire: true },
      { kind: 'recon', at: [5, 11] },
    ],
    enemies: [
      { kind: 'infantry', at: [5, 6], detected: true },
      { kind: 'raider', at: [7, 7], detected: true },
      { kind: 'armor', at: [3, 7], detected: true },
    ],
    queue: [{ kind: 'infantry', sector: 'W' }],
  });
}

function scenarioView(): GameController['view'] {
  return new GameController({ initialState: scenarioState(), store: null }).view;
}

describe('plural forms in Ukrainian', () => {
  it.each([
    [1, '1 промах поспіль'],
    [2, '2 промахи поспіль'],
    [5, '5 промахів поспіль'],
    [11, '11 промахів поспіль'],
    [21, '21 промах поспіль'],
    [22, '22 промахи поспіль'],
  ])('%i', (n, said) => {
    expect(LANGUAGES.uk.streakBonus(n, 0.15)).toContain(said);
  });
});

describe('the interface in Ukrainian', () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
  });

  /**
   * Latin words on the screen, in the names read aloud and in the tips. The
   * names FPV and HP stay, as do the keys, "English" in the switch and the seed.
   */
  function latinWords(): string[] {
    const said: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!walker.currentNode.parentElement?.closest('kbd, style')) {
        said.push(walker.currentNode.textContent ?? '');
      }
    }
    for (const el of root.querySelectorAll('*')) {
      for (const name of ['aria-label', 'title', 'aria-description', 'placeholder']) {
        said.push(el.getAttribute(name) ?? '');
      }
    }
    return said.filter((s) =>
      /[A-Za-z]{2,}/.test(
        s.replace(/\b(FPV|HP|English|ui-test|Enter|Esc|Escape|Space|Ctrl)\b/g, ''),
      ),
    );
  }

  const tap = (key: string): void => {
    const el = root.querySelector<HTMLButtonElement>(`[data-key="${key}"]`);
    if (!el) throw new Error(`no ${key}`);
    el.click();
  };

  function mount(c: GameController): UiShell {
    setLanguage('uk');
    return mountUi(root, c);
  }

  it('has no English left in the briefing, the Menu, How to play and planning', () => {
    const c = new GameController({ store: new MemoryStore(), makeSeed: () => 'ui-test' });
    const ui = mount(c);
    ui.render();
    expect(root.textContent).toContain('Захисти свою землю!');
    expect(latinWords()).toEqual([]);
    tap('brief-help');
    for (const tab of ['rules', 'units', 'enemies', 'terrain']) {
      tap(`tab-${tab}`);
      expect(latinWords(), tab).toEqual([]);
    }
    c.closePanel();
    expect(latinWords(), 'orders').toEqual([]);
    for (const key of ['menu', 'new-game']) {
      tap(key);
      expect(latinWords(), key).toEqual([]);
    }
    c.closePanel();
    for (const key of ['trucks', 'wave']) {
      tap(key);
      expect(latinWords(), key).toEqual([]);
    }
    c.closePanel();
    tap('main');
    expect(c.question).not.toBeNull();
    expect(latinWords(), 'question').toEqual([]);
  });

  it('has no English left in the sheets of units, targets and trucks, or in the log', () => {
    const c = new GameController({ initialState: scenarioState(), store: null });
    mount(c);
    for (const u of c.view.units) {
      c.select({ kind: 'unit', id: u.id });
      expect(latinWords(), u.kind).toEqual([]);
    }
    for (const e of c.view.enemies) {
      c.select({ kind: 'enemy', id: e.id });
      expect(latinWords(), e.kind).toEqual([]);
    }
    for (let i = 0; i < 6 && c.view.phase === 'wave'; i++) {
      c.dispatch({ type: 'endTurn' });
      expect(latinWords(), `turn ${c.view.turn}`).toEqual([]);
    }
    if (c.panel !== 'log') c.togglePanel('log');
    expect(root.querySelector('.sheet')?.textContent).toContain('Журнал');
    expect(latinWords(), 'log').toEqual([]);
  });

  it('switches in the Menu, and every part of the screen follows', () => {
    const c = new GameController({ store: new MemoryStore(), makeSeed: () => 'ui-test' });
    c.closePanel();
    const ui = mountUi(root, c);
    const store = new MemoryStore();
    ui.language = (id) => {
      switchLanguage(store, id);
    };
    const main = (): string => root.querySelector('[data-key="main"]')?.textContent ?? '';
    expect(main()).toContain('START WAVE 1');
    tap('menu');
    tap('lang-uk');
    expect(main()).toContain('ПОЧАТИ ХВИЛЮ 1');
    expect(store.getItem(LANGUAGE_KEY)).toBe('uk');
    expect(latinWords()).toEqual([]);
    tap('lang-en');
    expect(main()).toContain('START WAVE 1');
    expect(root.textContent.replace('Українська', '')).not.toMatch(/[А-ЯІЇЄҐа-яіїєґ]/);
  });

  it('takes letter shortcuts by their place on a Ukrainian keyboard', () => {
    const c = new GameController({ store: new MemoryStore(), makeSeed: () => 'ui-test' });
    c.closePanel();
    const ui = mount(c);
    const press = (key: string, code: string): boolean =>
      ui.key({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });
    expect(press('е', 'KeyT')).toBe(true);
    expect(c.panel).toBe('trucks');
    // A Latin letter counts as it reads, wherever the layout has it.
    expect(press('l', 'KeyP')).toBe(true);
    expect(c.panel).toBe('log');
  });
});
