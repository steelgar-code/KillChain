import { defineConfig } from 'vitest/config';
import { offlineBuild } from './scripts/offline-build.ts';

export default defineConfig({
  // Relative asset paths so the build works on GitHub Pages under any repo path.
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
    rolldownOptions: {
      // The service worker (offline play) is a file of its own beside the page.
      input: { index: 'index.html', sw: 'src/pwa/sw.ts' },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  plugins: [offlineBuild()],
  test: {
    include: ['tests/**/*.test.ts'],
    // Simulator tests play whole games; shared CI runners can be several
    // times slower than a laptop, so the default 5 s limit is too tight.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/core/**/*.ts', 'src/data/**/*.ts'],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: {
        lines: 95,
        functions: 95,
        branches: 90,
        statements: 95,
      },
    },
  },
});
