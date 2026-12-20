// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/** Globals that would make the engine impure or platform-dependent. */
const IMPURE_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'performance',
  'Date',
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'crypto',
  'fetch',
  'process',
].map((name) => ({
  name,
  message: 'src/core and src/data must stay pure and deterministic (docs/DESIGN.md section 4).',
}));

/** Client imports that bypass the engine's public API. */
const CLIENT_DEEP_IMPORTS = [
  {
    group: ['**/core/*', '!**/core/index.ts', '**/data/*', '**/data'],
    message: 'The client imports the engine only from src/core/index.ts.',
  },
];

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'docs/prototype/**',
      'playwright-report/**',
      'test-results/**',
      'e2e/artifacts/**',
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      eqeqeq: ['error', 'always'],
      'no-console': 'off',
    },
  },
  {
    files: ['src/core/**/*.ts', 'src/data/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...IMPURE_GLOBALS],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Use the seeded generator in src/core/rng.ts (docs/DESIGN.md section 4).',
        },
        {
          object: 'globalThis',
          message: 'src/core must not reach for platform globals.',
        },
      ],
      'no-console': 'error',
    },
  },
  {
    // Fair play by construction: bots see the player's view and the legal
    // actions, never the hidden game state or the full rules data.
    files: ['src/sim/bots/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/core/!(index).ts', '**/data/**'],
              message: 'Bots may import only the public API from core/index.ts.',
            },
          ],
          paths: [
            {
              name: '../../core/index.ts',
              importNames: [
                'GameState',
                'newGame',
                'apply',
                'view',
                'serialize',
                'deserialize',
                'replay',
                'rulesFor',
                'BASE_RULES',
                'visibleEvents',
                'Enemy',
                'QueuedEnemy',
              ],
              message: 'Bots must not touch the game state, the engine or the hidden rules data.',
            },
          ],
        },
      ],
    },
  },
  {
    // The client talks to the engine only through its public API
    // (docs/ARCHITECTURE.md, "Client"), never through internal modules or data.
    files: ['src/client/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: CLIENT_DEEP_IMPORTS }],
    },
  },
  {
    // Only the controller (and the save slot it uses) may hold a GameState or
    // run engine functions on it; everything else sees the player's view.
    files: ['src/client/**/*.ts'],
    ignores: ['src/client/controller.ts', 'src/client/save.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...CLIENT_DEEP_IMPORTS,
            {
              group: ['**/core/index.ts'],
              importNames: [
                'GameState',
                'Enemy',
                'QueuedEnemy',
                'apply',
                'checkAction',
                'legalActions',
                'newGame',
                'serialize',
                'deserialize',
                'view',
                'visibleEvents',
                'replay',
                'stateHash',
                'rulesFor',
              ],
              message:
                'Only src/client/controller.ts holds the GameState; UI code reads controller.view (hidden-information boundary).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['eslint.config.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
