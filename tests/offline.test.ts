/**
 * Offline play (DESIGN.md 6.28): the service worker with stand-ins for the
 * browser's stores and network, and the list of files the build gives it. The
 * real thing runs in `e2e/offline.spec.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFiles } from '../scripts/offline-build.ts';
import { PAGE_WAIT_MS, runWorker, type BuildFiles, type WorkerScope } from '../src/pwa/worker.ts';

const BASE = 'https://play.example/game/';
const BUILD: BuildFiles = { version: 'v2', page: '<p>stored</p>', files: ['assets/a.js'] };

type Net = (url: string) => Promise<Response>;

/** A browser with one worker: its stores, and what its network answers. */
function browser(net: Net, stores = new Map<string, Map<string, string>>()) {
  const listeners = new Map<string, (ev: unknown) => void>();
  const cacheOf = (name: string): Pick<Cache, 'addAll' | 'match'> => {
    const files = stores.get(name) ?? new Map<string, string>();
    stores.set(name, files);
    return {
      addAll: async (urls) => {
        for (const url of urls as string[]) {
          const r = await net(url);
          if (!r.ok) throw new TypeError(url);
          files.set(url, await r.text());
        }
      },
      match: (request) => {
        const text = files.get((request as Request).url);
        return Promise.resolve(text === undefined ? undefined : new Response(text));
      },
    };
  };
  const scope = {
    registration: { scope: BASE },
    caches: {
      open: (name: string) => Promise.resolve(cacheOf(name)),
      keys: () => Promise.resolve([...stores.keys()]),
      delete: (name: string) => Promise.resolve(stores.delete(name)),
    },
    clients: { claim: vi.fn(() => Promise.resolve()) },
    skipWaiting: vi.fn(() => Promise.resolve()),
    fetch: (request: Request) => net(request.url),
    addEventListener: (type: string, listener: (ev: unknown) => void) => {
      listeners.set(type, listener);
    },
  };
  runWorker(scope as unknown as WorkerScope, BUILD);
  const life = async (type: 'install' | 'activate'): Promise<void> => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      waitUntil: (p: Promise<unknown>) => {
        work = p;
      },
    });
    await work;
  };
  /** The text the worker answers with, or `null` if it leaves the request alone. */
  const ask = async (url: string, mode = 'cors', method = 'GET'): Promise<string | null> => {
    const answers: Promise<Response>[] = [];
    listeners.get('fetch')?.({
      request: { url, mode, method },
      respondWith: (r: Promise<Response>) => answers.push(r),
    });
    return (await answers[0])?.text() ?? null;
  };
  return { stores, scope, life, ask };
}

const online: Net = (url) => Promise.resolve(new Response(`net ${url.slice(BASE.length)}`));
const offline: Net = () => Promise.reject(new TypeError('offline'));

describe('the service worker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores the build and drops older ones, but not the stores of other pages', async () => {
    const old = new Map([
      ['killchain-v1', new Map<string, string>()],
      ['another-page', new Map<string, string>()],
    ]);
    const b = browser(online, old);
    await b.life('install');
    expect(b.scope.skipWaiting).toHaveBeenCalled();
    await b.life('activate');
    expect([...b.stores.keys()]).toEqual(['another-page', 'killchain-v2']);
    expect(b.scope.clients.claim).toHaveBeenCalled();
  });

  it('a file that cannot be loaded stops the installation: nothing half stored is used', async () => {
    const b = browser(() => Promise.resolve(new Response('', { status: 404 })));
    await expect(b.life('install')).rejects.toThrow();
    expect(b.scope.skipWaiting).not.toHaveBeenCalled();
  });

  it('online: the newest page, stored files, and the network for the rest', async () => {
    const b = browser(online);
    await b.life('install');
    expect(await b.ask(`${BASE}?seed=x`, 'navigate')).toBe('net ?seed=x');
    b.stores.get('killchain-v2')?.set(`${BASE}assets/a.js`, 'stored a');
    expect(await b.ask(`${BASE}assets/a.js`)).toBe('stored a');
    expect(await b.ask(`${BASE}assets/new.js`)).toBe('net assets/new.js');
  });

  it('offline, on a broken server or a slow network: the stored page', async () => {
    expect(await browser(offline).ask(BASE, 'navigate')).toBe(BUILD.page);
    const broken: Net = () => Promise.resolve(new Response('', { status: 503 }));
    expect(await browser(broken).ask(BASE, 'navigate')).toBe(BUILD.page);
    vi.useFakeTimers();
    const slow = browser(() => new Promise<Response>(() => undefined)).ask(BASE, 'navigate');
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS);
    expect(await slow).toBe(BUILD.page);
  });

  it('leaves other addresses and other kinds of requests alone', async () => {
    const b = browser(online);
    expect(await b.ask('https://play.example/other/x.js')).toBeNull();
    expect(await b.ask(`${BASE}x`, 'cors', 'POST')).toBeNull();
  });
});

describe('the list of files of a build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'killchain-'));
  const write = (name: string, text: string): void => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  };
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('has what the game needs, and a version that changes with any of it', () => {
    write('index.html', 'page');
    write('sw.js', 'worker');
    write('manifest.webmanifest', '{}');
    write('icons/icon-192.png', 'small');
    write('icons/icon-512.png', 'large');
    for (const f of ['a.js', 'a.js.map', 'a.css', 'f.woff', 'f.woff2', 'p.webp']) {
      write(`assets/${f}`, f);
    }
    const first = buildFiles(dir);
    expect(first.page).toBe('page');
    expect(first.files).toEqual([
      'assets/a.css',
      'assets/a.js',
      'assets/f.woff2',
      'assets/p.webp',
      'icons/icon-192.png',
      'manifest.webmanifest',
    ]);
    expect(buildFiles(dir).version).toBe(first.version);
    write('assets/p.webp', 'new picture');
    expect(buildFiles(dir).version).not.toBe(first.version);
  });
});
