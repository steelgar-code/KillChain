# Kill Chain

A turn-based browser strategy game about drone warfare on a hex map. Defend
the warehouse across five waves under fog of war: place FPV drone spots,
recon UAV wings and hidden outposts, and keep them supplied with a small,
vulnerable truck fleet. Enemies have no fixed path: they remember where they
took losses and route around them.

Status: milestone M1, the deterministic rules engine with tests. The browser
client is a placeholder that prints the state of a new game.

## Getting started

Requires Node 22 (see `.nvmrc`).

```sh
npm install
npm run dev        # Vite dev server (add ?seed=... to the URL)
npm run check      # typecheck + lint + tests
npm run build      # typecheck + production build into dist/
```

Other scripts: `npm test`, `npm run test:watch`, `npm run coverage`,
`npm run lint`, `npm run format`, `npm run replays:update` (regenerate the
golden replays after an intended rules change).

## Layout

```
src/data     rules data: every tunable number
src/core     pure, deterministic engine (public API: src/core/index.ts)
src/client   browser client
tests        Vitest suites, scenario helpers, bots, golden replays
docs         design, architecture, roadmap, original spec and prototype
```

## Documentation

- [`docs/DESIGN.md`](docs/DESIGN.md): design decisions (wins over the spec),
  including clarifications made during implementation.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): module map, engine API,
  turn pipeline, determinism, hidden information, saves and replays, tests.
- [`docs/ROADMAP.md`](docs/ROADMAP.md): milestones.
- [`docs/spec/original-spec.md`](docs/spec/original-spec.md) and
  [`docs/prototype/index.html`](docs/prototype/index.html): the starting
  point.

## Simulator

A headless simulator plays many games with bots (`balanced`, `outpost-heavy`,
`fpv-heavy`, `recon-heavy`, plus `random` and `passive` baselines) and reports
win rates, the wave reached, turns per wave, kill sources, truck statistics and
a kill heat map:

```sh
npm run sim -- --games 1000 --bot all --seed 1 --workers 4 \
  --out reports/sim.json --md reports/sim.md
```

It runs in plain Node with no build step and exits non-zero if any game fails.
See [`docs/SIMULATOR.md`](docs/SIMULATOR.md) for flags, strategies, metrics and
how CI uses it; a sample report is in
[`docs/reports/baseline-m2.md`](docs/reports/baseline-m2.md).
