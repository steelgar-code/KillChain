# Kill Chain

A turn-based strategy board game for the browser, played on a hex map.
Defend the warehouse across a campaign of 10 waves (15 on Hard, endless in
Survival) under fog of war: place FPV
spots, recon wings and hidden outposts, and keep them supplied with a small,
vulnerable truck fleet. Enemy units have no fixed path: they remember where
they took losses and route around them.

Status: playable one-screen game (Build 42) on top of the deterministic
rules engine; see docs/ROADMAP.md for what comes next.

| Phone | Desktop |
| --- | --- |
| <img src="docs/screenshots/phone.png" alt="Kill Chain on a phone, mid-wave" width="260"> | <img src="docs/screenshots/desktop.png" alt="Kill Chain on a desktop, mid-wave" width="560"> |

Held sideways, the panels stand beside the map:

<img src="docs/screenshots/landscape.png" alt="Kill Chain on a phone in landscape: the target on the map, its panel on the right" width="560">

## How to play

Run `npm install && npm run dev` and open the printed URL (add `?seed=...`
for a specific map). The game is one screen: the map fills it (drag to pan,
pinch or scroll to zoom; the Map button opens the minimap with Fit), the top
bar shows the wave, supply and the warehouse, the latest events show at the
top left (tap them for the field log), and details open in one sheet at a
time above the dock (on a desktop, in a panel on the right).

The game speaks English and Ukrainian: it starts in the language the browser
prefers, and the menu switches it (docs/LOCALIZATION.md).

New game, the first button of the menu, lets you pick the difficulty (Easy,
Normal, Hard, or Survival with waves that never stop growing; a win on Hard can
continue in Survival) and the map size: Small, Standard (the
default, and the only one the game is tuned for), Large, Very large, Huge or a
custom size.

Each wave starts with the wave intel brief: about how many enemy units are
coming, their kinds (kinds you have not met yet are marked NEW, with a line
on what they do), the sides they will likely come from (a red glow on
that map edge) and the likely plan: raiders first, all together, or raiders last. Then plan: pick FPV spot, Recon wing or Outpost in the sheet
and tap a highlighted hex. A placement is an order: when the wave starts the
new game unit travels out from the warehouse like a truck and digs in for a
turn before it is ready, and until then you can change its hex or cancel it
for free. Game units already on the map can be moved or returned to base
(the full cost comes back when they arrive). Undo takes back orders. Press
START WAVE.

During a wave, select an FPV spot: every target it can reach shows its hit
chance on the map. Tap one to choose it, then press STRIKE. Forest, villages
and ruins hide enemy units and protect whoever stands there. With no target in
sight, Search a hex sends a drone to look for one and strike it. A new outpost
holds fire: it stays hidden, only watches and stops nobody. Switch Hold fire
off to let it block the way, or make a surprise attack on an enemy unit next
to it from the target panel. Select a recon
wing and press Plan mission: tap a few points and its UAV flies between them
by itself, one turn each, and follows an enemy unit it finds. Or tap an enemy unit and
choose a wing to follow it. The round red button strikes with every FPV spot in
reach and ends the turn. Trucks carry supply from the warehouse to your game
units on their own; the Trucks button shows idle and total trucks and opens
the fleet, the request queue and `+ Truck`. Press END TURN. Hold the
warehouse until the last wave is cleared. The full rules, and a glossary
of every game unit, enemy unit and terrain, are under Menu, How to play.
Progress autosaves in the browser.

The game can be installed as an app (on Android it asks once; otherwise Menu, Install
the game, or the browser's own menu) and plays offline after the first visit.

Keys on a desktop: Enter (START WAVE / END TURN), 1 to 9 (choose a target),
Space (STRIKE or SEARCH), Esc (back), Z or Ctrl+Z (undo), T (trucks), U (units, during a wave), L (field log),
M (map), F (fit), + and - (zoom).

| Wave intel | Planning orders | Trucks | Field log | Glossary |
| --- | --- | --- | --- | --- |
| <img src="docs/screenshots/brief-phone.png" alt="The wave intel brief with new enemy kinds marked NEW" width="180"> | <img src="docs/screenshots/planning-phone.png" alt="Planning: a placement order with its timing tag and route" width="180"> | <img src="docs/screenshots/trucks-phone.png" alt="The trucks overview with the request queue" width="180"> | <img src="docs/screenshots/log-phone.png" alt="The field log, newest first" width="180"> | <img src="docs/screenshots/glossary-phone.png" alt="The glossary: terrain and its effects" width="180"> |

Enemy units (pieces on red bases with a map letter; names show when zoomed in):

| Letter | Enemy | From wave | What it does |
| --- | --- | ---: | --- |
| I | Infantry | 1 | Slow, prefers forest and ruins, heads for the warehouse; attacks FPV spots and recon wings close to its way. |
| R | Raider | 2 | Fast; hunts FPV spots, recon wings and trucks within 6 hexes. |
| T | Armor | 6 | 3 HP; hunts revealed outposts. |
| A | AA team | 5 | Support: follows infantry or armor; shoots down UAVs within 3 hexes. |
| E | EW truck | 7 | Support: follows infantry or armor; jams FPV strikes within 3 hexes. |
| S | Scout drone | 8 | Support: flies (a red drone above a ring on the ground); reveals outposts within 2 hexes, then leaves. Outposts never fire at it. |

A wave is over when only support units are left. Wave 10 attacks from three
sectors at once. An FPV spot that duds twice in a
row gets +15% hit chance until it hits; the Strike button shows the bonus.

<img src="docs/screenshots/new-enemies.png" alt="A late wave with a scout drone" width="560">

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
golden replays after an intended rules change), `npm run icons` (redraw the app
icons in `public/icons`), `npm run screenshots`
(refresh `docs/screenshots/`).

## Layout

```
src/data     rules data: every tunable number
src/core     pure, deterministic engine (public API: src/core/index.ts)
src/client   browser client
src/pwa      service worker for offline play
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
- [`docs/RENDERING.md`](docs/RENDERING.md): map performance findings and the
  graphics plan (proposal).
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
