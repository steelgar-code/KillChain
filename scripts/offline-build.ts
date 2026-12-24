/**
 * Vite plugin for offline support (DESIGN.md 6.28): once a build is written,
 * it puts the list of its files and the page itself into `sw.js`, the service
 * worker (`src/pwa`).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import type { BuildFiles } from '../src/pwa/worker.ts';

/**
 * Files the game needs offline. Not the `.woff` fonts (every browser with
 * service workers takes `.woff2`), source maps, and the large icons, which
 * only the installation uses.
 */
const NEEDED = /\.(js|css|woff2|webp|webmanifest)$|^icons\/icon-192\.png$/;

const WORKER = 'sw.js';
const PLACEHOLDER = '__BUILD_FILES__';

/** The files of the build in `dir`, as the service worker takes them. */
export function buildFiles(dir: string): BuildFiles {
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => NEEDED.test(f) && f !== WORKER)
    .sort();
  const page = readFileSync(join(dir, 'index.html'), 'utf8');
  const hash = createHash('sha256').update(page);
  for (const f of files) hash.update(f).update(readFileSync(join(dir, f)));
  return { version: hash.digest('hex').slice(0, 12), page, files };
}

export function offlineBuild(): Plugin {
  return {
    name: 'killchain-offline',
    apply: 'build',
    writeBundle(options) {
      const dir = options.dir ?? 'dist';
      const path = join(dir, WORKER);
      const code = readFileSync(path, 'utf8');
      if (!code.includes(PLACEHOLDER)) this.error(`${WORKER} has no ${PLACEHOLDER}`);
      writeFileSync(
        path,
        code.replace(PLACEHOLDER, () => JSON.stringify(buildFiles(dir))),
      );
    },
  };
}
