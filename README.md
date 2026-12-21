# Kill Chain

A turn-based browser strategy game about drone warfare on a hex map. Defend
the warehouse across a 10-wave campaign under fog of war: place FPV drone spots,
recon UAV wings and hidden outposts, and keep them supplied with a small,
vulnerable truck fleet. Enemies have no fixed path: they remember where they
took losses and route around them.

Status: milestone M2a, a complete playable browser client on top of the
deterministic rules engine.

| Phone | Desktop |
| --- | --- |
| <img src="docs/screenshots/phone.png" alt="Kill Chain on a phone, mid-wave" width="260"> | <img src="docs/screenshots/desktop.png" alt="Kill Chain on a desktop, mid-wave" width="560"> |

## How to play

Run `npm install && npm run dev` and open the printed URL (add `?seed=...`
for a specific map). Each wave starts with planning: pick FPV spot, Recon
wing or Outpost, tap a highlighted hex, then press Start wave. During a wave,
select an FPV spot, then tap one of the highlighted targets it can reach (each
shows its hit chance) to strike it. Select a recon wing to plan where its UAV
goes: the order can be changed or cancelled until you press End turn, and the
UAV sees its new area from the next turn. Trucks carry drones from the
warehouse to your FPV spots on their own; buy more to supply several units at
once. Hold the warehouse for all 10 waves. The full rules are under "How to
play" in the game. Progress autosaves in the browser.

Enemies (red diamonds with a map letter):

| Letter | Enemy | From wave | What it does |
| --- | --- | ---: | --- |
| I | Infantry | 1 | Slow, prefers forest and ruins, heads for the warehouse. |
| R | Raider | 2 | Fast; hunts FPV spots, recon wings and trucks within 6 hexes. |
| T | Armor | 3 | 3 HP; hunts revealed outposts. |
| A | AA team | 3 | Escorts infantry; shoots down UAVs within 3 hexes. |
| E | EW truck | 4 | Escorts infantry; jams FPV strikes within 3 hexes. |
| S | Scout drone | 6 | Flies (drawn lifted, with a quadcopter and a ground shadow); reveals outposts within 2 hexes, then leaves. Outposts never fire at it. |
| P | Sapper | 7 | Mines hexes your trucks used in the last 5 turns. Hidden mines destroy trucks; revealed mines (spiked discs with clearing odds) can be cleared with an FPV strike (select the spot, then tap the mine). |

Wave 10 attacks from three sectors at once. An FPV spot that duds twice in a
row gets +15% hit chance until it hits; the Strike button shows the bonus.

<img src="docs/screenshots/new-enemies.png" alt="Wave 10 with a scout drone, a sapper and two revealed mines; a mine is selected" width="560">

## Getting started

Requires Node 22 (see `.nvmrc`).

```sh
npm install
npm run dev        # Vite dev server (add ?seed=... to the URL)
npm run check      # typecheck + lint + tests
npm run build      # typecheck + production build into dist/
npm run e2e        # Playwright smoke test (set PW_CHROMIUM_PATH to use a local Chromium)
```

Other scripts: `npm test`, `npm run test:watch`, `npm run coverage`,
`npm run lint`, `npm run format`, `npm run replays:update` (regenerate the
golden replays after an intended rules change), `npm run screenshots`
(refresh `docs/screenshots/`).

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
  turn pipeline, determinism, hidden information, saves and replays, tests,
  and the browser client.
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
