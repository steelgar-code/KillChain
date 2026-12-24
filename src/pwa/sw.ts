/**
 * Entry of the service worker, built as `sw.js` next to `index.html`.
 * `scripts/offline-build.ts` puts the list of files in place of
 * `__BUILD_FILES__`.
 *
 * @module
 */
import { runWorker, type BuildFiles, type WorkerScope } from './worker.ts';

declare const __BUILD_FILES__: BuildFiles;

runWorker(self as unknown as WorkerScope, __BUILD_FILES__);
