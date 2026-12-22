# Kill Chain

A turn-based strategy board game for the browser, played on a hex map.
Defend the warehouse across a 10-wave campaign under fog of war: place FPV
spots, recon wings and hidden outposts, and keep them supplied with a small,
vulnerable truck fleet. Enemy units have no fixed path: they remember where
they took losses and route around them.

Status: playable one-screen game (Build 8) on top of the deterministic
rules engine; see docs/ROADMAP.md for what comes next.

| Phone | Desktop |
| --- | --- |
| <img src="docs/screenshots/phone.png" alt="Kill Chain on a phone, mid-wave" width="260"> | <img src="docs/screenshots/desktop.png" alt="Kill Chain on a desktop, mid-wave" width="560"> |

## How to play

Run `npm install && npm run dev` and open the printed URL (add `?seed=...`
for a specific map). The game is one screen: the map fills it (drag to pan,
pinch or scroll to zoom; the Map button opens the minimap with Fit), the top
bar shows the wave, supply and the warehouse, the latest events show at the
top left (tap them for the field log), and details open in one sheet at a
time above the dock (on a desktop, in a panel on the right).

Each wave starts with the wave intel brief: about how many enemy units are
coming, their kinds (kinds you have not met yet are marked NEW, with a line
on what they do) and the sides they will likely come from (a red glow on
that map edge). Then plan: pick FPV spot, Recon wing or Outpost in the sheet
and tap a highlighted hex. A placement is an order: when the wave starts the
new game unit travels out from the warehouse like a truck and digs in for a
turn before it is ready, and until then you can change its hex or cancel it
for free. Game units already on the map can be moved or returned to base
(the full cost comes back when they arrive). Undo takes back orders. Press
START WAVE.

During a wave, select an FPV spot: every target it can reach shows its hit
chance on the map. Tap one to choose it, then press STRIKE. Select a recon
wing to order where its UAV goes next turn (you can change or cancel the
order until End turn). Trucks carry supply from the warehouse to your game
units on their own; the Trucks button shows idle and total trucks and opens
the fleet, the request queue and `+ Truck`. Press END TURN. Hold the
warehouse for all 10 waves. The full rules are under Menu, How to play.
Progress autosaves in the browser.

Keys on a desktop: Enter (START WAVE / END TURN), 1 to 9 (choose a target),
Space (STRIKE), Esc (back), Z or Ctrl+Z (undo), T (trucks), L (field log),
M (map), F (fit), + and - (zoom).

| Wave intel | Planning orders | Trucks | Field log |
| --- | --- | --- | --- |
| <img src="docs/screenshots/brief-phone.png" alt="The wave intel brief with new enemy kinds marked NEW" width="180"> | <img src="docs/screenshots/planning-phone.png" alt="Planning: a placement order with its timing tag and route" width="180"> | <img src="docs/screenshots/trucks-phone.png" alt="The trucks overview with the request queue" width="180"> | <img src="docs/screenshots/log-phone.png" alt="The field log, newest first" width="180"> |

Enemy units (red diamonds with a map letter):

| Letter | Enemy | From wave | What it does |
| --- | --- | ---: | --- |
| I | Infantry | 1 | Slow, prefers forest and ruins, heads for the warehouse. |
| R | Raider | 2 | Fast; hunts FPV spots, recon wings and trucks within 6 hexes. |
| T | Armor | 6 | 3 HP; hunts revealed outposts. |
| A | AA team | 5 | Escorts infantry; shoots down UAVs within 3 hexes. |
| E | EW truck | 7 | Escorts infantry; jams FPV strikes within 3 hexes. |
| S | Scout drone | 8 | Flies (drawn lifted, with a quadcopter and a ground shadow); reveals outposts within 2 hexes, then leaves. Outposts never fire at it. |
| P | Sapper | 9 | Mines hexes your trucks used in the last 5 turns. Hidden mines destroy trucks; revealed mines (spiked discs with clearing odds) can be cleared with an FPV strike (select the spot, then tap the mine). |

Wave 10 attacks from three sectors at once. An FPV spot that duds twice in a
row gets +15% hit chance until it hits; the Strike button shows the bonus.

<img src="docs/screenshots/new-enemies.png" alt="A late wave with a scout drone, sappers and a revealed mine; the mine is selected" width="560">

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

- [`docs/SPEC.md`](docs/SPEC.md): the complete current game specification.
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
