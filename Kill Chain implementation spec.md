# Kill Chain implementation spec

Dec 20, 2026 · @Vadym

## Overview

Kill Chain is a turn-based browser strategy game: the player defends a warehouse against waves of enemies that pick their own routes across an open hex map. Every kill needs three links: a sensor that detects the target, a drone that can reach it, and supply that keeps the drone stocked. The game is about arranging those links so that one breakthrough cannot cut all three.

**Design pillars**

- **Information is a resource.** Enemies are invisible unless a UAV or a ground unit sees them. Firepower without detection is wasted.
- **No fixed path.** Enemies route by terrain, goals and memory of past losses. A perfect choke point does not exist for long.
- **Fragile support, tough front.** FPV spots, recon wings and supply die to the first enemy that reaches them; only outposts can stop an enemy.
- **Readable odds.** Every probability the player can know is shown. Hidden modifiers (undetected jamming) are revealed after the fact in the log.
- **Short sessions.** One game is 5 to 10 waves, 20 to 40 minutes, playable on a phone.

**Scope**

| Area | Prototype (v0) | Full game (v1) |
| --- | --- | --- |
| Map | 11 × 15 hex, random each game | Seeded maps, 3 sizes, hand-made scenario maps |
| Waves | 5 fixed waves | 10-wave campaign + endless mode |
| Player units | FPV, recon, outpost, hub | Same four + decoy, upgrades per unit |
| Enemy units | 5 types | 7 types (adds scout drone, sapper) |
| Progression | None | Upgrade pick every 3 waves, unlocks between games |
| Saves | localStorage, one slot | Versioned save, resume, share a seed |
| Polish | Canvas shapes, no sound | Sprites, animations, sound, tutorial |

The prototype is a single file, `index.html`. The numbers below start from its values; anything marked **(v1)** is new for the full game.

## Core loop and turn structure

A game alternates between a planning phase, where time is frozen, and a wave phase played in turns. The game is lost when the warehouse takes 3 hits and won when the last wave is cleared.

1. **Planning phase** (no turns pass)
   - Read the wave intel: estimated unit count, enemy types, likely approach sectors (shown in red on the map edge).
   - Place new units, remove units (50% refund), pre-launch UAVs.
   - **(v1)** Every 3rd wave, pick 1 of 3 upgrades.
2. **Wave phase**, repeated each turn:
   - Player actions, in any order: FPV strikes, launch, re-task or recall UAVs, toggle hold fire, re-lay cut supply lines, rebuild lost UAVs.
   - Press **End turn**: the game resolves the enemy turn (see Turn resolution order).
3. **Wave cleared** when no enemies remain on the map or in the queue: +5 supply, supplied outposts heal to full, flying UAVs land and recharge, village raids reset. Enemy danger memory decays by 15%.

**Decisions per phase**

| Phase | Main decisions | Tension |
| --- | --- | --- |
| Planning | Where to put hubs, what to cover, how much to spend vs keep | Concentrate (efficient supply) vs spread (survives a breakthrough) |
| Wave turn | Which targets to strike, where to send the UAV, when outposts fire | Limited drones per turn vs targets that threaten support units |

## Map and terrain

The map is a pointy-top hex grid in odd-row offset coordinates, 11 columns × 15 rows, with enemies entering from the top and the warehouse at column 5, row 13. Distances use cube coordinates: `q = col − (row − (row & 1)) / 2`, distance = the largest of the three cube deltas.

| Terrain | Foot move cost | Vehicle move cost | UAV spot chance | Notes |
| --- | --- | --- | --- | --- |
| Open field | 1 | 1 | 90% | Default terrain |
| Forest | 1 | 2 | 40% | Infantry prefer it (+0.6 path cost on other terrain) |
| Ruins | 1 | 1.5 | 60% | Cover |
| River | — | — | — | Impassable; supply lines cannot cross |
| Ford | 1.5 | 1.5 | 90% | The only river crossings |
| Village | 1 | 1 | 75% | +1 supply per turn while not raided |

Foot units are infantry and AA teams; vehicles are raiders, armor and EW trucks.

**Generation rules**

1. Fill with open field.
2. 7 forest blobs: a seed hex, each neighbour at 55%, their neighbours at 22%, rows 1 to 12.
3. 4 ruin hexes (rows 2 to 11), each with a 60% chance of one extra neighbour.
4. River: starts on row 6 or 7, crosses left to right, shifts up or down one row with 35% chance per column (clamped to rows 5 to 8). On a shift, both rows of that column are water, so the barrier has no gaps. 3 of the columns 1 to 9 are fords.
5. 3 villages south of the river (rows 9 to 13, at least 2 hexes from the warehouse, not adjacent to each other) and 1 north of it (rows 3 to 4).
6. Warehouse hex is forced to open field.

**Zones**

- Spawn sectors: north-west, north, north-east (row 0 plus the top of each side) and west, east (side columns, rows 3 to 5).
- Player can build on any non-river hex from row 3 down, except spawn hexes and the warehouse.

**(v1)** Maps come from a seed (shown and shareable). Validate every seed: at least one route from each spawn sector to the warehouse, and the warehouse reachable by supply lines from at least 8 hexes. Add hand-made scenario maps with fixed waves.

## Player units

The player has one fixed warehouse and four buildable unit types; only the outpost can stop an enemy, the rest are destroyed by the first enemy that enters their hex and that enemy keeps moving.

| Unit | Cost (supply) | HP | Range | Key stats |
| --- | --- | --- | --- | --- |
| Warehouse | — | 3 hits | Spots 2 hexes | Income source; supplies units within 1 hex |
| FPV spot | 8 | Dies on contact | Strike 4 hexes | Stock 4 drones (starts with 2), 1 launch per turn, 75% hit |
| Recon wing | 10 | Dies on contact | UAV within 6 hexes | Loiter radius 2, 6 turns flight, 3 turns recharge, new UAV 4 |
| Hidden outpost | 6 | 3 | Spots 1 to 2 hexes | Fires at adjacent enemies, pins them |
| Supply hub | 4 | Dies on contact | Supplies 1 hex | Max 3 hubs; line cut by any enemy standing on it |
| **(v1)** Decoy | 3 | Dies on contact | — | Looks like an FPV spot to raiders; draws them off course |

**FPV spot**

- Strikes only enemies that are detected this turn and within 4 hexes.
- Hit chance 75%; 40% if any EW truck is within 3 hexes of the target. The shown chance counts only detected EW trucks; a dud caused by an unseen one logs “possible jamming nearby”.
- A hit does 1 damage. Each spot launches at most once per turn.
- Restock: 1 drone per turn while supplied, costing 2 supply.

**Recon wing**

- States: ready → flying → recharging → ready; flying → lost (shot down) → rebuild for 4 supply (needs supply) → recharging 2 turns.
- Launch: pick a loiter centre within 6 hexes of the spot. Re-task once per turn; a re-task scans the new area at once (only for enemies not yet seen this turn, so re-tasking cannot re-roll detection).
- Recall early: lands and recharges for 3 − floor(remaining flight / 2) turns, minimum 1.
- Recon wings need no supply except to rebuild a lost UAV.

**Hidden outpost**

- Always detects enemies 1 hex away; 2 hexes away at 60% (30% in forest), times 0.6 under jamming.
- **Firing (default):** each turn attacks the weakest adjacent enemy: 55% to deal 1 damage, 30% against armor. Firing reveals it to the enemy for the rest of the game.
- **Pinning:** an enemy that steps next to a firing outpost stops for the turn and stays stopped while that outpost lives and fires.
- **Hold fire:** does not attack, does not pin, stays hidden; enemies walk past. An enemy whose path enters the outpost hex bumps into it: the outpost switches to firing and is revealed.
- Enemies next to a firing outpost hit it each turn for their damage value. 3 HP; heals to full between waves if supplied.

**Supply hub**

- Placing a hub routes a supply line along the shortest path from the warehouse (no river hexes).
- Supplies every unit within 1 hex. The warehouse itself acts as a hub that cannot be cut.
- Cut line: re-lay for 2 supply along a new path that avoids current enemy positions.

## Supply and economy

Supply is one shared pool, capped at 30, that pays for building and for every drone delivered. Holding villages is how the player earns it, which ties the economy to territory.

- **Start:** 30 supply.
- **Income per turn:** 1 (warehouse) + 1 per village not raided. A typical map has 4 villages, so 5 per turn.
- **Raids:** an enemy entering a village stops its income for 3 turns (the counter resets if raided again).
- **Cap:** 30. Income above the cap is lost, so hoarding does not pay.
- **Wave bonus:** +5 when a wave is cleared (still capped).
- **Spending:** units (8 / 10 / 6 / 4), drones (2 each, delivered automatically to supplied FPV spots below 4 stock), new UAV (4), re-laid line (2). Removing a unit in planning refunds half its cost.

**Upkeep order each turn:** raid counters tick down → income is added → each supplied FPV spot below 4 stock gets 1 drone if 2 supply are available (in unit order) → UAV timers tick.

**(v1) options to test**

- Drone priority: let the player mark FPV spots as first in line for restock.
- Supply trucks as visible units travelling the line (an alternative to instant delivery) if lines feel too abstract.
- Difficulty settings scale the cap and the income, not enemy stats.

## Detection and fog of war

An enemy is visible only on a turn when it was detected; detection is rolled fresh every turn after enemies move, so an enemy in forest can flicker in and out of view.

**Sensors**

| Sensor | Range | Chance |
| --- | --- | --- |
| Outpost or warehouse, 1 hex | 1 | 100% |
| Outpost or warehouse, 2 hexes | 2 | 60% (30% if the enemy is in forest) |
| Flying UAV | 2 from loiter centre | Terrain chance: field 90%, forest 40%, ruins 60%, village 75%, ford 90% |

- **Jamming:** every chance above (except the 1-hex sure spot) is multiplied by 0.6 if an EW truck is within 3 hexes of the enemy.
- **Last seen:** an enemy that drops out of view leaves a “?” marker at its last known hex for 2 turns, fading.
- **Coverage shading:** hexes outside every sensor’s range are darkened (lighter in planning).
- **Enemy knowledge of the player:** enemies always know FPV spots, recon wings, hubs and the warehouse. They know an outpost only once it has fired or been bumped into (revealed).

**(v1)** Enemy scout drone: reveals outposts in a 2-hex radius as it flies over; can be struck by FPV like any enemy. Acoustic sensor upgrade for outposts: reports direction (not position) of enemies within 4 hexes.

## Enemy units

Five enemy types ship in the prototype and two more are planned; each has its own goal, so mixed waves pull the player’s attention in different directions.

| Type | Map letter | HP | Move points per turn | Damage to outposts | Goal | Special |
| --- | --- | --- | --- | --- | --- | --- |
| Infantry | I | 1 | 1 | 1 | Warehouse | Prefers forest and ruins |
| Raider | R | 1 | 2 | 1 | Nearest FPV spot, recon wing or hub within 6 hexes, else warehouse | Fast; overruns support units |
| Armor | T | 3 | 1 | 2 | Nearest revealed outpost within 6 hexes, else warehouse | Outposts hit it at 30% |
| AA team | A | 1 | 1 | 0 | Warehouse | 30% per turn to down each UAV loitering within 3 hexes |
| EW truck | E | 2 | 1 | 0 | Warehouse | FPV hit chance 40% and detection × 0.6 within 3 hexes |
| **(v1)** Scout drone | S | 1 | 3 | 0 | Flies over outposts | Ignores terrain; reveals outposts within 2 hexes |
| **(v1)** Sapper | P | 1 | 1 | 1 | Nearest supply line hex | Cutting a line also costs the player 2 supply |

**Movement rules**

- Each turn an enemy gains its move points into a bank, capped at move points + 1, and spends them step by step: a vehicle in forest (cost 2) with 1 move point per turn moves every other turn.
- At most 2 enemies per hex; a full hex blocks the step for that turn.
- Entering the warehouse hex: the warehouse takes 1 hit and the enemy is removed.
- Entering a village raids it (3 turns without income).

## Enemy AI and pathfinding

Every enemy re-plans its route on every step with Dijkstra over the whole grid (165 hexes, cheap enough to run per step), and the cost of a hex mixes terrain, preference and the memory of past losses.

```latex
\text{cost}(h) = \text{move}(type, h) + \text{pref}(type, h) + w_{type} \cdot \text{danger}(h) + \text{avoid}(type, h)
```

- move = the terrain move cost from the terrain table (river = impassable).
- pref = +0.6 for infantry on any hex that is not forest or ruins.
- avoid = +3 for every revealed outpost within 1 hex, for every type except armor (armor seeks them).
- danger weights: infantry 1.0, raider 0.6, armor 0.3, AA 0.8, EW 0.8.

**Danger memory**

- When an enemy dies, add +3 to its hex, +1.5 to hexes 1 away, +0.5 to hexes 2 away.
- Memory persists across waves and decays to 85% when a wave is cleared.
- Effect: a kill zone that worked in wave 2 is avoided by infantry in wave 3, so the player must move or extend coverage. The **Enemy memory** toggle shows it as a red overlay.

**Goal selection** runs before each step (see the Goal column in Enemy units), so a raider switches target as soon as a closer support unit comes within 6 hexes.

**(v1) improvements**

- Group movement: AA and EW trucks pick the infantry group nearest to them as an escort and follow 1 hex behind instead of going straight for the warehouse.
- Spread: when several enemies share a sector, add +0.5 cost per friendly enemy already planning through a hex, so a wave splits across 2 or 3 lanes.
- Precompute one distance field per goal per turn instead of per enemy step, if waves grow past about 30 units.

## Turn resolution order

The order below is fixed and must be kept identical in the full game, because balance depends on it (for example, AA fires before enemies move, so a UAV re-tasked away from an AA team this turn is safe).

1. **Player phase:** strikes resolve at once when ordered; UAV launches and re-tasks scan their area at once.
2. **AA fire:** each flying UAV is checked against every AA team within 3 hexes of its loiter centre, 30% each; the first success downs it.
3. **Enemy movement**, in spawn order. For each enemy:
   - Skip if it is next to a firing outpost (pinned).
   - Add move points to the bank, then step while the bank covers the next hex’s cost (max 4 steps).
   - Next hex holds an outpost: bump (outpost reveals and switches to firing), stop.
   - Next hex holds 2 enemies: stop.
   - Move, then apply the hex: warehouse hit, unit overrun, village raid.
   - Stop after the step if now next to a firing outpost.
4. **Outpost combat:** each firing outpost with an adjacent enemy reveals itself and shoots the lowest-HP neighbour (55%, armor 30%). Then each enemy next to a firing outpost hits it for its damage.
5. **Line cuts:** any hub whose line has an enemy on it is cut.
6. **Turn counter +1.**
7. **Spawn:** up to 2 queued enemies appear in their sector (hexes with fewer than 2 enemies).
8. **Upkeep:** raids tick, income, drone restock, UAV timers, FPV launch flags reset.
9. **Detection** rolls for every enemy.
10. **End check:** warehouse at 0 hits left = defeat; queue and map empty = wave cleared.

**Formulas**

- FPV hit = 0.75, or 0.40 with an EW truck within 3 hexes of the target.
- Outpost hit = 0.55, or 0.30 against armor.
- UAV detection = terrain chance × 0.6 if jammed.
- Outpost 2-hex detection = 0.6 (0.3 in forest) × 0.6 if jammed.

**(v1)** Add streak protection to FPV strikes: after 2 duds in a row from the same spot, the next strike’s hit chance gets +15% (shown in the button).

## Waves, intel and progression

The prototype has 5 waves that add one new threat each; the full game extends this to a 10-wave campaign, an endless mode and an upgrade pick every 3 waves.

**Prototype waves**

| Wave | Infantry | Raider | Armor | AA team | EW truck | Total | New threat |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 5 | 0 | 0 | 0 | 0 | 5 | Basics |
| 2 | 4 | 2 | 0 | 0 | 0 | 6 | Raiders hunt support units |
| 3 | 4 | 2 | 1 | 1 | 0 | 8 | Armor, anti-air |
| 4 | 5 | 2 | 1 | 1 | 1 | 10 | Jamming |
| 5 | 6 | 3 | 2 | 2 | 1 | 14 | Everything at once |

**Spawning:** the queue is shuffled; each wave uses 1 or 2 sectors, each enemy is assigned one of them, and up to 2 enemies spawn per turn.

**Intel:** shows the unit count ±1 (minimum 2), the list of types present, and the likely sectors. When a wave uses only 1 sector, intel adds a false second sector 60% of the time, so intel is never fully trusted.

**(v1) Campaign:** waves 6 to 10 bring scout drones (6+) and sappers (7+); wave 10 attacks from 3 sectors. Endless mode: after wave 10, each wave adds 2 units and one random type.

**(v1) Upgrades**, pick 1 of 3 after waves 3, 6 and 9:

| Upgrade | Effect |
| --- | --- |
| Thermal cameras | UAV forest detection 40% → 65% |
| Hardened datalinks | FPV jammed hit chance 40% → 55% |
| Long-range batteries | UAV flight 6 → 9 turns |
| Extended FPV range | FPV range 4 → 5 |
| Fortified outposts | Outpost HP 3 → 4 |
| Field depot | 4th hub allowed; hub supply radius 1 → 2 |
| Decoys | Unlocks the decoy unit |
| Quick repair | Re-laying a line costs 0 and works next to enemies |

**(v1) Meta progression:** keep it light. Unlock new maps and the endless mode by finishing the campaign; no permanent stat boosts, so every game starts fair.

## UI and UX

The game is designed phone-first: one column on narrow screens (stats, map, actions, selection, log), and map left with a 380 px side panel from 900 px wide.

**Controls**

- Tap a build button, then a marked hex to place. Tap the button again or Cancel (Esc on desktop) to stop.
- Tap a spotted enemy to select it; tap again to cycle through a stack of 2. The Strike button names the hit chance and uses the nearest ready FPV spot.
- Tap a recon wing → Launch or Re-task → tap the loiter hex. The page scrolls the map into view when a map tap is needed.
- Tap an outpost → Hold fire toggle. Tap a hub → Re-lay line when cut.
- **(v1)** Long-press a hex for its details without changing the selection; pinch-zoom on larger maps; undo for placements during planning.

**Map language**

- Friendly = blue rounded squares (outposts green), hostile = red diamonds with a letter, last seen = dashed red “?”.
- Pips under units: FPV drone stock (green if supplied, orange if not), outpost HP, enemy HP when above 1.
- Corner dots on outposts: red = revealed, yellow = holding fire. Red dot on a hub = line cut.
- Supply lines: dashed blue; cut lines red. UAV area: dashed blue circle with an orbiting drone.

**Feedback**

- Floating text for HIT, KILL, DUD, miss, LOST, UAV DOWN, WAREHOUSE HIT.
- Field log of the last 8 events, red for losses and green for wins.
- **(v1)** Sound: drone launch, impact, dud click, UAV loss alarm, warehouse hit. Off by default on mobile, a single mute toggle.
- **(v1)** Turn replay: an “enemy moves” animation (about 300 ms per step) instead of the instant jump.

**Accessibility**

- All tap targets at least 44 px; no information by colour alone (letters on enemies, text in the panel).
- **(v1)** Colour-blind palette option (blue / orange instead of blue / red), reduced-motion respected for all animations, full keyboard play on desktop (arrow keys move a hex cursor, Enter selects, E ends the turn).

**(v1) Tutorial:** a scripted first wave on a fixed map that teaches one link of the chain per turn: spot with a UAV, strike with an FPV, pin with an outpost, protect the supply line.

## Technical architecture

The full game splits the prototype’s single file into a pure, deterministic engine with no DOM access, used by both the browser client and a headless simulator, so every balance number can be tested by bots before players see it.

*Diagram: One pure game engine serves both the browser client and the simulator (architecture · engine, client, simulator)*

The client and the simulator call the same engine API; only the client draws, saves and plays sound.

**Stack**

| Part | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (strict) | Types for state and rules; same code in browser and Node |
| Build | Vite | Fast dev server, static output for GitHub Pages |
| Rendering | Canvas 2D (PixiJS only if sprite count needs it) | The prototype already runs well on phones |
| Tests | Vitest | Shares the Vite config |
| Hosting | GitHub Pages via GitHub Actions | Free, no backend needed |

**Folder layout**

```
src/
  core/        state.ts, rng.ts, hex.ts, map-gen.ts, rules.ts,
               turn.ts, ai.ts, pathfinding.ts, detection.ts, events.ts
  data/        units.json, enemies.json, waves.json, upgrades.json
  client/      main.ts, render/, input.ts, panel.ts, audio.ts, save.ts
  sim/         bots/, run.ts, report.ts
tests/         hex.test.ts, pathfinding.test.ts, turn.test.ts, replays/
```

**Engine API**

- `newGame(seed, options) → GameState`
- `apply(state, action) → { state, events }` for player actions: place, remove, strike, launch, retask, recall, rebuild, toggleHold, relay, startWave, endTurn.
- `legalActions(state)` for the UI (enabled buttons) and for bots.
- `view(state)` returns only what the player may know (detected enemies, last-seen markers), so the client cannot leak hidden information.

**Determinism**

- All randomness goes through a seeded generator (for example mulberry32) stored in the state; no `Math.random` in `core/`.
- A game is fully described by seed + action list. Use that for replays, bug reports and shared challenge seeds.

**Saves:** the whole state as JSON with a `version` field; a migration function per version bump. Autosave after every action.

**Testing**

- Unit tests: hex distance and neighbours, river has no gaps, pathfinding costs, each formula.
- Golden replays: a recorded seed + action list must produce the same final state after every change to `core/`, unless the change is meant to alter balance.
- CI runs 500 simulator games per push and fails if any game throws or the win rate of the balanced bot leaves 30% to 65%.

## Balance and tuning plan

Balance is tuned with automated bot games first and human playtests second; the prototype bot won about a third of its games, with most losses in wave 1, so the opening is likely too harsh for new players.

**Known issues from the prototype**

- Wave 1 is unforgiving: 5 infantry can reach the warehouse unseen if the player covers the wrong sector. Options: warehouse 3 → 5 hits on wave 1 only, or intel always correct on wave 1.
- Outposts are the cheapest unit and pin everything; a wall of outposts may dominate. Watch the share of outposts in winning builds.
- The supply cap (30) and drone cost (2) set the whole pace; tune these before any unit stat.

**Tuning levers, in the order to try them**

1. Supply cap, drone cost, wave bonus.
2. FPV hit chance and range.
3. UAV flight and recharge turns, AA down chance.
4. Wave sizes and spawn rate.
5. Danger memory weights and decay.

**Metrics the simulator reports per 1,000 games**

- Win rate per wave reached, and per bot strategy (outpost-heavy, FPV-heavy, recon-heavy, balanced). A healthy result: no single strategy wins over 60% while the balanced one sits at 40% to 55%.
- Average supply wasted at the cap, drones fired, dud share.
- Share of kills by unit type; hexes where enemies die (heat map) to check that adaptation moves the fight.
- Turns per wave (target 10 to 16).

**Playtests:** 5 players per build, 3 games each, think-aloud on the first game. Record where they hesitate, what they misread on the map, and the first wave they lose.

## Milestones and open questions

The work runs in five milestones, starting with a straight port of the prototype’s rules into the engine; durations are not set yet.

*Diagram: Five milestones, each passed only through a measurable gate (roadmap · 5 milestones, 4 gates)*

Each milestone starts only when the gate above it is met, so balance and feel are checked before content piles up.

**Open questions**

- [ ] Strictly turn-based (this spec) or real-time with pause?
- [ ] Supply: keep instant delivery, or show trucks travelling the lines?
- [ ] Wave 1 difficulty: more warehouse hits on wave 1, or intel that is always right on wave 1?
- [ ] Cap the number of outposts, or let cost and armor keep them in check?
- [ ] Art direction: tactical map symbols (as now) or illustrated sprites?
- [ ] Repository license (for example MIT) and whether to accept outside contributions.
