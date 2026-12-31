# Kill Chain — architecture

This document describes how the code is organised and how the engine works.
The rules themselves are in [`DESIGN.md`](DESIGN.md) (which wins) and
[`spec/original-spec.md`](spec/original-spec.md).

## 1. Layers

```
src/data     typed rules data: every tunable number, no logic
src/core     pure deterministic engine: state, rules, AI, view, saves, replays
src/client   browser client: controller, Canvas 2D map, DOM panels (section 12)
src/pwa      service worker: keeps a build on the device for offline play (section 12)
public       copied into the build as is: web app manifest, app icons
tests        Vitest suites, scenario helpers, bots, golden replays
scripts      Node scripts (replays:update, icons) and the offline build plugin
```

`src/core` and `src/data` are pure TypeScript with no DOM, no Node APIs and
no clock or `Math.random`. This is enforced twice: ESLint forbids those
globals in both folders, and `tsconfig.core.json` type-checks them with only
the `ES2023` library (no DOM or Node types). The engine runs unchanged in the
browser, in Vitest and directly in Node 22 (all imports use explicit `.ts`
extensions and only erasable TypeScript syntax, so Node's type stripping runs
the sources with no build step). The future headless simulator can import
`src/core/index.ts` directly.

## 2. Module map

| Module | Responsibility |
| --- | --- |
| `data/types.ts` | Types of every rules table (`Rules`, `TerrainDef`, `EnemyDef`, ...). |
| `data/terrain.ts`, `units.ts`, `enemies.ts` | Terrain, player unit and enemy definitions. |
| `data/economy.ts`, `logistics.ts`, `sensors.ts`, `ai.ts`, `waves.ts` | Economy, trucks, detection, AI weights, waves, spawning and intel numbers. |
| `data/experience.ts` | Ranks of game units: factors, thresholds and experience gains (DESIGN.md 6.32). |
| `data/modes.ts` | Difficulty levels and Survival: what each changes (DESIGN.md 6.29). |
| `data/map.ts` | Map size presets: dimensions, generation parameters, zones, validation. |
| `data/index.ts` | `BASE_RULES` (deep-frozen), `modeRules` (the rules of a mode, derived once) and re-exports. |
| `core/index.ts` | **Public API barrel.** Clients import only from here. |
| `core/state.ts` | `GameState` and its parts; `STATE_VERSION`. |
| `core/game.ts` | `newGame`, `createInitialState`, options. |
| `core/actions.ts` | `Action`, `RejectReason`, `checkAction`, `apply`. |
| `core/legal.ts` | `legalActions` (agrees exactly with `checkAction`). |
| `core/turn.ts` | `startWave`, `endTurn` (the DESIGN 2.5 pipeline), wave clear, end check. |
| `core/rng.ts` | Seed hashing, mulberry32, `Rng` helpers, shuffle. |
| `core/hex.ts` | Odd-row offset hex grid, cube distance, neighbours, cached `Grid` tables. |
| `core/map-gen.ts` | Map generation, sectors, spawn hexes, validation and re-roll, buildability. |
| `core/pathfinding.ts` | Binary-heap Dijkstra, paths, distance fields and descent, enemy cost fields (danger, terrain preference, outpost avoidance). |
| `core/plans.ts` | Attack plans: the order and timing of a wave's raiders (DESIGN.md 6.30). |
| `core/planner.ts` | `MovePlanner`: turn-scoped enemy routing; distance fields cached per kind, cost field and goal; lane-spread traffic (DESIGN.md 5.25, 5.26). |
| `core/knowledge.ts` | What the player knows: last-seen markers, truck cost field (detected enemies, revealed mines) and routes, sensor coverage. |
| `core/detection.ts` | Detection rolls (enemies, then hidden mines); UAVs see their area only here (DESIGN.md 6.3). |
| `core/combat.ts` | Strikes (`launchDrone`, `rollHit`, `strikeWith`; streak protection), outpost combat, AA fire, damage and danger memory. |
| `core/cover.ts` | `withCover`: what the terrain of the target takes off a hit chance (DESIGN.md 6.23). |
| `core/experience.ts` | `rankOf`, `ownChance` and `chanceAgainst` (what a rank makes of a chance), `gainXp` (DESIGN.md 6.32). |
| `core/sight.ts` | `groundSight`: the hexes an outpost or the warehouse has a view of; forest blocks it (DESIGN.md 6.23). |
| `core/scouting.ts` | FPV scouting: `findChance`, `scoutWithDrone` (search an area, strike what is found; DESIGN.md 6.24). |
| `core/ai.ts` | Enemy goals (warehouse, hunt, escort, sweep, truck routes), movement with the move-point bank, pinning, bumps, overruns. |
| `core/scout.ts` | Scout drone: sweep targets, outpost reveals, exit hex, leaving the map (DESIGN.md 5.27). |
| `core/mines.ts` | Sappers and mines: truck traffic, minable hexes, sapper targets, planting, mine hits, mine strikes, clearing between waves (DESIGN.md 5.28). |
| `core/wrecks.ts` | Marks of destroyed player units and trucks: left, cooled after a turn, cleared with the wave (DESIGN.md 6.9). |
| `core/logistics.ts` | Supply requests, dispatch, truck movement (stamps truck traffic), delivery, mines and ambushes, refunds, fleet, lull restock. |
| `core/economy.ts` | Supply pool (cap, waste), fixed income per wave turn (DESIGN.md 6.1). |
| `core/deploy.ts` | Timed deployment (DESIGN.md 6.6, 5.35): placement, move and return orders and their checks, packing, travel after the trucks (like a truck: route, mines, ambushes), digging in, return refunds, completion at wave clear. |
| `core/mission.ts` | UAV missions (DESIGN.md 6.15): `missionPlans` works out what every UAV does next by itself (used by the enemy turn, `legalActions` and the view), and the actions on a mission. |
| `core/follow.ts` | Following an enemy unit with a UAV (DESIGN.md 6.27): where the UAV flies, which unit it picks, and stopping when the unit is gone. |
| `core/uav.ts` | Standing UAV orders of recon wings: place, cancel, carry out at the start of the enemy turn or at wave start, drop at wave clear (DESIGN.md 6.3, 5.33). |
| `core/waves.ts` | Wave queue and intel, spawning. |
| `core/view.ts` | `view(state)`: the player-visible projection (hidden-information boundary). |
| `core/events.ts` | `GameEvent` union and `visibleEvents`. |
| `core/save.ts` | `serialize`, `deserialize`, `migrate`, `MIGRATIONS`. |
| `core/replay.ts` | `replay`, `stateHash`, `canonicalJson`. |
| `core/rules.ts` | `rulesFor(state)`: the single source of effective rules. |
| `core/context.ts`, `clone.ts`, `queries.ts` | Internal: working context, cloning, small read helpers (`nearest`, `isAirborne`, `groundEnemiesAt`, jamming, unit readiness: `isReady`, `isStanding`, `canFly`, `unitAt`). |

## 3. State model

`GameState` (in `core/state.ts`) is one plain JSON-serializable object that
holds everything, including hidden information:

- `version`, `seed`, `options`, `rng` (the generator state, a 32-bit integer);
- `options`: `mapSize`, a preset id of `MAP_SIZES` or a custom width and
  height within `MAP_LIMITS`; `mapConfig` (`data/map.ts`) scales the standard
  map's generation numbers to it (DESIGN.md 6.14); and `mode`, the difficulty level;
- `endless`: the waves never end (Survival, or a Hard game that went on after its win);
- `map`: width, height, terrain per hex, warehouse hex, spawn sectors and the
  build zone. The map never changes, so all states of a game share one
  frozen instance;
- `phase` (`planning` / `wave` / `over`), `outcome`, `wave` (1-based; during
  planning it is the upcoming wave), `turn` (0 in planning);
- `supply`, `warehouseHits`, `stats`;
- `units` (FPV spots, recon wings, outposts: a discriminated union on `kind`;
  FPV spots count their `dudStreak`, recon wings hold their UAV and its
  pending `order`). Every unit has a deployment state `deploy` (`reserve`,
  `ready`, `packing`, `travelling`, `diggingIn`) and a `destination` (`null`
  without an order; the warehouse for a return order). A unit in reserve
  waits at the warehouse (`hex` is the warehouse) until the wave starts
  (DESIGN.md 6.6, 5.35);
- `trucks`, `trucksOnOrder`, `holdConvoy`;
- `enemies` (in spawn order, with `detected` and last-seen data; scouts keep
  the targets they have `swept`, sappers the `mines` they still carry),
  `queue` (enemies still to spawn this wave), `intel`;
- `mines` (`{ hex, revealed }`, one per hex, in planting order) and
  `truckTraffic` (per hex, the wave turn a truck last entered it; 0 = not
  this wave);
- `danger` (enemy memory per hex).

Positions are `HexIndex` numbers (`row * width + col`, odd rows shifted right).
Units, trucks and enemies share one id counter (`nextId`), so ids are unique
and increase in creation order; tie-breaks by "lowest id" therefore mean
"oldest".

## 4. Engine API

Everything below is exported from `src/core/index.ts`.

```ts
import { newGame, apply, legalActions, view, visibleEvents } from './core/index.ts';

let state = newGame('lake-7'); // same seed => same map, waves and rolls

// Planning: place units, then start the wave.
const r = apply(state, { type: 'place', unit: 'outpost', hex: 93 });
if (r.ok) {
  state = r.state;
} else {
  console.log(r.reason); // e.g. 'notEnoughSupply'; r.state === state
}
state = apply(state, { type: 'startWave' }).state;

// Wave: what can I do, what do I see?
const actions = legalActions(state); // every legal action, deterministic order
const v = view(state); // only player-knowable information
const target = v.enemies[0];
if (target && target.strikers[0] !== undefined) {
  const s = apply(state, { type: 'strike', unitId: target.strikers[0], enemyId: target.id });
  const log = visibleEvents(s.events, s.state); // events safe to show
}
```

| Function | Purpose |
| --- | --- |
| `newGame(seed, options?)` | New game in planning for wave 1. `seed` is a string or number. |
| `apply(state, action)` | `{ ok: true, state, events }` or `{ ok: false, state, events: [], reason }`. Never mutates `state`; an illegal action returns the very same state object. |
| `checkAction(state, action)` | `null` if legal, else a `RejectReason`. |
| `isWellFormedAction(value)` | Shape check for untrusted input (e.g. loaded replays). |
| `legalActions(state)` | All legal actions. Matches `checkAction` exactly (tested both ways). |
| `view(state)` | `PlayerView`: terrain, sectors, buildable hexes (free order destinations), own units with deployment (`deploy`, `destination`, `route`), logistics status (FPV spots with their `streakBonus`), trucks with planned routes, fleet, request queue, detected enemies and revealed `mines` with shown strike odds (`strikeChance`, `jammed`, `strikers`, `strikerChances`), `recentTruckHexes` (sapper targets), last-seen markers, intel, danger overlay, coverage, the fixed `income`, stats and the player-visible rules. Recon wings include their pending UAV `order`. A fresh object every call. |
| `visibleEvents(events, after)` | Filters one `apply` call's events for display (section 7). |
| `serialize(state)` / `deserialize(json)` | Saves; `deserialize` migrates and validates, throws `SaveError`. |
| `replay(seed, options, actions)` | Re-runs a game; throws `ReplayError { index, reason }` on divergence. |
| `stateHash(state)` | 16-hex-digit hash of the canonical JSON, for golden replays and desync checks. |
| `rulesFor(state)` | Effective rules for a game (section 9). |

### Actions

| Action | Phase | Notes |
| --- | --- | --- |
| `{ type: 'place', unit, hex }` | any | Placement order: costs the unit's price; the unit waits in reserve until the wave starts (DESIGN.md 6.6) or, during a wave, until the next upkeep (6.31). |
| `{ type: 'moveUnit', unitId, hex }` | any | Move order (free); for a unit in reserve, a new placement hex. |
| `{ type: 'returnUnit', unitId }` | planning | Return order for a deployed unit: full refund when it reaches the warehouse. |
| `{ type: 'cancelUnitOrder', unitId }` | any | Drops a unit in reserve (full refund) or removes a move or return order, until the order begins. |
| `{ type: 'startWave' }` | planning | Deployments begin, planned UAV orders fly, then turn 1's spawn, detection and logistics. |
| `{ type: 'strike', unitId, enemyId }` | wave | FPV spot at a detected enemy in range; resolved at once. |
| `{ type: 'strikeMine', unitId, hex }` | wave | FPV spot at a revealed mine in range; a hit clears it (DESIGN.md 5.28). |
| `{ type: 'scout', unitId, hex }` | wave | FPV drone searches `hex` and those next to it and strikes an enemy unit it finds; uses the launch and one drone in any case (DESIGN.md 6.24). |
| `{ type: 'attack', unitId, enemyId }` | wave | Surprise attack: a ready, hidden outpost at a detected ground enemy next to it; resolved at once (DESIGN.md 6.10). |
| `{ type: 'launchUav', unitId, hex }` | any | Order: launch a ready UAV to loiter over `hex`. Every UAV order replaces the wing's pending one and is carried out at the start of the enemy turn (before AA fire) or at wave start; no immediate scan (DESIGN.md 6.3, 5.33). |
| `{ type: 'retaskUav', unitId, hex }` | any | Order: move a flying UAV's loiter centre. |
| `{ type: 'followEnemy', unitId, enemyId }` | wave | Order: a ready or flying UAV follows a spotted enemy unit (DESIGN.md 6.27). |
| `{ type: 'recallUav', unitId }` | any | Order: land a flying UAV early (recharge `max(1, 3 - floor(left / 2))`). Switches Auto-launch off; `order.wasAuto` remembers it for a cancelled recall. |
| `{ type: 'cancelUavOrder', unitId }` | any | Cancels the wing's pending UAV order. |
| `{ type: 'addMissionPoint', unitId, hex }`, `removeMissionPoint`, `{ type: 'clearMission', unitId }` | any | Edits the wing's mission (DESIGN.md 6.15). |
| `{ type: 'launchMission', unitId }` | any | When ready on Wait for order (`autoLaunch` off): orders the launch to the first point. |
| `{ type: 'toggleMissionHold', unitId }` | wave | Holds the mission where the UAV is, or continues it (also: stops following). |
| `{ type: 'toggleAutoLaunch', unitId }`, `toggleWatchContacts` | any | The mission's two settings. |
| `{ type: 'orderUav', unitId }` | any | Lost UAV: creates a truck request now. Used by the bots only: End turn and Start wave do it by themselves, with the same result. |
| `{ type: 'toggleHold', unitId }` | any | Outpost hold fire. |
| `{ type: 'togglePriority', unitId }` | any | Truck priority of an FPV spot or recon wing. |
| `{ type: 'buyTruck' }` | any | Ready at once in planning, next turn during a wave. |
| `{ type: 'recallTruck', truckId }` | any | Outbound truck turns back. |
| `{ type: 'toggleHoldConvoy' }` | any | No new dispatches while on. |
| `{ type: 'endTurn' }` | wave | Resolves the enemy turn. |
| `{ type: 'continueSurvival' }` | over | A won Hard game goes on with growing waves (DESIGN.md 6.29). The only action after the end of a game. |

`RejectReason` values: `malformedAction`, `gameOver`, `notPlanning`,
`notInWave`, `unknownUnit`, `wrongUnitKind`, `unitNotReady`,
`destinationTaken`, `notDeployed`, `noUnitOrder`, `enemyNotVisible`,
`mineNotVisible`, `unknownTruck`, `invalidHex`, `notBuildable`, `hexOccupied`,
`notEnoughSupply`, `outOfRange`, `noDrones`, `alreadyLaunched`,
`uavNotReady`, `uavNotFlying`, `uavReturning`, `orderUnchanged`,
`noUavOrder`, `sameLoiterCenter`, `missionFull`, `missionPointTaken`,
`noMissionPoint`, `noMission`, `missionNotFlying`, `uavNotLost`, `uavAlreadyOrdered`,
`outpostRevealed`, `fleetFull`, `truckNotOutbound`, `cannotContinue`.
A strike on a hidden enemy and on a non-existent one both give
`enemyNotVisible`, and a mine strike on a hidden mine and on an empty hex
both give `mineNotVisible`, so rejections leak nothing.

## 5. Turn pipeline

`apply` clones the state into a working context (`core/context.ts`: the
mutable copy `s`, the rules, the grid tables, the RNG and the event list),
validates the action, runs it, and returns the copy and its events.

`endTurn` (`core/turn.ts`) runs DESIGN.md 2.5 exactly:

| Step | Function |
| --- | --- |
| 1b. Lost UAVs are ordered again (DESIGN.md 6.10, 6.15), then UAV orders: launch, re-task, follow, recall (6.3, 6.27), and missions (6.15) | `placeAutoOrders`, `executeUavOrders` (`uav.ts`) |
| 2. AA fire | `aaFire` (`combat.ts`) |
| 3. Enemy movement, in spawn order (scouts reveal outposts, sappers plant mines) | `moveEnemies` (`ai.ts`, `planner.ts`, `scout.ts`, `mines.ts`) |
| 4. Outpost combat | `outpostCombat` (`combat.ts`) |
| 5. *(removed)* | |
| 6. Turn +1 | `turnStarted` event |
| 7. Spawn | `spawnEnemies` (`waves.ts`) |
| 8. Upkeep: fixed income (DESIGN.md 6.1), UAV timers (a UAV launched in step 1b keeps its battery), FPV launch flags, trucks join, packed units start travelling and dug-in units are ready | `upkeep` (`turn.ts`), `advanceDeployments` (`deploy.ts`) |
| 9. Detection: enemies, then hidden mines; then UAVs note where their targets are, or that they lost them | `runDetection` (`detection.ts`), `noteFollowing` (`mission.ts`) |
| 10. Logistics: dispatch, then move trucks in id order (stamping truck traffic; hidden mines and enemies destroy trucks), then travelling units in id order | `runLogistics` (`logistics.ts`), `moveTravellers` (`deploy.ts`) |
| 11. End check | `endCheck` (`turn.ts`) |

Step 1 is the player's actions before `endTurn`. `startWave` begins the
deployment orders (`beginDeployments`: units in reserve set off, units with
an order pack up; the upkeep of every turn does the same for orders given
during the turn, DESIGN.md 6.31), carries out the UAV orders given in planning, then runs
steps 7, 9, 10 and 11 for turn 1. `endCheck` also runs after each strike;
when a wave is cleared, `clearWave` applies the between-waves rules
(DESIGN.md 2.6; deployments still under way finish at once, 5.35; mines and
truck traffic are cleared, 5.28) and prepares the next wave's queue and
intel. Section 5 of DESIGN.md lists the
ordering details the documents left open.

## 6. Determinism

- All randomness comes from `state.rng`, a mulberry32 state seeded from the
  game seed (strings are hashed with FNV-1a). Every helper of `Rng` consumes
  exactly one draw, so the number of draws is stable.
- Rolls happen in a fixed order: entity lists are in id or spawn order,
  sensor lists in unit order, and every tie-break ends on the lowest id or
  hex index. Dijkstra breaks equal distances by hex index.
- `Math.random`, `Date`, timers and other ambient state are banned in
  `src/core` and `src/data` by ESLint.
- A game is fully described by `seed + options + action list`;
  `replay(seed, options, actions)` rebuilds it and `stateHash` fingerprints
  it. Map generation re-rolls from the same stream if validation fails, so
  the seed still determines the map.

## 7. Hidden-information boundary

The state holds things the player must not know: undetected enemies, hidden
mines, the queue's contents and the RNG. Clients must not read `GameState` directly.

- `view(state)` lists only **detected** enemies, last-seen markers (the hex
  where an enemy was last seen, for 2 turns) and the number of enemies still
  to arrive. Shown strike odds and the `jammed` flag count only detected EW
  trucks. Truck routes, the "supplied" flag and the request queue are computed
  from the truck cost field, which uses only detected enemies, markers and
  revealed mines. Only revealed mines are listed.
  The view is tested to be identical for states that differ only in hidden
  information.
- `apply` returns *all* events (for tests and the simulator). For the UI,
  pass them through `visibleEvents(events, newState)`:
  - `enemySpawned` is kept only for enemies detected after the action;
  - `enemyMoved` is kept only for steps of an enemy that was tracked when it
    moved and is still detected (a newly spotted enemy appears through
    `enemySpotted`);
  - contact events (overrun, warehouse hit, outpost bump, fire and damage, UAV
    shot down, truck overrun) are kept because a friendly unit saw the
    contact, but a still-hidden enemy's id becomes `null`;
  - `outpostRevealed` (also by a hidden scout) is kept with a hidden enemy's
    id as `null`; `enemyLeft` only if the scout was tracked;
  - `minePlanted` is kept only if that mine is revealed after the action
    (hidden sapper's id `null`).
- Rejections do not leak either (see `enemyNotVisible` above).

## 8. Events

Every `apply` returns a list of `GameEvent`s (a discriminated union on `type`,
in `core/events.ts`) describing what happened, in order, for the log and for
animation. Groups:

- player actions: `unitPlaced`, `placementCancelled`, `unitOrdered`
  (`order: place | move | return`, with the `replaced` destination),
  `unitOrderCancelled`, `waveStarted`, `fpvScouted`, `strike`
  (`outcome: hit | kill | dud`, the shown `chance` incl. `streakBonus`,
  `possibleJamming`), `mineStrike` (`outcome: cleared | dud`, same odds
  fields), `uavOrderPlaced` (with the `replaced` order), `uavOrderCancelled`,
  `uavOrdered`, `missionChanged`, `missionHoldToggled`, `autoLaunchSet` (also
  when a UAV is shot down), `watchContactsToggled`, `holdFireToggled`, `priorityToggled`, `holdConvoyToggled`,
  `truckBought`, `truckRecalled`;
- turn resolution: `uavLaunched`, `uavRetasked`, `uavRecalled` (UAV orders
  carried out at the start of `endTurn` or at `startWave`), `turnStarted`,
  `uavDown`, `uavLanded`, `uavCrashed`, `unitPromoted`, `uavReady`, `uavFollowing`, `uavTargetLost`,
  `uavFollowEnded` (`cause: gone | lost | outOfReach`),
  `enemySpawned`, `enemyMoved`, `enemySpotted` (`cause: sensor | ambush | scout`),
  `enemyKilled`, `enemyLeft` (a scout flew off the map), `supportWithdrew`
  (the wave's last support units, DESIGN.md 6.14),
  `outpostBumped`, `outpostRevealed` (`cause: fired | bumped | scouted`),
  `outpostFired`, `outpostDamaged`, `outpostMissed`, `outpostDestroyed`, `unitOverrun`,
  `warehouseHit`, `income`;
- deployment (DESIGN.md 6.6): `deploymentBegun` (`packing`), `unitMoved`,
  `unitArrived`, `unitReady`, `unitReturned` (`refund`), `unitBlocked`,
  `unitAmbushed`, `unitMined`;
- mines: `minePlanted`, `mineRevealed` (`cause: sensor`),
  `truckMined`, `minesSwept` (wave cleared);
- logistics: `truckJoined`, `truckDispatched`, `truckMoved`,
  `truckDelivered`, `truckTurnedBack`, `truckReturned`, `truckBlocked`,
  `truckAmbushed`, `truckOverrun`;
- wave and game end: `waveCleared`, `lullRestock`, `restocked`, `survivalStarted`,
  `gameOver`.

## 9. Rules data and extension points

All numbers live in `src/data` as typed, deep-frozen tables (`BASE_RULES`).
Rules code never imports the data modules directly: it reads
`rulesFor(state)`, which returns the rules of the game's mode (`BASE_RULES` itself on
Normal). Upgrades would derive a copy there, too (e.g. a "Thermal cameras" upgrade
raises the forest spot chance), without touching rules code.

**Waves** are read through `waveDef(rules, wave)`, never from the table: with
`rules.growth` set, every wave after the last planned one is that wave plus growth steps
(DESIGN.md 6.29). `src/sim/budget.ts` estimates the supply each wave brings and costs; a
unit test keeps every planned wave payable.

**Adding an enemy type** (as M3a did for the scout drone and the sapper):

1. Add the kind to `EnemyKind` in `data/types.ts`, to `ENEMY_KINDS` and its
   `EnemyDef` to `data/enemies.ts`: HP, move points, movement class (`foot`,
   `vehicle`, or `air`: flies at cost 1 everywhere and skips every ground
   rule), danger weight, goal (`warehouse`, `hunt`, `escort`, `sweep`,
   `truckRoutes`), armour, terrain preference and abilities (`antiAir`,
   `jammer`, `revealer`, `minelayer`; `null` when absent). TypeScript then
   flags every `Record<EnemyKind, ...>` and exhaustive `switch` that needs
   the new kind.
2. If it needs a new behaviour, add a new `goal` variant or ability field and
   handle it in `ai.ts` (`goalTargetFor`, `stepEnemy`) / `combat.ts` /
   `detection.ts`, or in its own module like `scout.ts` and `mines.ts`; the
   `switch-exhaustiveness-check` lint rule finds the switches. New per-enemy
   state goes on `Enemy` (bump `STATE_VERSION` and migrate).
3. Add it to wave compositions in `data/waves.ts` (`composition` is a
   partial record of kinds to counts; the queue is built in `ENEMY_KINDS`
   order and shuffled). The scouts and sappers are not in the five
   prototype waves yet; `tests/fuzz-mix.test.ts` shows a test-only wave mix
   (via `vi.mock` of `data/waves.ts`).
4. Write rule tests with the scenario helper and run `npm run replays:update`
   if existing replays change on purpose.

**Adding a player unit type** (e.g. the v1 decoy): add it to `UnitKind` and
`data/units.ts` (with its `travelMovePoints`), add its state variant to
`PlayerUnit` in `core/state.ts` (extending `UnitBase`), create it in
`newUnit` of `deploy.ts`, then follow the compiler and
the exhaustiveness checks (`legal.ts`, `view.ts`, `ai.ts` hunt targets, ...).
If the state shape changes, bump `STATE_VERSION` and add a migration.

## 10. Saves and replays

- `serialize(state)` is `JSON.stringify`. `deserialize(json)` parses, runs
  `migrate` (one function per version step in `MIGRATIONS`, keyed by the
  version they upgrade from), checks the overall shape and freezes the map.
  Errors are `SaveError`s with a readable message. To change the state shape:
  bump `STATE_VERSION` in `core/state.ts` and add `MIGRATIONS[old]`. The
  current version is 13 (version 4 added timed deployment: every unit of an
  older save is ready, with no order; version 5 added auto-order UAV, on for
  old wings; version 6 limits outposts to 2 HP and turns Hold fire off on
  revealed ones; version 7 added `Outpost.attacked`, `Enemy.targetId` and
  `wrecks`, all empty in an older save; version 8 added UAV missions: empty,
  Launch on Auto, Watch on contact; version 9 dropped the auto-order setting:
  a lost UAV is always ordered again; version 10 added `FpvSpot.searched`, the
  area an FPV spot searched this turn; version 11 replaced `ReconWing.watching`
  with `follow`, the enemy unit its UAV follows; version 12 added `options.mode` and
  `endless`: older games are Normal; version 13 added `intel.plan` and
  `QueuedEnemy.turn`, the attack plan of a wave; version 14 added `UnitBase.xp`:
  units of an older game are Veterans; version 15 put the experience of FPV spots on a
  new scale, each keeps its rank).
- Golden replays in `tests/replays/*.json` store a seed, options, an action
  list played by a deterministic bot, and the expected outcome, wave, turn,
  kills and `stateHash`. `tests/replays.test.ts` replays them. After an
  intended rules change, run `npm run replays:update` (it runs
  `scripts/update-replays.ts` directly in Node) and review the diff.

## 11. Tests

| File | Covers |
| --- | --- |
| `hex`, `rng`, `map-gen`, `pathfinding` | Grid maths, generator, map rules and validation, Dijkstra and cost formulas. |
| `detection`, `combat`, `ai`, `logistics`, `turn` | Every rule of the original spec and DESIGN.md, on hand-made maps. |
| `planner`, `perf` | Lane spread and planner caches; a micro-benchmark of enemy movement (40 enemies on 11 × 15, 80 on 21 × 29) with generous time bounds. |
| `scout`, `mines` | Scout drone and sapper / mine rules, including their hidden-information cases. |
| `missions` | UAV missions: choosing points, the route, launching by itself or by order, holds, and `legalActions` against `checkAction`. |
| `follow` | Following an enemy unit: picking one, moving with it, lost and found again, orders, reach. |
| `uav-orders` | UAV orders: execution before AA fire and at wave start, first sight in the next detection step, flight time from arrival, recall recharge, wave clear, view. |
| `deploy` | Timed deployment: orders and their checks, turn counting, travel like a truck, idle units, ambushes, mines, overruns and hunters, wave clear, view. |
| `actions` | Every reject reason, action effects, immutability, `legalActions` vs `checkAction` in both directions. |
| `view` | Hidden-information boundary, view invariance, `visibleEvents`. |
| `save` | Round trips, continuation after load, damaged saves, migrations. |
| `fuzz` | 40 seeded bot games to completion with state invariants (`helpers/invariants.ts`) checked after every action. |
| `fuzz-mix` | 20 more games on a test-only wave mix with scouts and sappers; also checks that the new rules were exercised and replay deterministically. |
| `replays` | Golden replays and replay errors. |

Helpers:

- `tests/helpers/scenario.ts`: `scenario({ map, units, enemies, trucks, ... })`
  builds a state on a hand-drawn map (`.` field, `F` forest, `R` ruins, `~`
  river, `=` ford, `V` village; units take `deploy` and `to` for their
  deployment state and destination); `act` / `tryAct` apply actions with a forced
  random source (`ALWAYS`, `NEVER`, `scripted([...])`, `justUnder(p)`,
  `justOver(p)`) so every roll can be pinned.
- `tests/helpers/bots.ts`: `randomPolicy`, `greedyPolicy`,
  `noisyGreedyPolicy` and `playGame`. `randomPolicy` is shared with the
  simulator (`src/sim/bots/random.ts`, re-exported here).

`npm run coverage` reports coverage of `src/core` and `src/data` (thresholds
in `vite.config.ts`).

## 12. Simulator

`src/sim` is a headless harness on top of the public engine API
(details in [`SIMULATOR.md`](SIMULATOR.md)). It runs in Node 22 by type
stripping, like the engine.

- **Bots** (`sim/bots`) implement `Bot.decide({ view, legal, events })`. They
  never receive the `GameState`: fair play is structural, backed by an ESLint
  import restriction and by tests that perturb hidden state.
- **`play.ts`** plays one game (`newGame`, then `legalActions` -> bot ->
  `apply`), feeds the engine's full events to a `GameRecorder`, enforces
  guards, and turns any exception into a recorded error.
- **`run.ts`** splits games into batches (`<seed>-<index>` per game, the same
  seeds for every strategy) and runs them on `worker_threads`; the report is
  independent of the worker count.
- **`budget.ts`** is plain arithmetic, no games: supply against cost per wave.
- **`report.ts`** aggregates records into per-strategy metrics (pure, tested on
  hand-made records) and renders JSON and Markdown; **`cli.ts`** is the
  command line with optional win-rate gates for CI.


Simulator tests: `tests/sim-bots.test.ts` (legality, determinism, fair play,
guards), `tests/sim-report.test.ts` (report maths on hand-made records),
`tests/sim-run.test.ts` (runner determinism, a 20-games-per-strategy run, CLI
exit codes). `tests/ai.test.ts` also covers the hunter-oscillation fix the
simulator found.

## 13. Client

The browser client (`src/client`) is plain TypeScript, Canvas 2D and DOM, with
no framework. It uses only the engine's public API (`src/core/index.ts`). The
screen layout, panels, tokens and colors are specified in `docs/UI.md`: one
game screen with no page scrolling, a pannable and zoomable map behind a top
bar, an event feed, one bottom sheet at a time (a right-side panel from
900 px wide and on a phone held sideways, `panelAtSide` in `ui/app.ts`) and a dock.

| Module | Role |
| --- | --- |
| `main.ts` | Entry: fonts, CSS variables; wires the controller, the shell, the renderer (with the chrome's insets), the DOM map layer, effects, pointer input, keyboard shortcuts and the minimap; keeps the selected hex in view; the read-only `window.__KILLCHAIN__` debug handle for the e2e tests. |
| `controller.ts` | **Only owner of the `GameState`** (private field). Exposes `view`, legality (`check`, `legalActions`, `reasonText`, `targets`), UI state (mode, selection, the chosen strike target, the open panel, overlay toggles, log and event feed, notice, per-kind unit numbers) and commands (`dispatch`, `tapHex`, `beginBuild`, `beginMove` (deployment orders, DESIGN.md 6.6), `beginAim` (UAV orders, DESIGN.md 6.3), `chooseStrike`/`confirmStrike` (choose a target, then STRIKE: DESIGN.md 6.2), `undo`, `escape`, `togglePanel`, `newGame`, ...). Undo keeps snapshots of actions with no dice roll (orders, priorities, convoy) and clears on anything else. Opens the wave intel brief at the start of every planning phase (`newKinds`: kinds met for the first time, DESIGN.md 6.8). Autosaves after every action. |
| `missions.ts` | What the screen shows about UAV missions, read from the view: a wing's reach, the hex its UAV will be over, danger from AA, wings that wait for the player. |
| `scouting.ts` | The odds shown before an FPV search and the spot offered for a hex (DESIGN.md 6.24), read from the view. |
| `site.ts` | What a hex means: the effects of its terrain (icon, text, good or bad) for the popup and for a game unit placed there, and the area the unit covers (DESIGN.md 6.25). |
| `auto-strike.ts` | Auto-strike (DESIGN.md 6.22): the next strike, and which enemy units could reach the warehouse next, read from the view. The controller carries out the steps (`startAutoStrike`, `autoStep`, `stopAutoStrike`), `ui/app.ts` paces them. |
| `targets.ts` | Unit-first striking: what a selected FPV spot can strike now, with its hit chances, read from the view (`strikeTargets`, `strikeTargetAt`); shared by the controller, the sheet, the chip layer and the renderer. |
| `labels.ts` | Per-kind numbers (`FPV 4`, `Wing 1`, `Truck 2`), kept for a unit's whole life and saved with the game. |
| `save.ts`, `seed.ts` | Autosave envelope around `serialize`/`deserialize` (corrupt or old saves start a new game); crypto seeds and `?seed=`. |
| `i18n/en.ts` | Every player-facing text in English, grouped by place. Sentences with values are functions of them, so each language has its own word order. Its type `Texts` is what every other language file must have, so a missing text is a compile error. |
| `i18n/uk.ts` | The same in Ukrainian (docs/LOCALIZATION.md: style, owner's labels, how to add a language). |
| `i18n/index.ts` | `txt`: the texts of the current language, and `setLanguage`. Read `txt` when drawing, never at module load. |
| `language.ts` | Which language to start in (stored choice, browser, English) and remembering a switch. |
| `install.ts` | `InstallOffer`: keeps the browser's `beforeinstallprompt` event for the Menu and decides when the one question on Android is due (stored under `killchain.install`); `startOffline` registers the service worker (builds only, not in a frame). |
| `fleet.ts` | `fleetState`: no trucks, one on order, or units waiting for a free truck, for the Trucks button (DESIGN.md 6.33). |
| `text.ts` | Chooses among the texts: `EVENT_TONE` and `EVENT_IMPORTANT` (which events are logged, and how), reject messages with numbers, notices, timing tags, status lines, names by kind. No words of its own; `tests/client/i18n-source.test.ts` fails on a text outside `i18n`. |
| `glossary.ts` | The glossary's entries for game units, enemy units and terrain, with their numbers from the rules. |
| `effects.ts` | Pure timeline of map effects from visible events, plus the `EffectQueue`. |
| `theme.ts` | Palette (docs/UI.md section 5) for CSS and canvas. |
| `input.ts` | Pointer input on the map: drag to pan (6 px threshold), pinch and wheel zoom around a point, taps (a tap on empty ground clears the selection), mouse hover. |
| `render/camera.ts` | Pure camera maths for maps of any size: fit, zoom limits, zoom around a point, clamping inside the free part of the screen (the chrome's insets), revealing a hex with the least pan, the opening view (whole map if readable, else centred on the warehouse), the range of hexes on screen, where the approach glow goes. |
| `render/terrain-cache.ts` | Terrain painted lazily in 512 px tiles at a few zoom levels (LRU cache, a paint budget per frame, none while zooming; the last complete level is shown meanwhile), backed by a small overview that is also the minimap image. |
| `render/frame-stats.ts` | Frame times of the last second for the Speed readout. |
| `render/` (others) | `layout.ts` hex <-> pixel maths; `draw.ts` shared primitives; `landscape.ts` the terrain; `pieces.ts` the picture sheet (loading, smooth shrinking, grey, burnt and red tints, shadows, round bases) with `piece-frames.ts` and `pieces.webp`, both made by `tools/art/pieces/build.py`; `symbols.ts` tokens (piece on a base, then tags and pips in a second pass; trucks, wrecks, mines) scaled with the zoom; `overlays.ts` reach, threat rings, UAV areas, routes, fog, the action line, the approach glow; `fx.ts` result chips and movement; `renderer.ts` the `MapRenderer` (camera with tweens, layer order, culling to the hexes on screen, hit testing, minimap) which reports a `MapScene` after every frame. |
| `ui/` | DOM chrome built with the tiny `dom.ts` helper: `app.ts` the shell (top bar, event feed, sheet, dock, map popover, keyboard), `sheet-units.ts` sheets for what is selected on the map, `sheet-panels.ts` the trucks overview, field log, wave intel brief and build bar, `modals.ts` the modal cards (menu, New game, How to play with the glossary), `briefing.ts` the briefing, `piece-picture.ts` and `terrain-picture.ts` the pictures in cards, `sheet-kit.ts` and `widgets.ts` building blocks (three button tiers, option rows with timing tags), `icons.ts` line icons, `map-layer.ts` the DOM layer over the canvas (hit-chance chips with 40 px touch targets, timing badges, off-screen arrows), `overlay.ts` the Area cleared card and the game-over screen. |

**Data flow.** A click becomes a controller command; the controller calls
`apply`, replaces its state, computes `view(state)` and
`visibleEvents(events, state)`, writes log lines, autosaves and notifies
listeners. The shell re-renders from `controller.view`; the renderer redraws
from the view plus UI state; `scheduleEffects` turns the visible events into
result chips, tracers, pings and movement tweens. Buttons are enabled from
`legalActions`/`checkAction`; a disabled button stays focusable and shows the
engine's reject reason (via `text.ts`) when pressed. The client never
re-implements a rule.

**Hidden information.** ESLint forbids deep imports of `src/core`/`src/data`
in the client, and forbids `GameState`, `apply`, `view`, `serialize` etc.
everywhere except `controller.ts` and `save.ts`. UI and renderer see only
`PlayerView` and visible events. One exception reads the rules: the intel
brief's NEW marks come from `firstMetKinds` (`core/waves.ts`), which the
controller runs over the wave table for earlier waves only, so it reveals
nothing about waves to come.

**Effects queue.** Movement steps of one kind play together one hex per
`stepMs`; contact events (overrun, warehouse hit, ambush, delivery) fire when
their step ends; other events wait for the block. Repeated labels on a hex
merge ("WAREHOUSE HIT ×3") and texts stack above earlier ones. Reduced motion
drops tweens and drift. A later turn-replay milestone can slow or sequence
this timeline without touching the renderer.

**Adding a unit or enemy kind.** Unknown kinds already render as a base
with their first letter, and get generic names from the rules data. For a
proper look add a picture to the sheet (`tools/art/pieces`) and to
`UNIT_PIECES` or `ENEMY_PIECES`, a case to `glyph` (`render/symbols.ts`,
shown until the pictures have loaded), an entry to
`GLYPHS` (`ui/icons.ts`) and a case to the `unitSheet` switch
(`ui/sheet-units.ts`); enemies take `antiAir`/`jammer` from data. A new unit
or enemy kind, engine event type or reject reason fails to compile until every
language file (`i18n`: names, letter, role, glossary text, log line, message)
and, for events, the test sample table in `tests/client/text.test.ts` cover it.

**Camera and big maps.** The renderer draws in screen coordinates through a
`HexLayout` made from the camera, so drawing helpers do not know about
panning or zooming. Only the hexes on screen are drawn; the terrain comes
from the tile cache. Token size follows the zoom (`tokenScale`); below a
hex radius of 15 px badges and pips are left out. The DOM map layer (chips,
badges, arrows) is placed from the `MapScene` the renderer reports after
each frame, so it never reads game state itself.

**Offline play (DESIGN.md 6.28).** `src/pwa/sw.ts` is a second entry of the
build and becomes `sw.js` beside `index.html`. When the build is written, the
Vite plugin `scripts/offline-build.ts` puts three things into it: the list of
the files the game needs, a version (hash of their content) and the text of the
page. `src/pwa/worker.ts` has the behaviour: on install it stores all files
under `killchain-<version>`, on activation it drops older stores; the page comes
from the network (3 seconds at most, then the stored one), the other files from
the store. The page travels inside the worker, so it always fits the stored
files, also while a deployment is under way. A new file type the game loads has
to be added to `NEEDED` in the plugin. `tests/offline.test.ts` covers both with
stand-ins, `e2e/offline.spec.ts` in a real browser without a network.

**Tests.** `tests/client/*.test.ts` (Vitest; `ui.test.ts` and `input.test.ts`
run in jsdom): layout and camera maths (including synthetic maps far larger
than the generated one), pointer gestures, every event type and reject
reason, controller modes, unit-first strikes, undo, UAV and deployment
orders, the intel brief, dispatch and autosave round trips, effects timing,
the sheets. `npm run e2e` (Playwright, kept out of `npm test`) builds and
previews the app and, on a phone (390 x 844 and 800 x 360) and a desktop (1440 x 900)
viewport, plays a game through the UI, checks the one-screen layout and
touch targets, panning and zooming, Escape and undo, deployment and UAV
orders and unit-first strikes, and fails on any console error; `npm run
screenshots` refreshes `docs/screenshots/`.
