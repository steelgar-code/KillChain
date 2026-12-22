import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  apply,
  legalActions,
  newGame,
  view,
  visibleEvents,
  type Action,
  type GameEvent,
  type GameState,
} from '../src/core/index.ts';
import { BOT_IDS, BOTS } from '../src/sim/bots/index.ts';
import { DEFAULT_GUARDS, playGame } from '../src/sim/play.ts';

/** Plays up to `max` actions with a bot, checking every choice is legal. */
function drive(id: string, seed: string, max = 4000): { state: GameState; actions: Action[] } {
  const bot = BOTS[id]?.(seed);
  if (!bot) throw new Error(`no bot ${id}`);
  let state = newGame(seed);
  let events: readonly GameEvent[] = [];
  const actions: Action[] = [];
  while (state.phase !== 'over' && actions.length < max) {
    const legal = legalActions(state);
    const action = bot.decide({ view: view(state), legal, events });
    expect(legal, `${id} chose an illegal action`).toContainEqual(action);
    const r = apply(state, action);
    if (!r.ok) throw new Error(r.reason);
    state = r.state;
    events = visibleEvents(r.events, state);
    actions.push(action);
  }
  return { state, actions };
}

describe('bots play only legal actions', () => {
  for (const id of BOT_IDS) {
    it(`${id}: every action is in legalActions and games finish`, () => {
      for (const seed of ['bot-a', 'bot-b', 'bot-c']) {
        const { state } = drive(id, seed);
        expect(state.phase).toBe('over');
      }
    });
  }

  it('bots are deterministic for a game seed', () => {
    for (const id of BOT_IDS) {
      const a = drive(id, 'det-1').actions;
      const b = drive(id, 'det-1').actions;
      expect(b).toEqual(a);
    }
  });

  it('the balanced bot can win and the passive bot cannot', () => {
    let wins = 0;
    for (let i = 0; i < 20; i++) {
      if (drive('balanced', `win-${i}`).state.outcome === 'victory') wins++;
      expect(drive('passive', `win-${i}`).state.outcome).toBe('defeat');
    }
    expect(wins).toBeGreaterThan(0);
  });
});

describe('fair play is structural', () => {
  const dir = join(import.meta.dirname, '..', 'src', 'sim', 'bots');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));

  it('bot modules import neither the game state, the engine entry points nor the rules data', () => {
    const bannedValues = new Set([
      'newGame',
      'apply',
      'view',
      'rulesFor',
      'BASE_RULES',
      'visibleEvents',
      'serialize',
      'deserialize',
      'replay',
    ]);
    const bannedTypes = new Set(['GameState', 'Enemy', 'QueuedEnemy']);
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const source = readFileSync(join(dir, f), 'utf8');
      for (const m of source.matchAll(
        /(?:import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*'([^']+)'/g,
      )) {
        const [, typeOnly, names = '', path = ''] = m;
        expect(path, `${f} imports ${path}`).not.toMatch(/data\//);
        if (path.includes('core/'))
          expect(path, `${f} imports ${path}`).toMatch(/core\/index\.ts$/);
        for (const raw of names
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean)) {
          const isType = Boolean(typeOnly) || raw.startsWith('type ');
          const name = raw.replace(/^type\s+/, '').split(/\s+as\s+/)[0] ?? '';
          expect(bannedTypes.has(name), `${f} imports type ${name}`).toBe(false);
          if (!isType) expect(bannedValues.has(name), `${f} imports ${name}`).toBe(false);
        }
      }
    }
  });

  it('decisions do not depend on hidden state (undetected enemies, queue, rng)', () => {
    for (const id of ['balanced', 'fpv-heavy', 'recon-heavy', 'outpost-heavy']) {
      // Two bots of the same game: one sees the real state, the other a twin
      // that differs only in information the player cannot have.
      const real = BOTS[id]?.('hidden-1');
      const twinBot = BOTS[id]?.('hidden-1');
      if (!real || !twinBot) throw new Error('no bot');
      let state = newGame('hidden-1');
      let checked = 0;
      for (let i = 0; i < 400 && state.phase !== 'over'; i++) {
        const twin = structuredClone(state);
        twin.rng = (twin.rng + 12345) >>> 0;
        twin.queue = [];
        for (const e of twin.enemies) {
          if (!e.detected) {
            e.hex = e.hex === 0 ? 1 : 0;
            e.hp = 1;
          }
        }
        const a = real.decide({ view: view(state), legal: legalActions(state), events: [] });
        const b = twinBot.decide({ view: view(twin), legal: legalActions(twin), events: [] });
        expect(b).toEqual(a);
        checked++;
        const r = apply(state, a);
        if (!r.ok) throw new Error(r.reason);
        state = r.state;
      }
      expect(checked).toBeGreaterThan(25);
    }
  });
});

const passive =
  BOTS['passive'] ??
  (() => {
    throw new Error('no passive bot');
  });

describe('playGame guards', () => {
  it('records an error instead of running forever', () => {
    const rec = playGame('passive', passive, 'guard-1', 0, {
      ...DEFAULT_GUARDS,
      maxActions: 5,
    });
    expect(rec.result).toBe('error');
    expect(rec.error?.message).toMatch(/guard/);
    expect(rec.error?.actionIndex).toBe(5);
  });

  it('records a wave that never ends and a bot that never ends its turn', () => {
    const rec = playGame('passive', passive, 'guard-2', 0, {
      ...DEFAULT_GUARDS,
      maxTurnsPerWave: 2,
    });
    expect(rec.error?.message).toMatch(/lasted more than 2 turns/);
    const stuck = playGame(
      'stuck',
      () => ({
        id: 'stuck',
        decide: ({ legal }) =>
          legal.find((a) => a.type === 'startWave') ??
          legal.find((a) => a.type !== 'endTurn') ?? { type: 'endTurn' },
      }),
      'guard-3',
      0,
      { ...DEFAULT_GUARDS, maxActionsPerTurn: 3 },
    );
    expect(stuck.error?.message).toMatch(/actions in one turn/);
  });

  it('records a bot that throws or cheats with an illegal action', () => {
    const thrower = playGame(
      't',
      () => ({
        id: 't',
        decide: () => {
          throw new Error('boom');
        },
      }),
      'x',
      0,
    );
    expect(thrower.error?.message).toBe('boom');
    const cheat = playGame('c', () => ({ id: 'c', decide: () => ({ type: 'endTurn' }) }), 'x', 0);
    expect(cheat.error?.message).toMatch(/illegal action/);
  });
});
