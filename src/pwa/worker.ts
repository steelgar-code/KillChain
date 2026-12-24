/**
 * The offline support of the game (DESIGN.md 6.28): a service worker that
 * keeps every file of one build on the device.
 *
 * - The page comes from the network when there is one, so a new version is
 *   played on the next start. Without a network, or if it takes longer than
 *   {@link PAGE_WAIT_MS}, the page of the stored build opens.
 * - All other files of the build come from the store: their names change with
 *   their content.
 *
 * The page itself travels inside the worker, so the stored page always fits
 * the stored files, also while a new version is being deployed.
 *
 * This file holds the behaviour and takes what it needs of the browser as an
 * argument (tests pass stand-ins); `sw.ts` starts it.
 *
 * @module
 */

/** One build of the game; the Vite plugin in `scripts/offline-build.ts` writes it. */
export interface BuildFiles {
  /** Changes when any file of the build changes. */
  readonly version: string;
  /** The text of `index.html`. */
  readonly page: string;
  /** Everything else the game needs, relative to the folder of the worker. */
  readonly files: readonly string[];
}

interface LifeEvent {
  waitUntil(work: Promise<unknown>): void;
}

interface RequestEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

/** The parts of the browser's `ServiceWorkerGlobalScope` in use. */
export interface WorkerScope {
  readonly registration: { readonly scope: string };
  readonly caches: Pick<CacheStorage, 'open' | 'keys' | 'delete'>;
  readonly clients: { claim(): Promise<void> };
  fetch(request: Request): Promise<Response>;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (ev: LifeEvent) => void): void;
  addEventListener(type: 'fetch', listener: (ev: RequestEvent) => void): void;
}

/** How long the page may take from the network before the stored one opens, in ms. */
export const PAGE_WAIT_MS = 3000;

/** Stores of this game start with this; other pages may share the web address. */
const PREFIX = 'killchain-';

/** Stores `build` on the device and answers the requests of the game from it. */
export function runWorker(scope: WorkerScope, build: BuildFiles): void {
  const name = PREFIX + build.version;
  const base = scope.registration.scope;

  const storedPage = (): Response =>
    new Response(build.page, { headers: { 'content-type': 'text/html; charset=utf-8' } });

  /** The page: the newest one if the network answers in time. */
  async function openPage(request: Request): Promise<Response> {
    const online = scope.fetch(request).then(
      (r) => (r.status >= 500 ? null : r),
      () => null,
    );
    const late = new Promise<null>((resolve) => {
      setTimeout(resolve, PAGE_WAIT_MS, null);
    });
    return (await Promise.race([online, late])) ?? storedPage();
  }

  /** A file: the stored one, or from the network if it is not part of this build. */
  async function openFile(request: Request): Promise<Response> {
    const cache = await scope.caches.open(name);
    return (await cache.match(request, { ignoreVary: true })) ?? scope.fetch(request);
  }

  async function store(): Promise<void> {
    const cache = await scope.caches.open(name);
    await cache.addAll(build.files.map((f) => new URL(f, base).href));
    // Replace an older version at once: nothing of it is needed any more.
    await scope.skipWaiting();
  }

  async function dropOlder(): Promise<void> {
    const old = (await scope.caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== name);
    await Promise.all(old.map((k) => scope.caches.delete(k)));
    await scope.clients.claim();
  }

  scope.addEventListener('install', (ev) => {
    ev.waitUntil(store());
  });
  scope.addEventListener('activate', (ev) => {
    ev.waitUntil(dropOlder());
  });
  scope.addEventListener('fetch', (ev) => {
    const { request } = ev;
    if (request.method !== 'GET' || !request.url.startsWith(base)) return;
    ev.respondWith(request.mode === 'navigate' ? openPage(request) : openFile(request));
  });
}
