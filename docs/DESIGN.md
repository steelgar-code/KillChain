# Kill Chain — design decisions for v1

> **This is the decision log.** It records each decision and why it was
> taken, including rules that later decisions replaced. The consolidated
> description of the game as it works today is [`SPEC.md`](SPEC.md).

This document records the decisions taken on top of the original spec
([`docs/spec/original-spec.md`](spec/original-spec.md)) and the prototype
([`docs/prototype/index.html`](prototype/index.html)).
**Where this document and the original spec disagree, this document wins.**
Everything not mentioned here follows the original spec. Numbers marked
*(tunable)* are starting values; the balance milestone may change them, and
`docs/BALANCE.md` records the reasons.

## 1. Decided open questions

| Question (original spec) | Decision |
| --- | --- |
| Turn-based or real-time with pause | **Strictly turn-based.** Planning phase + discrete wave turns, deterministic resolution order. |
| Supply: instant delivery or trucks | **Trucks.** Supply is carried by a limited fleet of truck units (section 2). Supply hubs and abstract supply lines are removed. |
| Art direction | **Polished tactical map.** Everything drawn procedurally on Canvas 2D (terrain, unit symbols, drones, effects). No bitmap assets. Fonts are bundled with the app (no third-party font CDN). |
| Publishing | **GitHub Pages**, deployed by a GitHub Actions workflow on pushes to `main` and the work branch. |
| License | Not decided by the owner yet — do not add a license file. |
| Wave 1 difficulty, outpost cap | Decided with simulator data in the balance milestone. |

## 2. Logistics: the truck fleet

Supply is still one shared pool at the warehouse (start 30, cap 30, a fixed
income every wave turn since 6.1, +5 per cleared wave). What changes is how
that supply reaches the units: **trucks**.

### 2.1 Fleet

- The player starts with **1 truck** *(tunable)*.
- **Buy a truck:** 6 supply *(tunable)*, maximum fleet size 4 *(tunable)*.
  Allowed in planning and during a wave; a truck bought during a wave is ready
  at the warehouse on the next turn.
- Trucks are lost when destroyed (overrun or ambushed). A destroyed truck is
  gone: buy another to replace it.
- Idle trucks wait at the warehouse hex and are safe there.

### 2.2 What trucks carry

- A truck carries up to **2 crates** *(tunable)*. One crate costs **2 supply**
  *(tunable)*, paid from the pool **when the truck loads** at the warehouse.
- 1 crate = 1 FPV drone. A replacement UAV for a recon wing = 2 crates.
- Outposts do not take crates. They heal to full between waves (section 2.6).

### 2.3 Requests and dispatch (automatic, one unit at a time)

- A **supply request** exists for: every FPV spot below its maximum stock
  (4), and every recon wing whose UAV was lost **and** whose owner pressed
  "Order new UAV".
- During the logistics step (section 2.5) every idle truck at the warehouse
  takes the best request that no other truck is already serving:
  1. units the player flagged **Priority** first;
  2. then FPV spots by lowest stock, then UAV orders;
  3. ties broken by shortest route, then by unit id.
- The truck loads `min(capacity, what the unit needs)` crates, but only as
  many as the pool can pay for; with too little supply for one crate it
  stays at the warehouse.
- One truck serves **one unit per trip**: with a single truck, units are
  supplied one by one.
- **Hold convoy** (global toggle): no new dispatches while on; trucks already
  out finish their trip.

### 2.4 Movement, routing and danger

- Trucks have **3 move points per turn** *(tunable)* and use vehicle terrain
  costs (forest 2, ruins 1.5, ford 1.5, river impassable). Unspent points are
  lost (no bank).
- Route = shortest path over what the **player knows**:
  - impassable: river, hexes holding a detected enemy, revealed mines (v1);
  - +3 cost for each hex adjacent to a detected enemy;
  - +1.5 cost for a hex with a last-seen "?" marker.
  If no route exists the truck waits (at the warehouse, or where it stands).
- Routes are recomputed every step, so trucks swerve around newly detected
  enemies.
- **Delivery:** entering the target unit's hex delivers the cargo at once
  (drones up to the unit's maximum; for a UAV order the new UAV is ready at
  once and can be ordered to launch on that turn, 6.9). Surplus crates stay
  on the truck. The truck then drives back to the warehouse; on arrival any surplus is refunded to the pool
  and the truck becomes idle (it can be dispatched again on the next
  logistics step).
- If the target is destroyed while the truck is on its way, the truck turns
  back and its cargo is refunded on arrival.
- **Recall** (per truck): turn back now; cargo refunded on arrival.

### 2.5 When trucks act: updated turn resolution order

The original order is kept, with step 5 removed and a logistics step added
after detection (so trucks route on the freshest information):

1. Player phase (strikes, UAV orders, toggles, purchases). UAV launch,
   re-task and recall orders are carried out at the end of this step, just
   before AA fire (6.3, 5.33).
2. AA fire.
3. Enemy movement, in spawn order. An enemy entering a hex holding a truck
   destroys the truck (like any support unit) and keeps moving.
4. Outpost combat.
5. *(removed — no supply lines to cut)*
6. Turn counter +1.
7. Spawn.
8. Upkeep: fixed income (6.1), UAV timers, FPV launch flags reset, trucks
   bought last turn join the fleet.
9. Detection (enemies, then hidden mines; 5.28).
10. **Logistics:** dispatch idle trucks (section 2.3), then move every truck in
    transit (section 2.4), in truck id order. A truck that steps into a hex
    holding an **undetected** enemy (or a hidden mine, v1) is **ambushed**:
    it is destroyed, its cargo is lost, and the ambushing enemy becomes
    detected for this turn (logged as "Truck ambushed"). A hidden mine goes
    off first and is logged as "Truck mined" (5.28).
11. End check.

### 2.6 Between waves

When a wave is cleared: trucks in transit return to the warehouse at once and
their cargo is refunded; outposts heal to full; then a **lull restock** fills
every FPV spot to full stock (2 supply per drone, priority units first, then
unit order) as far as the pool allows. During planning no turns pass, so
trucks do not move.

### 2.7 Enemy interaction

- Raiders hunt the nearest FPV spot, recon wing, decoy **or truck in transit**
  within 6 hexes.
- Enemies know where trucks are (like other support units).
- "Supplied" in the UI now means "a truck can currently reach this unit"
  (a route exists from the warehouse). The FPV stock pips are green when
  reachable and orange when not.

### 2.8 Player-facing feedback

- Trucks are drawn on the map with their planned route as a dashed line and
  a cargo indicator; deliveries, ambushes and refunds appear in the field log.
- The panel shows the fleet (idle / en route / returning, cargo), the request
  queue in dispatch order, and buttons: Buy truck, Hold convoy, per-unit
  Priority, per-truck Recall.

## 3. Changes to v1 content in the original spec

- **Supply hub removed** (and with it: max 3 hubs, supply lines, cutting and
  re-laying lines). Player unit types: FPV spot, recon wing, hidden outpost,
  decoy (v1), plus trucks.
- **Sapper (v1) redesigned:** HP 1, MP 1, goal = the nearest hex within 6 that
  a truck used in the last 5 turns, else the warehouse. On such a hex it
  plants a mine (carries 2, at most one per turn). Mines are hidden until a
  sensor detects that hex (same chances as spotting an infantry there).
  A truck entering a hidden mine is destroyed; revealed mines are avoided by
  routing and can be cleared by an FPV strike.
- **Upgrades:** "Field depot" becomes **Motor pool** (+1 maximum fleet size and
  trucks get 4 move points); "Quick repair" becomes **Armored cabs** (each
  truck survives its first ambush or overrun per wave, turning back
  immediately). The other six upgrades stay as specified.
- **Difficulty settings** scale the supply cap and the income, not enemy stats
  (as in the original spec).

## 4. Engineering rules (all milestones)

- TypeScript strict, Vite, Vitest, Canvas 2D. Node 22.
- `src/core` is pure and deterministic: no DOM, no `Math.random`, no
  `Date.now`; all randomness from the seeded generator stored in the state.
  A game is fully described by `seed + options + action list`.
- The client only talks to the engine through its public API
  (`newGame`, `apply`, `legalActions`, `view`, and save/load helpers) and
  never reads hidden information.
- Every module has TSDoc on its exports; rules code cites the section of this
  document or the original spec it implements.
- Every rule has unit tests; golden replays guard against accidental balance
  changes.
- Terminology: docs, comments, task descriptions and UI text describe the
  game in board-game terms: "the player", "game units", "enemy units",
  "hit chance", "dice roll". Mechanics are abstract game rules and are not
  related to real-world equipment, tactics or events. Existing code
  identifiers keep their names.

## 5. Clarifications made during implementation

Points the documents above left open, decided while building the M1 engine.
Each is covered by tests; the balance milestone may revisit any of them.

**Turn flow**

1. **Wave start.** `startWave` begins turn 1 with spawn, detection, logistics
   and the end check (steps 7, 9, 10, 11 of 2.5). There is no upkeep on turn 1
   because no turn has passed.
2. **Wave clear order** (2.6). On the final wave a clear is an immediate
   victory (no bonus). Otherwise: trucks in transit return and their cargo is
   refunded → units still packing, travelling or digging in finish at once
   (5.35) → +5 bonus → outposts heal → UAVs flying or recharging are ready
   (prototype behaviour; the spec says "land and recharge", but no turns pass
   in planning, so the UAV would start the next wave grounded) and pending
   UAV orders are dropped (5.33) → FPV launch flags reset → danger memory
   ×0.85 → lull restock → next wave's queue and intel. (Village raids no
   longer exist, 6.1.)
3. **All outposts heal** between waves (the spec's "if supplied" condition no
   longer applies: outposts do not take crates).
4. **A strike can clear the wave** at once: the end check also runs after each
   strike.
5. *Superseded by 6.1 (villages give no income and are not raided; see
   5.32).* **Raid length.** "3 turns without income" was literal (owner
   decision): a raid cost the village exactly 3 incomes, so upkeep collected
   income *before* the raid counters ticked.

**Economy**

6. **The supply cap applies to every addition**: income, wave bonus, truck
   refunds and unit refunds (cancelled placements and units back at base,
   5.35; the prototype did not cap removal refunds). Supply above the cap is
   lost and counted in `stats.supplyWasted`.
7. *Superseded by 6.6 and 5.35 (a unit is removed by a return order and
   refunded in full when it reaches the warehouse).* **Removing an FPV
   spot** refunded half its price; its drone stock was not refunded.

**Trucks (section 2)**

8. **Dispatch order.** Requests no truck can reach are skipped (they wait).
   The queue order is strict: if the best reachable request cannot be paid
   for (fewer crates affordable than it needs at minimum), no truck is
   dispatched this step, so cheaper requests do not jump the queue.
9. **A UAV order is indivisible**: a truck loads both crates or none.
10. **Routing penalties** (2.4) are applied once per hex: +3 if the hex is
    adjacent to at least one detected enemy, +1.5 if it holds at least one
    last-seen marker.
11. **"In transit"** (2.7, raider targets and overruns) means any truck that
    is not idle and not on the warehouse hex. Trucks on the warehouse hex are
    never destroyed.
12. **An ambush** detects every enemy in the hex, not only the first.
13. **After delivering**, a truck keeps its remaining move points and starts
    home in the same turn. A UAV delivery requires the wing's UAV to still be
    lost; otherwise the truck turns back.
14. **Spawning onto a truck** destroys it, like an enemy entering its hex.
15. **Recall at the warehouse**: a truck recalled before it left is refunded
    at once and becomes idle.
16. **Lull restock** (2.6) fills FPV spots only, whether or not a truck could
    reach them. Ordered replacement UAVs stay requests and are delivered by
    truck during the next wave. Ordering a UAV and toggling Priority or Hold
    convoy are allowed during planning.

**Units**

17. **Fords are buildable** (the prototype allows it; only river hexes are
    excluded besides the build zone, spawn hexes and the warehouse).
18. *Superseded by 6.3 (UAV orders; see 5.33).* **UAVs in planning.**
    Launching in planning does not scan and does not use
    the turn's re-task; re-tasking is unlimited in planning; recalling in
    planning makes the UAV ready at once (no flight time has passed). During
    a wave a UAV can be launched or re-tasked once per turn, and re-tasking to
    the current loiter centre is not allowed.

**Enemies and map**

19. **Tie-breaks.** When raiders or armor have several targets at the same
    distance they pick the lowest id (ids come from one counter shared by
    units and trucks, so this is the oldest). Spawn sectors exclude river
    hexes.

**Hidden information**

20. **Rejections leak nothing**: striking a hidden enemy and a non-existent
    one give the same reason (`enemyNotVisible`).
21. **Visible events.** Steps of an enemy are shown only if it was detected
    when it moved and is still detected; a hidden enemy's id is removed from
    contact events (bumps, overruns, warehouse hits, outpost fire, UAV
    losses). (Village raids, whose hidden raider also lost its kind, no
    longer exist; 6.1.)
22. **Enemies still to arrive.** The view shows how many enemies of the
    current wave have not spawned yet (as the prototype does), but not their
    kinds or sectors. Whether this count should be hidden is open.

**FPV strikes (M3a)**

23. **Streak protection** (spec "(v1)") *(M3a)*. Each FPV spot counts its
    duds in a row (`dudStreak`). From 2 duds on, every strike from that spot
    gets +0.15 hit chance until one hits (a hit resets the count to 0); the
    bonus does not stack. The bonus never lifts a chance above 0.95 and never
    lowers one that is already higher (upgrades). It applies to the jammed
    chance too (0.40 → 0.55), to strikes on mines, and to the shown and the
    real chance alike, so "possible jamming" hints still work. Streaks are
    kept across waves ("the next strike" is literal). The view shows the
    bonus per spot (`streakBonus`), each striker's odds (`strikerChances`)
    and uses the first striker's odds as `strikeChance`; `strike` events
    carry the `streakBonus` that was included in `chance`.

**Enemy AI (M3a)**

24. **Escorts** (spec "(v1) improvements") *(M3a)*. AA teams and EW trucks
    pick the nearest infantry within 6 hexes (ties: lowest id; re-evaluated
    before every step) and move until they are within 1 hex of it. An escort
    next to its leader waits for it (also while the leader is pinned) and
    trails it as it moves on, so it ends up 1 to 2 hexes behind; it never
    enters its leader's hex on purpose. With no infantry within 6 hexes (none
    left, or too far) it heads for the warehouse as before.
25. **Lane spread** (spec "(v1) improvements") *(M3a)*. During enemy
    movement each enemy, in spawn order, plans its route to its goal at the
    start of its move; after it has moved, that route is added to the turn's
    lane traffic. Every later enemy pays +0.5 path cost per route already
    planned through a hex. All ground enemies spread (hunters and escorts
    too); pinned enemies plan nothing. Lane traffic lives only for one
    movement step and is not saved. On a map with two equal fords, a wave
    from one sector now uses both.
26. **Distance fields** (spec "(v1) improvements") *(M3a)*. Enemies no longer
    run a Dijkstra per step: each step descends a distance field to the
    goal (one backwards Dijkstra), cached for the turn per enemy kind, cost
    field and goal, and shared by every enemy and step that uses it. A step
    is still a cheapest-path step with the goal re-evaluated first; only the
    tie-break between equally cheap paths changed (lowest neighbour index).
    Measured: a 40-enemy turn on 11 × 15 takes about 2 ms; 80 enemies on
    21 × 29 about 12 ms (the M1 search took about 15 ms without lane
    spread). `tests/perf.test.ts` guards both with generous bounds.

**New enemy types (M3a)**

27. **Scout drone** (spec "(v1)") *(M3a)*. Letter S, HP 1, 3 move points,
    harmless (damage 0). It **flies**: a new movement class `air` with cost 1
    on every terrain, river included; it ignores the stacking limit and does
    not count for it, is never pinned, never bumps outposts, and outposts
    never engage it (nor does it fire back). It never overruns units or
    trucks, ambushes trucks or hits the warehouse, and truck
    routing ignores scouts and their last-seen markers. It has no terrain
    cover: sensors see it at their open-field chance (jamming still
    applies). FPV spots strike it like any enemy, and a kill leaves danger
    memory as usual. Every outpost within 2 hexes of the hex it spawns on or
    enters is **revealed** (`outpostRevealed`, cause `scouted`; holding fire
    does not help), so armor can hunt it from the same turn on. Its goal is a
    **sweep**: the nearest FPV spot or recon wing it has not flown over yet
    (ties: lowest id), then the warehouse (flying over does nothing), then
    the nearest spawn hex of any sector (ties: lowest index; a map without
    spawn hexes uses the nearest edge hex), where it **leaves the map**
    (`enemyLeft`; not a kill, no danger memory), so a scout-only wave always
    ends. Flyers neither pay nor add lane traffic (5.25).
28. **Sapper and mines** (section 3) *(M3a)*. Letter P, HP 1, 1 move point,
    damage 1, foot, avoids revealed outposts, carries 2 mines.
    - **Truck traffic:** every hex a truck enters during a wave is stamped
      with the wave turn (never the warehouse). "Used in the last 5 turns"
      means stamped on turn `t` with `turn − t < 5`, where `turn` is the
      turn whose enemy movement is running. Traffic is forgotten when a wave
      is cleared (turn numbers restart).
    - **Goal:** while it carries a mine, the nearest *minable* hex within 6
      (ties: lowest index): recently used, not the warehouse, no mine and no
      player unit on it. Otherwise (no mines left or nothing in range) the
      warehouse, which it hits like infantry.
    - **Planting** is part of its move: on a minable hex at the start of its
      move it plants and does not move; after a step onto one it plants and
      stops. Planting empties its bank, so it plants at most one mine per
      turn; at most one mine per hex. A pinned sapper does not move and so
      does not plant. Enemies ignore mines (their own and others').
    - **Hidden mines:** rolled after the enemies at detection (step 9), with
      the chances of spotting an infantry on that hex (sure within 1 hex of
      an outpost or the warehouse, the terrain's ground chance at 2, the
      terrain's UAV chance under a UAV, ×0.6 near an EW truck). Revealing
      is permanent. (The immediate scan of a UAV launched or re-tasked
      during a wave is gone since 6.3: a UAV rolls hidden mines in the
      detection step like enemies; 5.33.)
    - **Trucks:** a truck entering a hidden mine is destroyed with its cargo
      and the mine is used up (`truckMined`; this happens before any ambush
      on that hex, and no enemy is detected by it). Revealed mines are
      impassable for truck routing; hidden mines are unknown to routing,
      the view and the "supplied" status.
    - **Clearing:** a new wave action `strikeMine` (FPV spot, revealed mine
      within range): one drone and the spot's launch, at the same chance as
      a strike on an enemy on that hex (jamming, streak protection and the
      "possible jamming" hint included). A hit removes the mine
      (`stats.minesCleared`). Hidden mines and empty hexes are rejected alike
      (`mineNotVisible`).
    - **Between waves** every mine is removed (`minesSwept` lists the
      revealed ones; hidden ones vanish silently).
    - **Visibility:** the view lists revealed mines with strike odds
      (`mines`) and the hexes sappers may target (`recentTruckHexes`).
      `minePlanted` is shown only if that mine is revealed by the end of the
      action, without the id of a hidden sapper; `mineRevealed`,
      `truckMined`, `mineStrike` and `minesSwept` are always shown.

**Simulator findings**

29. **Range means walking distance** *(simulator finding)*. A hunter's
    target, an escort's leader and a sapper's truck hex count as "within
    range" (6) only if the enemy's cheapest path there (under its own cost
    field) also takes at most 6 steps. Before, a raider at the edge of its
    range with the target across a river flipped between hunting and
    marching on the warehouse and walked back and forth forever. One
    Dijkstra from the enemy serves all candidates within 6 hexes.
30. **Enemies make way** *(simulator finding)*. A ground enemy whose next hex
    already holds 2 enemies swaps places with one of them, if that enemy is
    not pinned, can enter the mover's hex and either is an escort waiting
    for its leader, or wants to step into the mover's hex itself (two groups
    meeting head-on pass each other). The first such enemy in spawn order
    makes way; it spends no move points, the hex it enters applies as
    usual, and no hex ever holds more than 2 enemies. Otherwise the mover
    waits as before. Without this, escorts waiting on their leader's next
    hex (5.24) blocked it forever and some waves never ended.

**Campaign (Slice 1)**

31. *Superseded by 6.8 (wave table).* **Waves 6 to 10** (spec "(v1) Campaign") *(Slice 1)*. Waves 1 to 5 are
    unchanged; each later wave adds 2 enemies (16, 18, 20, 22, 24):

    | Wave | Inf | Rdr | Arm | AA | EW | Scout | Sapper | Total | Note |
    | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
    | 6 | 6 | 3 | 2 | 2 | 1 | 2 | 0 | 16 | Scout drones reveal outposts |
    | 7 | 7 | 3 | 2 | 2 | 1 | 1 | 2 | 18 | Sappers mine truck routes |
    | 8 | 7 | 4 | 2 | 2 | 1 | 2 | 2 | 20 | More raiders |
    | 9 | 8 | 4 | 3 | 2 | 2 | 1 | 2 | 22 | Heavy armor, double jamming |
    | 10 | 8 | 4 | 3 | 3 | 2 | 2 | 2 | 24 | Three-sector assault |

    A wave may fix its number of sectors (`WaveDef.sectors`); only wave 10
    does (3). Such a wave draws no "two sectors?" roll, so the random draws
    of the other waves are unchanged; intel then shows exactly the real
    sectors (the false-sector rule applies only to single-sector waves).
    Clearing wave 10 is the victory. Not rebalanced yet: the simulator's
    balanced bot wins about 28% of the 10-wave games.

**Playtest changes (Slice 2)**

32. **Fixed income** (6.1) *(Slice 2)*. Every wave turn's upkeep adds
    `economy.incomePerTurn` (5) to the pool, capped (5.6); turn 1 has no
    upkeep and so no income (5.1). Clearing a wave still adds the +5 bonus.
    Villages stay on the map as terrain (movement costs and spot chances
    unchanged) but give no income, and enemies entering them do nothing
    special. The view's `income` is the fixed amount; the village list, the
    raid counters (`raided`) and the `villageRaided` event are gone (save
    version 3 drops `raided`).
33. **UAV orders** (6.3) *(Slice 2)*.
    - **One standing order per recon wing** (`order` on the wing, shown in
      the view): `launchUav` (ready UAV), `retaskUav` (flying UAV, not to
      its current loiter centre) or `recallUav` (flying UAV). A new order
      replaces the pending one (`uavOrderPlaced` names the replaced order);
      giving exactly the pending order again is rejected (`orderUnchanged`).
      `cancelUavOrder` removes it (`noUavOrder` without one). Orders can be
      changed any number of times; the once-per-turn re-task limit is gone.
      UAVs never fly during planning, so planning only knows launch orders.
    - **Execution:** in unit order, at the start of `endTurn` before AA fire,
      and at `startWave` (orders given in planning) before turn 1's spawn and
      detection. A launch into the range of an AA team can therefore be shot
      down in the same enemy turn; a re-task or recall away from it is safe.
      An order that no longer fits the UAV is dropped without effect (normal
      play cannot reach that state).
    - **Flight time counts from arrival:** a UAV launched at the start of
      `endTurn` keeps its full battery at that turn's upkeep, so every launch
      (at wave start or during a wave) watches its area in exactly
      `flightTurns` detection steps, as an immediate scan plus the following
      detection steps did before. A recall gives the same recharge as before
      (`max(1, 3 - floor(turnsLeft / 2))`), and that recharge already ticks
      at the same turn's upkeep.
    - **No immediate scan:** the new area is first rolled in the detection
      step (enemies, then hidden mines; the `uavScan` spot and reveal cause
      is gone).
    - **Wave clear:** pending orders are dropped (UAVs are ready again
      anyway), without events.
    - **Saves:** version 3 adds `order: null` to every wing and drops the
      flying UAV's `taskedTurn`; a version 2 planning save with a UAV in the
      air (launched in planning under the old rules) gets a launch order to
      the same centre instead.
34. **Unit-first strikes in the client** (6.2) *(Slice 2)*. The engine's
    `strike` and `strikeMine` actions already name the FPV spot; the change
    is in the client. With an FPV spot selected during a wave, every target
    it can strike now (detected enemies, then revealed mines) is highlighted
    with that spot's shown hit chance, and its card lists one Strike button
    per target. Tapping a highlighted hex strikes from that spot (on a hex
    with several targets: the first enemy in view order, else the mine; the
    card's buttons reach the others) and the spot stays selected. Once the
    spot cannot strike (launched this turn, no drones), taps select as
    usual. Selecting an enemy or a mine shows its information and the FPV
    spots in reach with their odds (each button selects that spot), or why
    no spot can strike it; it never strikes.
35. **Timed deployment** (6.6) *(Slice 2b)*.
    - **Orders.** `place` is a placement order: it pays the price at once
      and puts the new unit *in reserve*, waiting at the warehouse (its hex
      is the warehouse, its `destination` the planned hex; the client draws
      it on the planned hex). `moveUnit` gives a deployed unit a move order
      or, for a unit in reserve, changes its planned hex for free.
      `returnUnit` orders a deployed unit back to base (its destination is
      the warehouse). `cancelUnitOrder` drops a unit in reserve with a full
      refund (`placementCancelled`; the supply cap applies) or removes a
      move or return order (`unitOrderCancelled`). All four are planning
      only (`notPlanning`). New reasons: `destinationTaken` (another order
      already leads there), `notDeployed` (a return order for a unit in
      reserve: cancel it instead) and `noUnitOrder` (nothing to cancel);
      `orderUnchanged` also covers giving the same destination or a second
      return order. A destination must be buildable (`notBuildable`), with
      no unit standing on it (`hexOccupied`) and no other order leading
      there. A unit with a move order still stands on its hex during
      planning, so two units cannot swap hexes in one planning phase.
    - **Unit states.** `ready`, `reserve`, `packing`, `travelling`,
      `diggingIn`. A unit *stands* on its hex while ready, packing or
      digging in; it holds that hex for placement and blocking.
    - **Turn counting.** At wave start, before the planned UAV orders,
      units in reserve start travelling and units with an order start
      packing (`deploymentBegun`). Turn 1's logistics step already moves
      the new units. Packing units start travelling at the next upkeep
      (turn 2) and first move in turn 2's logistics step. A unit that
      reaches its destination in a logistics step stops (its remaining move
      points are lost) and digs in for the rest of that turn
      (`unitArrived`); at the next upkeep it is ready (`unitReady`), so it
      already detects in that turn's detection step. Example: a new outpost
      3 field hexes from the warehouse arrives in turn 1 and is ready from
      turn 2; an existing unit moved 3 field hexes packs in turn 1, arrives
      in turn 2 and is ready from turn 3.
    - **Travel** is truck travel (2.4): `travelMovePoints` of vehicle
      terrain cost per turn (*tunable* per unit kind, 3 for every kind like
      the truck), over the truck cost field (what the player knows),
      re-routed before every step; with no route the unit waits
      (`unitBlocked`). Travelling units move after the trucks, in id order
      (`unitMoved` per step). Entering a hex with a hidden mine destroys the
      unit and uses the mine up (`unitMined`); otherwise entering a hex with
      undetected ground enemies destroys it and spots them all
      (`unitAmbushed`, spot cause `ambush`). Travelling units leave no truck
      traffic (sappers do not target their routes) and do not stop a sapper
      planting on their hex. The warehouse hex is safe.
    - **Return to base.** A returning unit is removed when it reaches the
      warehouse and its full price is refunded (`unitReturned`; the supply
      cap applies; drone stock is not refunded). Destroyed on the way, it
      gives nothing.
    - **Idle units.** A unit that is not ready does not detect and gives no
      coverage, cannot strike (`unitNotReady`), gets no UAV orders
      (`unitNotReady`; also a ready wing with a move or return order, and
      giving a wing such an order cancels its pending UAV order), asks for
      no supply and no truck is sent to it. An outpost that is not ready
      neither fires nor pins, and adjacent enemies do not shoot it (as on
      hold fire); while it stands on its hex it still blocks it (an enemy
      stepping in bumps and reveals it). Hold fire and truck priority can
      still be toggled, and UAV timers tick as usual.
    - **Exposure.** An enemy entering or spawning on the hex of a
      travelling unit destroys it (`unitOverrun`), outposts included.
      Hunters that target trucks (raiders) also hunt travelling units;
      hunting FPV spots, recon wings or revealed outposts only counts units
      standing on their hex. Scout drones sweep and reveal standing units
      only, and enemy routing around revealed outposts counts standing ones
      only. A packing or digging-in unit is attacked as usual.
    - **Wave clear** (5.2): right after the trucks return, every unit still
      packing, travelling or digging in finishes at once. Returning units
      arrive and are refunded; the others stand ready on their destination
      (`unitReady`).
    - **Player view.** Every own unit shows `deploy`, `destination` and
      `route` (the hexes it would drive now; `null` without a destination
      or a route). `buildable` lists the hexes a placement or move order
      may target now. A unit in reserve is `reachable` if its planned hex is.
    - **Saves.** Version 4: every unit of an older save is ready, with no
      order.
36. **Recon conveniences** (6.9).
    - **Delivery.** A delivered UAV is `ready` at once (no `uavReady`
      event); a launch ordered that turn is carried out at the next End turn.
    - **Auto-order UAV.** `toggleAutoOrder` (recon wings, planning or wave,
      undoable like the other toggles). When AA fire downs the UAV of a wing
      with the setting on, `uavDown` is followed by `uavOrdered` with
      `auto: true`. Turning the setting on while the UAV is lost and not yet
      ordered orders it at once. Turning it off keeps a request already
      placed.
    - **Supply wait.** When dispatch stops because the pool cannot pay for
      the best request while an idle truck is free, every UAV request still
      queued cannot be paid for either: each wing not already waiting gets
      `supplyWait` and one `uavOrderWaiting` event. The flag clears when a
      truck loads for the wing, so the next wait is told again. This applies
      to any replacement request, also one ordered by hand.
    - **Saves.** Version 5: every recon wing of an older save gets
      Auto-order UAV on and no supply wait.

## 6. Owner decisions after the first playtest (builds 1–2)

These supersede the sections above where they conflict.

1. **No village economy.** Villages no longer give income and enemies no
   longer raid them; a village is plain terrain (it keeps its terrain
   values for movement and detection). Supply arrives automatically: a
   fixed income every wave turn plus the bonus when a wave is cleared
   (amounts *(tunable)*, starting from the old typical income of 5 per turn
   and +5 per cleared wave; cap 30).
2. **Unit-first actions.** The player selects their own unit first, then
   what it does. To strike, select an FPV spot, then one of the detected
   targets it can reach (each shows its hit chance); when several FPV
   spots could reach a target, the player chooses which one by selecting
   it. Selecting an enemy on its own only shows its information.
   *Amended by 6.9 (one target panel).*
3. **UAV orders execute next turn.** Launching, re-tasking and recalling a
   recon wing's UAV are *orders*: the player plans the destination (shown as
   a planned area) and can change or cancel it until End turn. The order is
   carried out at the start of the enemy turn, before AA fire, so moving a
   UAV away from a detected AA team still protects it; the new area is first
   seen in the detection step, i.e. on the next turn. There is no immediate
   scan any more. An order given in planning is carried out when the wave
   starts.
4. **Upgrade picks and decoys are postponed** (section 7).
5. **One-screen game UI.** The client is redesigned as a game screen with no
   page scrolling, phone portrait first. Draft options are reviewed by the
   owner before implementation.
6. **Deployment takes time** (replaces the free-removal rule recorded
   first). Game units no longer appear or move instantly.
   - **New units.** In planning the player picks the hex for each new game
     unit. This is an order: paid when given, fully refunded when cancelled
     during planning, and its hex can be changed for free (this is the
     planning undo). When the wave starts, each new unit sets off from the
     warehouse and travels like a truck (same move points, terrain costs and
     routing over what the player knows, section 2.4). After reaching its
     hex it spends **1 turn digging in**, then it is ready.
   - **Moving existing units.** In planning the player can order an
     existing unit to another hex, and change or cancel that order for free.
     When the wave starts the unit spends **1 turn packing up**, then
     travels, then spends 1 turn digging in.
   - **Not ready means idle.** While packing, travelling or digging in, a
     unit does not act: no detection, no launches or strikes, no outpost
     combat, no supply requests. A travelling unit is exposed like a truck:
     an enemy unit entering its hex destroys it, and stepping into an
     undetected enemy unit or a hidden mine destroys it (ambush); hunters
     that target trucks may target it. A packing or digging-in unit stands
     on its hex and can be attacked as usual.
   - **Timing.** Travel happens in the logistics step (section 2.5), after
     the trucks. A new FPV spot carries its starting stock with it; a moving
     unit keeps its stock. Move points per unit kind are tunable, starting
     at the truck's value. When a wave is cleared, units that are still
     packing, travelling or digging in finish at once and are ready (as
     trucks return at once, section 2.6).
   - **Rules kept.** Orders are given only in planning; during a wave units
     cannot be moved or removed. A destination must be a buildable, empty
     hex that is no other order's destination. The exact turn counting is
     settled in 5.35.
   - **Removing a deployed unit** is also an order (replaces the half
     refund of 5.7): in planning the player orders the unit back to base
     (free to cancel). When the wave starts it spends 1 turn packing up and
     then travels to the warehouse like a truck. If it arrives, its full
     price is refunded (the supply cap applies); if it is destroyed on the
     way, nothing is refunded. A unit still on its way when the wave is
     cleared arrives at once. Because removing and rebuilding takes longer
     than moving, it is never the better choice.
7. **Maps larger than the screen.** The UI must not assume the 11x15 map:
   maps of any size pan and pinch-zoom, with a Fit control and a minimap.
   Map size becomes a menu option later.

8. **Gradual wave progression.** The campaign teaches one threat at a
   time so the player can build up their defence:
   - wave 1 is infantry only;
   - raiders (bikes) join from wave 2 (changed by 6.11; was wave 3);
   - at most one new enemy kind per wave, first met in small numbers, and
     followed by a wave without a new kind where the pace allows;
   - wave 10 is the finale from three sectors.

   | Wave | Composition | New |
   | --- | --- | --- |
   | 1 | infantry 5 (3 appear in the first turn) | infantry |
   | 2 | infantry 5, raider 2 | raider |
   | 3 | infantry 4, raider 1 | |
   | 4 | infantry 5, raider 2 | |
   | 5 | infantry 5, raider 2, AA 1 | AA team |
   | 6 | infantry 5, raider 2, AA 1, armor 1 | armor |
   | 7 | infantry 6, raider 2, AA 1, armor 1, EW 1 | EW team |
   | 8 | infantry 6, raider 3, AA 1, armor 2, EW 1, scout 1 | scout |
   | 9 | infantry 7, raider 3, AA 2, armor 2, EW 1, scout 1 | |
   | 10 | infantry 8, raider 4, AA 2, armor 3, EW 2, scout 2, 3 sectors | |

   Counts are *(tunable)* in the balance pass; the order of introduction is
   the decision. **Intel brief:** at the start of every planning phase the
   wave intel opens on its own (estimated count, kinds, likely approach
   sides), and kinds the player meets for the first time are marked NEW
   with one line on what they do.

9. **One target panel and recon conveniences** (after Build 6 playtest).
   - **One target panel.** Selecting a target, whether by tapping an FPV
     spot first or the enemy unit first, opens the same panel: the target's
     info, one chip per FPV spot that can reach it (hit chance, drones
     left) and the STRIKE button. One tap on a chip previews that spot (its
     line and odds), one tap on STRIKE confirms. Tapping the enemy first
     preselects the spot with the best hit chance (then most drones, then
     nearest); tapping a spot first preselects that spot. If the target
     survives, the panel stays open, the spot that struck is marked used,
     and the next best spot is preselected.
   - **New UAVs are ready on delivery.** A replacement UAV can be ordered
     to launch on the turn it arrives (no recharge after delivery;
     supersedes the 2 turns in section 2.4).
   - **Auto-order UAV** (per recon wing, on by default). When the wing's
     UAV is lost, the replacement request is placed at once, as if the
     player had pressed Order new UAV. If the pool cannot pay for the
     crates when a truck would load, the request waits in the queue as
     usual and the player is told so with a notice. Turned off, the
     player orders by hand. (From Build 19 it is always on, without a
     switch or an order by hand: item 15.)
   - **Loss notices.** A notice tells the player when a UAV is shot down or
     a game unit or truck is destroyed. When a hidden outpost is discovered
     and attacked, the notice comes *before* the fight is shown; the fight
     plays out after the player closes it (only the first discovery).
     Destroyed units leave a mark on their hex until the wave ends. For
     the first turn the mark is a fresh one that stands out (fire and
     smoke), so the player sees what was just lost; from the next turn on
     it is the regular destroyed icon.

10. **Next changes noted after Build 7** (built in Build 10, except the
    notice before a discovered outpost's fight in 6.9).
    - **Auto-order timing.** An automatic UAV order is placed when the
      player ends the turn (End turn, or Start wave in planning), not when
      the switch is turned on and not at the start of planning. Until then
      the switch can be changed freely. (Changes 5.36.)
    - **Hidden and revealed outposts look different.** Two looks: hidden
      (Hold fire on and not revealed) and not hidden (firing, or revealed).
      An outpost that moves to a new hex arrives hidden again: enemy units
      lose track of it, and with Hold fire on it keeps the hidden look
      until it fires or is found.
    - **Hold fire is on by default.** A new outpost arrives with Hold fire
      on, and so does an outpost that moved and is hidden again. The player
      turns it off to let the outpost fire and pin, or uses a surprise
      attack. The intel or the placement hint should say that an outpost on
      Hold fire does not stop anyone. (Simulator bots must turn it off
      themselves.)
    - **Surprise attack.** When a hidden outpost attacks an adjacent enemy
      unit, that first attack gets a surprise bonus to its hit chance
      *(tunable, e.g. +20 points)*. The owner chose a direct attack in
      the player's turn: a hidden outpost next to a detected enemy unit
      appears as a chip in the target panel. The attack reveals the
      outpost and turns Hold fire off; an outpost that attacked this way
      does not fire again in that turn's outpost combat, but adjacent
      enemy units still hit it there.
    - **Infantry attacks nearby units.** Infantry still heads for the
      warehouse, but goes for an FPV spot or recon wing that is close and
      roughly on its way: it locks on when the unit is within 2 hexes of
      walking distance and the detour adds at most 3 hexes *(tunable)*,
      and keeps that target until it is destroyed, moves away beyond 4
      hexes, or can no longer be reached. The gap between locking on (2)
      and letting go (4) stops it from switching back and forth.
    - **AA and EW teams escort armor too**, not only infantry (nearest
      leader of either kind). A leader takes at most one AA team and one
      EW team: an AA or EW team whose nearest leader already has an
      escort of its kind looks for the nearest free leader, and heads for
      the warehouse when there is none. As built, an escort looks for a
      leader within 12 steps (was 6) and keeps it until it is destroyed.

11. **Changes after the Build 7 playtest** (built).
    - **Pause before the Area cleared card.** The card waits about 1.4
      seconds after the wave ends, so the last hit is seen on the map. A tap
      or Enter shows it at once.
    - **No UAV orders on the last turn of flight.** A UAV with 1 turn left
      returns to recharge anyway, so Go to spot and Recall are refused.
      It therefore cannot be pulled out of AA range on that turn.
    - **A revealed outpost cannot hold fire.** The switch is disabled while
      the outpost is revealed, and being revealed (also by a scout) turns
      Hold fire off. Moving the outpost hides it again (6.10), which makes
      Hold fire available again.
    - **Outposts have 2 HP** (was 3): fragile once discovered. Armor (2
      damage) destroys one in a single hit.
    - **Harder first waves.** Wave 1: 5 infantry, 3 of them in the first
      turn (then the usual 2 a turn). Wave 2: 5 infantry and 2 raiders. The
      table in 6.8 is updated; waves 3 to 10 are unchanged.

12. **Enemy hits are dice rolls; no sappers for now** (built).
    - **65% hit chance.** An enemy unit next to a firing outpost no longer
      hits for sure: infantry, raiders and armor each roll 65% once per turn
      (infantry and raiders 1 damage, armor 2). The aim: one outpost on its
      own stops about two infantry units on average (2.1 when one arrives per
      turn), but loses to one armor (it is destroyed by the first hit).
    - **Sappers are in no wave** to keep the game simple: they leave waves 9
      and 10, which get no replacement. Their rules and tests stay in the
      engine, and the Sapper risk overlay and the help text are hidden while
      no wave has them, so putting them back is a change of the wave table.
      They return as the air unit of section 7, item 5.
13. **Localization: Ukrainian is the next language** (built in Build 26,
    section 6.20; docs/LOCALIZATION.md).
14. **Support units and map sizes** (built).
    - **AA teams, EW trucks and scout drones are support only.** A wave is
      over when no fighting enemy unit (infantry, raider, armor; sappers
      too, once they return) is left on the map or still to arrive. The
      support units still there withdraw; they are not counted as destroyed.
      When its leader is destroyed, an escort looks for another one.
    - **More fighting units.** Waves 5 to 10 get one more infantry or armor
      unit for every AA team and EW truck in them (table below). It replaces
      the table in 6.8 for these waves; waves 1 to 4 are as in 6.11.

      | Wave | Infantry | Raider | AA | Armor | EW | Scout | Total |
      | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
      | 5 | 6 | 2 | 1 | | | | 9 |
      | 6 | 6 | 2 | 1 | 1 | | | 10 |
      | 7 | 7 | 2 | 1 | 2 | 1 | | 13 |
      | 8 | 7 | 3 | 1 | 3 | 1 | 1 | 16 |
      | 9 | 9 | 3 | 2 | 3 | 1 | 1 | 19 |
      | 10 | 10 | 4 | 2 | 5 | 2 | 2 | 25 |

    - **Map size is chosen when a game starts:** Small 9 × 12, Standard
      11 × 15 (the default), Large 15 × 20, Very large 19 × 26, Huge 25 × 34,
      or a custom size from 7 to 31 columns and 9 to 41 rows. Terrain
      features, rows and sectors scale with the size. Waves, supply and
      ranges do **not**: the other sizes are for trying out and are
      deliberately not balanced yet.
    - **Decoy units are skipped for now** (section 7, item 3).

15. **UAV missions** (built, Dec 22). Steering UAVs by hand was most of the
    play time and felt like grinding.
    - **A mission** is up to 6 points within the wing's range, in order. The
      UAV flies to the next point at every End turn and starts over after the
      last one; one point means it stays. Every flight starts at point 1. The
      mission is kept through recharging, losses and waves. It can be planned
      while a new or moving wing is still on its way, from the hex it goes
      to; points left out of range by a move are skipped.
    - **Launch: Auto** (default: a ready UAV launches by itself at End turn and
      Start wave) **or By hand** (it waits for Launch mission). When its UAV
      is shot down the wing switches to By hand (until Build 24: item 19).
    - **On contact: Watch** (default; since Build 32 it follows the enemy unit
      instead: 6.27) **or Keep flying.** Watching, the UAV
      stays while it sees an enemy unit in its area at End turn, and flies on
      by itself once none is left. Two UAVs never hold their missions for the
      same enemy unit. After Continue route it does not stop again for the
      enemy units it saw, on that flight.
    - **The player's orders go first.** Go to spot sends the UAV to a hex and
      holds the mission there; Stay here holds it where it is; Continue route
      ends either.
    - **AA is the player's decision.** Nothing is avoided automatically: a UAV
      that will be in range of a spotted AA team is marked in danger, on the
      map and in its sheet, and the player chooses between the risk and
      losing sight of the enemy unit.
    - **Choosing hexes is a mode of its own:** a slim bar (`Tap point 2`, Undo,
      Clear, Done) takes the place of END TURN and the sheet, and the map is
      dimmed outside the wing's range. The button that starts the mode is
      gone, so a second tap cannot switch it off. Go to spot and Move use
      the same bar.
    - **After Build 12** (built): the reminder that a UAV waits shows only
      during a wave, not in planning; a wing's sheet closes when its mission
      is launched (Launch mission, or End turn and Start wave on Auto).
    - **After Build 16** (built): Change area is now called **Go to spot**, and
      the wing's sheet closes once the new spot is chosen. The order stays
      visible on the map (`Next turn`).
    - **After Build 18** (built): a lost UAV is always ordered again, at End
      turn or Start wave. The Auto-order UAV switch and the Order new UAV
      button are gone; a save with the switch off is changed to the new rule.
      As before, the new UAV waits for the player's order (until Build 24:
      item 19). The wing's sheet follows the owner's mock-up: what
      the UAV does now with a small tag (`Paused`), the battery as one
      bar per turn with when a recall would have it ready, orders in two
      columns, then the settings. New names: Continue route is **Resume
      mission**; On contact is **Hold & spot** (was Watch) or **Fly through**
      (was Keep flying); Launch is **When ready: Auto-launch** (was Auto) or
      **Wait for order** (was By hand).
    - **After Build 19** (built): a recall changes When ready to Wait for order.
      It changes as soon as the recall is ordered, so the
      player sees it and may switch it back; cancelling the recall brings the
      earlier setting back.
    - Later (section 7, item 6): following a target, two UAVs taking turns, a
      stay time per point.

16. **Briefing of a new game** (built after Build 20, from the owner's mock-up).
    A new game opens with a briefing instead of the plain wave 1 brief:
    `Defend your land!`, the player's forces and the main enemies with their
    drawn pieces and one short text each, the strategy and the first wave's
    intel in one line (texts: item 18). Its one
    main button, **Deploy forces**, opens planning; it does not start the wave,
    since nothing is on the map yet. Numbers in the texts come from the rules.
    After the player has closed the full briefing once, later games open on a
    short one (title, wave 1's intel, the button) with **Full briefing**; the
    menu shows the full one at any time. Both lead to the map size picker.
17. **Menu cards and glossary** (owner, after Build 21; built in Build 22).
    - **Menu, New game, How to play and the reopened briefing are modal
      cards:** the map is dimmed and nothing under a card reacts, by touch,
      mouse or keyboard, until it is closed. They use the height of the screen;
      the menu and New game fit a small phone without scrolling.
    - **New game comes first:** the brass button at the top of the menu.
    - **Glossary:** How to play has four tabs: Rules, Your units, Enemies and
      Terrain. Every game unit, enemy unit and terrain has its picture, what it
      does and its numbers, all taken from the rules.
    - **New enemy units are introduced** on the Area cleared card with their
      picture and one line on what they do.
    - **The landscape look stays;** the Classic look and its menu switch are
      gone.
18. **Short texts** (the owner's copy, after Build 22; built in Build 23). The
    briefing, How to play and the glossary are written to be skimmed on a phone:
    - One or two short sentences per entry; numbers go on small plates
      (`Hit 75% (40% jammed)`, `Flies 6t`), not into sentences.
    - In these texts `enemies` stands for enemy units, and `FPVs` and `wings`
      for FPV spots and recon wings.
    - The Rules tab has three parts: the rules, Map key and Controls. A rule is
      its term and one line.
    - The wave card introduces a new enemy unit with its glossary text, so each
      enemy unit is described in one place.
    - The owner's corrections: outposts are hidden until they fire **or get
      revealed**; enemies avoid hexes where they took heavy losses **and look
      for easy targets or breaches in the defense**.
    - Every number still comes from the rules.
19. **Turn flow** (owner, after Build 23; built in Build 24).
    - **A lost UAV keeps the launch setting:** on Auto-launch the replacement
      launches to the first mission point by itself, on Wait for order it waits.
      Only a recall still changes the setting. With no mission a UAV has nowhere
      to go and waits, whatever the setting.
    - **End turn asks** while an FPV spot can still strike a spotted enemy unit,
      and names the spots. Hidden outposts do not count, since they hold their
      fire because the player wants it; neither do mines.
    - **Start wave asks** while the supply pays for a game unit or a truck.
    - Both are Yes and No (No is the default since Build 27, 6.21). Enter held
      down neither ends turns nor answers.
    - **Pressing a button is seen** (it goes down), and so is a new turn: a flash
      on the main button and the wave pill, and `Turn 4` over the map for about a
      second, also when no enemy unit is in sight.
    - AA teams and EW trucks: the texts say `Withdraws when no fighters are left`.

### 6.20 Ukrainian (Build 26)

- The player is addressed as "ти".
- Some names are not translated directly; the owner gave these labels: Recon
  wing = Розвідкрило, Infantry = Підри, Raider = Мотопідр, AA team =
  Перехоплювачі, EW truck = РЕБ прикриття, Scout drone = Підркрило. Outpost =
  СП and Hold fire = Тільки розвідка were decided earlier. The rest of the
  wording is a proposal until the owner has reviewed it.
- The game starts in Ukrainian if the browser prefers it; the Menu switches
  between the languages. Everything else is in docs/LOCALIZATION.md.

### 6.21 Watched enemy units, questions, mission circle (Build 27)

- **Watched enemy units stay in sight.** Owner: a found enemy unit in the range
  of a UAV or an outpost is being watched, so it should mostly stay visible,
  with some chance to lose it. Rule: the chance to miss an enemy unit that was in
  sight is a quarter of the usual, after jamming (`watchedLossMultiplier`). A
  UAV keeps it in 97.5% of turns over a field and 85% over forest (before: 90%
  and 40%). Any sensor counts, not only the one that found it. A quick
  comparison (120 games per bot, same seeds) shows no change in difficulty: the
  balanced bot wins 33% before and after.
- **The questions before going on (6.19) default to No:** Yes on the left, No on
  the right and highlighted; Enter answers No, `Y` answers Yes.
- **While mission points are chosen, the circle follows the last point** (before,
  it stayed on the first).

### 6.22 Auto-strike, UAVs start a wave by hand (Build 28)

- **Auto-strike:** a button above the dock (key `A`; since Build 32 a round red one
  on the right, above END TURN, with a crosshair, `AUTO` and the number), during a
  wave while nothing is selected and an FPV spot can strike an enemy unit; the
  number is the enemy units in reach. One tap plays a simple turn:
  - The strikes play one after another. The target struck last is struck
    again by the next spot that reaches it, until it is destroyed.
  - *Order of targets:* an EW truck (without it the other hit chances rise), enemy
    units that could reach the warehouse, a game unit or a truck on their next
    move, AA teams, the rest; at equal rank the best hit chance.
  - *Which spot:* the one with the fewest other targets, then the best hit
    chance, the most drones, the nearest. The last drone is used too: trucks
    restock it.
  - When no target or no spot is left, the turn ends without the question of
    6.19. **It stays open** if a spotted enemy unit could hit the warehouse on
    its next move, with a notice, so that the player can still react.
  - A tap anywhere (Enter, Space, Escape) stops it before the next strike; the
    turn stays open. A notice popup or the end of the wave stops it too.
  - Mines, surprise attacks of hidden outposts and UAV orders are not part of it.
- **UAVs start a wave by hand** (the owner, "for now"): at the end of a wave every
  wing goes back to Wait for order, and a new wing starts on it. The mission is
  kept. The player may launch it or switch to Auto-launch at any time, also while
  planning. This replaces Auto-launch as the default of 6.15; inside a wave the
  rules of 6.15 and 6.19 (after a recall, after a loss) stay.

### 6.23 Finding enemy units and cover per terrain (Build 29)

The owner's numbers of Dec 22, noted first in section 7 and built on the owner's
go-ahead of Dec 23 (*"Let's continue there with FPV scouting and terrain and cover
rules"*). Work moved to a branch of its own; Build 28 stays as it was.

**Finding.** Per enemy unit and turn, infantry (all quiet kinds) and, after the
slash, loud ones (raiders and armor):

| On | UAV | Outpost, 1 hex | Outpost, 2 hexes | FPV search, marker | FPV search, no marker |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open field, ford | 90 / 95% | 90 / 100% | 60 / 90% | 65 / 75% | 50 / 60% |
| Village, ruins | 60 / 80% | 75 / 100% | 45 / 80% | 50 / 60% | 35 / 45% |
| Forest | 55 / 70% | 60 / 100% | 25 / 50% | 40 / 50% | 20 / 30% |

- **Forest blocks sight:** an outpost sees a hex 2 away only if at least one of
  the hexes between them is not forest. The map's shading and the ring of a
  selected outpost show what it really sees.
- **Still sure at 1 hex:** the warehouse (it is where an enemy unit ends the
  game), and a **firing** outpost for ground units: they are in a fight, and an
  enemy unit that shoots at an outpost cannot stay unseen. An outpost on Hold
  fire rolls. Bumping into an outpost discovers the enemy unit as before.
- AA teams, EW trucks and mines count as quiet. A flying scout drone has the
  open-field chances everywhere, and forest does not hide it.
- EW trucks lower every one of these chances (0.6 times); a watched enemy unit is
  a quarter as likely to be missed (6.21).
- *Forest with a marker is 40%,* the owner's first number. The note had lowered it
  to 35% only because a UAV had 40% there; a UAV has 55% now.

**Cover.** The terrain where the **target** stands lowers every hit roll against
it, for both sides:

| Hit roll | Open field, ford | Forest | Village, ruins |
| --- | ---: | ---: | ---: |
| FPV strike | 75% | 65% | 55% |
| FPV strike, jammed by an EW truck | 40% | 35% | 30% |
| Outpost on infantry, raiders and others | 55% | 45% | 35% |
| Outpost on armor | 30% | 25% | 20% |
| Outpost's surprise attack | 75% | 65% | 55% |
| Outpost's surprise attack on armor | 50% | 40% | 30% |
| Enemy unit on an outpost | 65% | 55% | 45% |

- **The rule behind it:** forest takes 10 points, villages and ruins 20; half of
  that where the chance in the open is 40% or less, so that no roll becomes
  hopeless.
- **Each terrain has its role:** forest mainly hides and protects a little;
  villages and ruins mainly protect and hide a little.
- **Order:** base chance (or jammed), then cover, then the FPV spot's streak
  bonus (+15 points, never above 95%). The target panel names the reason:
  `Cover: village, hit chance −20%`.
- **No cover:** a flying scout drone, a mine, and everything that is decided
  without a dice roll (FPV spots, recon wings and trucks that an enemy unit
  enters, hits on the warehouse).
- **Balance:** the balanced bot wins 27 to 31% of 120 quick games, against 33%
  before: within the noise of such a small run. A full balance pass is still to
  come.

### 6.24 FPV scouting: search and strike (Build 29)

- An FPV spot sends a drone to any hex within its 4 hexes (river included). It
  searches that hex and the hexes next to it. **Two separate rolls:** one to find
  each hidden enemy unit there (6.23), then, on the found unit nearest to the
  chosen hex, the usual hit roll with jamming, cover and streak bonus.
- It costs one drone and the spot's launch for the turn, also when nothing is
  found. Every unit found is in sight, also when the strike misses, so other
  FPV spots can strike it.
- *Marker:* the higher chance counts for a unit whose last-seen marker lies in the
  searched area. Enemy units already in sight are not searched for or struck.
- **On the screen:** `Search a hex` in the panel of an FPV spot, or `Search · FPV 2`
  on the label of a hex that nobody sees (or that has a last-seen marker). A tap
  chooses the hex and shows the chance to find on each hex; the bar says `Find
  35–50%`, `then hit 55–75%`; the crimson SEARCH launches. The chances are for
  infantry, or for the unit of a last-seen marker. Another tap changes the hex.
- **The searched area is out of the fog** from the moment the drone is there until
  the turn ends, like the area of a UAV (light blue, thin dashed outline), also
  when nothing is found. It may be searched again by another FPV spot.
- **What was found comes first:** the drone arrives, the fog lifts, the found units
  show with `FOUND` for a second, then the drone strikes. The feed and the target
  panel wait until that has played. The feed waits for every other action, too.
- Dice are rolled, so it cannot be undone. Auto-strike never searches, and the
  question before End turn does not count it.
- A UAV's search is free, repeats every turn and covers 19 hexes instead of 7, so
  this stays the last resort. A bot that spends spare drones on last-seen markers
  wins no more often than one that does not.

### 6.25 Placing a unit shows its area and terrain (Build 30)

- Right after a unit is placed or moved in planning the map shows what it covers
  from there: an FPV spot's range, where a wing can send its UAV, or the hexes an
  outpost sees. It goes when something else is chosen or building ends.
- Under the order the rail names the terrain and what it does **for that unit**
  (Build 31, the owner's playtest: `enemy hits −20%` was not intuitive): one line
  per effect with an icon, green for good and orange for bad. An outpost in a
  forest: `Harder to hit (−10%)`, `Forest blocks its view (3 hexes)`, `Trucks slower
  (×2)`, `Infantry often comes this way`. FPV spots and recon wings get `Cover
  helps outposts only`: enemy units that reach them destroy them without a roll.
  The sheet of a unit in planning has the same lines.
- The popup of a tapped hex and its details list the effects for everyone there in
  the same way (wording of Build 32, owner): `Wing detection chance (55%)`, `Harder to
  hit (−10%)` or `No cover`, `Blocks the view from the ground`, `Slows vehicles (×2)`,
  `Slows everyone (×1.5)`, `Preferred for infiltration`. The glossary's terrain
  page uses the same icons.
- **UAV routes and planned areas** are thin dashed light blue lines, so that they
  differ from the white routes of placement orders and the blue ones of trucks.

### 6.26 At most one armor per hex (Build 31, owner)

- Two ground enemy units may share a hex, but only one of them may be armor: two
  armor units in one hex destroyed a full outpost in one turn in about 88% of
  cases (two attacks at 65%, 2 damage each).
- It holds for steps, for making way (a swap must leave both hexes within the
  limits) and for the entry hexes. Armor that finds armor on its next hex waits
  there, as before a full hex. Two in one hex of an older save move apart as they
  go on.
- The simulator comparison comes with the balance pass, once the owner asks for it.

### 6.27 A wing follows an enemy unit (Build 32, owner)

- **By itself, on a mission** (On contact: **Follow**, the default; before: Hold &
  spot): when a UAV on its mission sees an enemy unit, it follows it instead of
  flying on. At every End turn it flies to where its target stands; then the enemy
  units move and detection is rolled, so the target is in its area again and counts as
  watched (6.21). **Fly through** switches this off and ends it.
  - *Which one:* fighting units before support units, then the one from above which
    the UAV keeps the most enemy units in sight, then the closest to the
    warehouse. It stays with that one.
  - *Never an AA team by itself:* the UAV would fly into its range every turn. The
    player may order it.
  - Two UAVs never follow the same enemy unit.
- **By order:** the panel of any enemy unit in sight has a row `Follow with` and a
  chip for every wing that can: its UAV is ready or flying (not on its last turn),
  and the unit is in reach (6 hexes, plus 2 from the edge of the range as long as the
  UAV still sees it). It is a UAV order like the others: carried out at End turn, a
  ready UAV launches to it. A second tap on the chip cancels or ends it. Another wing's
  chip takes the unit over.
- **Target destroyed or gone:** the UAV goes on with its mission after the last point
  it was at; without a mission it stays where it is.
- **Target lost** (not found by the detection roll): the UAV searches the last seen spot
  for one more turn. Found again, it follows on; if not, it returns to its mission. The
  player is told each time: a line in the event feed, `TARGET LOST` over the hex, and a
  tag on the area while it searches.
- The player can end it at any time: Resume mission (or Stop following without a
  mission), Go to spot, Recall. After Resume mission the UAV does not follow the
  units it sees now by itself again on that flight.
- On its last turn of flight the UAV returns to recharge as always; another wing may
  take over.
- **On the map:** the area is brass and tagged `FOLLOWS RAIDER`, a thin brass line runs
  from the UAV to its target, and the target carries an eye with the wing's number.
- Not compared in the simulator yet (balance pass, once the owner asks for it).

### 6.28 The game as an app, and offline play (Build 33, owner)

- The game can be **installed**: it gets an icon on the home screen and opens without
  the browser's address bar, on phones and on a desktop.
- **Offline:** after the first visit the whole game is kept on the device, in both
  languages, and starts and plays without a network, installed or not. The saved game
  was always on the device.
- **New versions:** with a network the newest version opens. Without one, or if the
  network takes longer than 3 seconds, the version on the device opens.
- **One question on Android:** if the game is not installed and the browser can install
  it, a card asks `Install the game`: `Not now` or `Install`, which opens the browser's
  own dialog. It comes **once per device and browser**, whatever the answer.
  - It waits for a quiet moment: no panel, card or question open, nothing selected and
    nothing moving on the map. A tap beside it does not answer it.
  - It does not come where the browser keeps no data, since it could not be remembered.
- **Menu, Install the game:** on every device where the browser can install it, as long as
  it is not installed. Safari and Firefox do not tell a page that it can be installed:
  there it is done from the browser's own menu (Share, Add to Home Screen).

### 6.29 Difficulty levels and Survival (Build 34, owner)

New game asks for the difficulty first, then the map size. A level changes supply, the
warehouse and the waves; the numbers of game units and enemy units stay the same.
Everything is in `src/data/modes.ts` and `src/data/waves.ts`.

| | Easy | Normal | Hard | Survival |
| --- | --- | --- | --- | --- |
| Supply at the start, and its cap | 40 | 30 | 25 | 30 |
| Income per turn | +7 | +5 | +4 | +5 |
| Hits the warehouse takes | 4 | 3 | 2 | 3 |
| Waves | 10 | 10 | 15 | endless |
| After a cleared wave | +5, lull restock | +5, lull restock | +5, lull restock | full restock |
| Armor brings an AA team or EW truck | no | no | from wave 5 | always |

- **Normal is the game as it was**; older saves go on as Normal.
- **Armor with an escort** (Hard from wave 5, Survival): every armor unit appears together
  with an AA team or an EW truck, in the same turn, on its hex or the closest one with
  room, and the escort follows it from the start. There is at least one support unit per
  armor unit in every wave. The escort comes on top of the 2 enemy units per turn.
- **A support unit chooses armor first:** with several free leaders within 12 hexes, it
  follows the nearest armor unit, and infantry only without one (Hard and Survival). On
  Easy and Normal it still takes the nearest of both.
- **Hard has its own 15 waves.** Armor comes from wave 5 (Normal: 6). Waves 10 and 15 come
  from three sectors.
- **Survival:** wave 1 is the usual first wave, then every wave adds a step, five steps in
  a circle: infantry + raider; 2 infantry; armor + AA team; infantry + raider + scout
  drone; infantry + armor + EW truck. Every 5 waves one more enemy unit appears per turn
  (2, up to 4), and waves of 25 and more come from three sectors.
- **Full restock:** supply to the cap, every FPV spot to 4 drones, lost UAVs replaced, free
  of charge; it replaces the +5 and the lull restock. Lost trucks are not replaced, and
  the warehouse keeps its damage.
- **After a win on Hard** the result card asks `Continue in Survival?`. The game goes on
  with the same map, game units and trucks: the warehouse is repaired once, everything is
  restocked, and the waves grow from wave 15 by the steps above. Supply, income and the
  warehouse stay those of Hard. A reload keeps the question open.

**Rough numbers** (`src/sim/budget.ts`; no games were played for this). A wave gives half
the supply pool and the income of the turns until its last enemy unit arrives (14 turns
after it appears). Its cost is 2 supply per strike, with strikes at 65%, or 40% for
4 HP per EW truck. Above 100% the player lives on the drones already in stock (up to 4
per FPV spot, not counted here) and on what outposts destroy.

| Hard wave | Infantry / raider / armor / AA / EW / scout | Units | Hits needed | Supply | Cost | Share |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 5 | 5 | 5 | 72 | 15 | 21% |
| 2, 3 | 5 / 2 | 7 | 7 | 80 | 22 | 27% |
| 4 | 6 / 2 | 8 | 8 | 80 | 25 | 31% |
| 5 | 6 / 2 / 1 / 1 | 10 | 11 | 84 | 34 | 40% |
| 6 | 6 / 3 / 1 / 1 | 11 | 12 | 88 | 37 | 42% |
| 7 | 7 / 2 / 2 / 1 / 1 | 13 | 15 | 92 | 54 | 58% |
| 8 | 7 / 3 / 2 / 1 / 1 / 1 | 15 | 16 | 96 | 57 | 59% |
| 9 | 8 / 3 / 3 / 2 / 1 / 1 | 18 | 20 | 100 | 69 | 69% |
| 10 | 10 / 4 / 3 / 2 / 2 / 1 | 22 | 23 | 108 | 86 | 79% |
| 11 | 9 / 4 / 4 / 2 / 2 / 1 | 22 | 25 | 108 | 92 | 85% |
| 12 | 10 / 4 / 4 / 2 / 2 / 2 | 24 | 26 | 112 | 95 | 85% |
| 13 | 10 / 4 / 5 / 3 / 2 / 2 | 26 | 29 | 116 | 105 | 90% |
| 14 | 11 / 4 / 5 / 3 / 3 / 2 | 28 | 30 | 120 | 115 | 96% |
| 15 | 12 / 4 / 6 / 4 / 3 / 2 | 31 | 34 | 128 | 128 | 99% |

Wave 10 costs 72% on Normal and 52% on Easy. Survival passes 100% at wave 16 (41 enemy
units), and after a win on Hard at the fifth extra wave (43 enemy units): from there on it
is a question of how long the player holds. A unit test keeps every planned wave at 100%
or less. The balance runs with the simulator are still open (SPEC 15.7).

### 6.30 The march, and attack plans (Build 35, owner)

The owner's report: on large maps enemy units need very long to reach the base, and they
always come in the same order, raiders first.

**The march.** On maps deeper than the Standard one (a spawn hex more than 13 hexes from the
warehouse), an enemy unit on the ground moves **6 hexes per turn**, whatever its kind, as
long as

- the player has never spotted it,
- it is more than **10 hexes** from the warehouse,
- it is more than **3 hexes** from every game unit and every truck on the road, and
- it is outside the area of every flying UAV.

A step that ends one of these ends its turn, so nobody runs past the line or through a
UAV's area unseen. From then on it moves at its own speed. Spotting early therefore slows
units down, for good.

- Small and Standard maps are not affected: their edge is at most 13 hexes away.
- All march at one pace, so the size of the map no longer gives raiders a longer lead.
- **Tuned after the owner's first game** ("still too long: 17 turns on Large, 19 on Huge").
  The first version (3 hexes per turn, until 13 hexes from the warehouse or 5 from a game
  unit) saved turns only at the far edge: on Large, units crossed the 13-hex line in turn 2
  and then needed 12 more. Now the walk after the march is no longer than on Standard.
- Considered and dropped: starting closer to the base (units could appear next to or
  behind forward game units) and a higher speed everywhere (fewer turns to strike).

**Attack plans.** A wave with raiders and slower fighting units secretly draws one of three
plans, on every map size:

| Plan | Raiders |
| --- | --- |
| Raid | appear first and come well ahead |
| Assault | start later by the lead they gain on the way (up to 3 turns; 1 on maps with a march), so all come together |
| Breakthrough | start in the second half of the wave, later by their lead and 2 turns, and come behind most of the others |

- Units held back let the others pass, so the number per turn stays the same. When no
  fighting enemy unit is left on the map, the next one comes at once: nobody waits for it.
- Armor and its escort (6.29) stay together in every plan.
- **Intel names the likely plan**, `Likely plan: Raid · raiders come first`, and is wrong 25%
  of the time, like the false side. Waves without raiders have no plan.

**Hunters keep their target** (a fix, found by the simulator in CI). A raider chose its
target again before every step. The cheapest way to an FPV spot could lead over a hex from
which another spot looked better, and back: in one of 1,200 simulated games a raider walked
to and fro between two hexes and the wave never ended. The flaw is older than this build;
the new order of the waves brought it up. Raiders and armor now keep the target they chose
until it is gone or out of reach, like infantry and escorts (6.10).

Measured in wave 10 with three quiet outposts 6 to 7 hexes and two FPV spots 4 hexes ahead of
the warehouse, nobody striking (16 maps per size, median turn in which the first enemy unit
reaches the warehouse):

| Map | First version | Now |
| --- | ---: | ---: |
| Standard | 15 | 15 |
| Large | 16 | 13 |
| Very large | 18 | 14 |
| Huge | 20 | 15 |

Before the plans, raiders came early in 50% of these waves on Standard and in all of them on
Huge. Now each of early, mixed and late happens in a fifth to a half of them. Shorter waves also bring less
income, so supply on big maps is tighter than before. No balance runs were made.

**Truck order at the top (owner).** `Order truck N` was the last thing in the Trucks sheet,
below the queue. It is now the first: a wide brass button with the cost and when the truck
comes. With a full fleet a line says so instead.

### 6.31 Buying and moving during a wave (Build 36, owner)

The owner's request: "allow user to buy new and move existing units during the wave, not
just on planning stage, same as user already can buy trucks". It replaces the rule of 6.6
that orders are given in planning only.

- **Same timing as from planning.** An order given during a wave begins at the next
  upkeep, when a bought truck joins too (step 8, before detection and logistics). From
  there it runs like an order at wave start: a new game unit drives out in the same
  turn's logistics step; one that moves packs up for a turn, then drives. For a trip of
  one turn, ordered in turn 5: a new unit is ready in turn 7, a moved one in turn 8.
- **Until then nothing has happened yet.** The unit still acts this turn and in the enemy
  turn (an outpost fires, a UAV flies), and the order can be changed, cancelled or undone
  for free; a new unit gives its full price back.
- **On its way** (packing or travelling) an order cannot be cancelled, but the destination
  can be changed. A unit that digs in takes no orders until it is ready.
- **A recon wing** that packs up brings its flying UAV back, as after a recall.
- **A truck** on its way to a unit that leaves turns back and its crates are refunded.
- **Destinations:** as in planning, and never a hex with a spotted ground enemy unit. A
  hidden one is not given away: the hex can be chosen.
- **Orders that have not begun when a wave ends** stay as orders for the next wave.
- **Return to base stays a planning order.** The full refund on arrival would make it a
  way to save the price of any unit about to be lost. The owner did not ask for it.
- **Screen:** a small `Units` button above Trucks (key U) opens the Orders rail during a
  wave; `Move`, `Change destination` and `Cancel order` are in the unit's sheet. Instead
  of steps, orders show the turn the unit is ready (`Outpost 2 ordered · ready T8`). End
  turn closes the rail, so a tap in the next turn never buys by accident.
- **Balance:** not checked with the simulator's bots, which still order units in planning
  only. Supply left during a wave is worth more now.

### 6.32 Unit experience (Builds 37 to 39, owner)

The owner's idea of section 7, item 1, with their correction of the first proposal: today's
chances are those of a **Veteran**; "only Elite would slightly improve probabilities, while
Newbie and Trained would actually be penalized". A Newbie "is quite heavily penalized and
prone to loss, but should transition to Trained fast"; "in the beginning experience builds
fast and has strong effect, later on it builds slow, and changes are gradually declining".

- **Four ranks** by experience. The rank multiplies chances, and applies by itself:

| Rank | Rolls the unit makes | Rolls against it | UAV lost on landing |
| --- | ---: | ---: | ---: |
| Newbie (units bought after wave 1 begins) | ×0.7 | ×1.3 | 15% |
| Trained | ×0.94 | ×1.05 | 3% |
| Veteran (the numbers of the rules) | ×1 | ×1 | none |
| Elite | ×1.04 | ×0.95 | none |

- **Its own rolls:** strikes, searches and mine clearing of an FPV spot; what a wing's UAV
  spots; what an outpost spots and hits, surprise attacks included. **Against it:** enemy
  units attacking an outpost, AA fire at a wing's UAV.
- **A factor, not points:** it keeps low chances playable. Examples for Newbie, Trained,
  Veteran and Elite: 75% becomes 53 / 71 / 75 / 78, a jammed 40% becomes 28 / 38 / 40 / 42;
  an enemy unit's 65% against an outpost becomes 85 / 68 / 65 / 62.
- **Order:** jamming and cover, then the rank, then the bonus after misses (+15). The
  result is a whole percent, so the shown chance is the rolled one. A rank never lifts a
  chance above 95%.
- **Experience:**

| Unit | Gains | Trained | Veteran | Elite |
| --- | --- | ---: | ---: | ---: |
| FPV spot | 1 per turn with a launch, hit or miss, search or strike; 0.5 per quiet turn in position | 8 | 30 | 75 |
| Recon wing | 1 per turn its UAV is in the air | 8 | 30 | 75 |
| Outpost | 1 per turn in position, 10 more per turn of fighting | 8 | 70 | 180 |

- **First units are Trained (Build 39, owner):** units placed before wave 1 begins start as
  Trained, because all of them being Newbies made the first waves much harder. Units bought
  later, in a wave or in a later planning phase, start as Newbies.
- **FPV spots learn by time too (Build 38, owner):** "last line of defense FPV unit may not
  launch anything for long time"; at most one point per turn, so a launch and the time are
  not added. The rank counts are the wing's. A quiet turn is worth half a point: with a
  full one launches would not matter and a Veteran would take 1.5 waves. Build 37 counted
  launches only (3 / 10 / 25). The panel shows whole points, rounded down.
- **Pace:** Trained within the first wave, Veteran after 2 to 3 waves, Elite after 6 to 7.
  Measured in 662 bot games: per wave an FPV spot launches 3.5 to 4 drones, a UAV flies 12
  to 13 turns, an outpost stands 18 to 20 turns and fires 0.8 times. An FPV spot so gains
  about 11 points per wave, one that never launches 9 to 10. The first flight of a
  new wing (6 turns) always lands as a Newbie.
- **Landing accident:** one roll when a UAV lands or is recalled (also when its wing packs
  up). A lost UAV is ordered again like one lost to AA fire. UAVs that come home because
  the wave was cleared are safe.
- **Kept** when the unit moves, between waves and when the wing loses its UAV; gone with
  the unit. Trucks and the warehouse have no rank (the warehouse spots like a Veteran).
- **Shown:** one to three brass chevrons on the base (a Newbie has none); in the unit's
  panel the rank, the way to the next one and its chance in the open next to a Veteran's;
  in the target panel what the rank takes or adds (`Newbie: hit chance −22%`). A new rank
  floats over the unit and is a line in the feed, without a popup. Terrain popups and the
  glossary keep the Veteran's numbers and say so.
- **Saved games:** units of a game from before Build 37 become Veterans, so nothing
  changes for them. FPV spots of a Build 37 game keep their rank and their way to the next.
- **Harder start.** The simulator run of the CI (200 games per bot, same seeds; bots that
  do not plan for ranks): the balanced bot wins 20.5% instead of 32.5% and loses 57 games
  in wave 1 instead of 33. With Build 38: 16.5% and 60 games, the same within the noise of
  200 games. With the Trained start of Build 39 it loses 31 games in wave 1, as before the
  ranks, and wins 21%. The rest is left to the balance pass.

### 6.33 Planning after a wave (Builds 40 and 41, owner)

- **The wave bonus is the player's.** "Level planning has 0 resources … at least level bonus
  should be available": the +5 came before the lull restock, which then spent the whole
  pool on drones. The restock now comes first and the bonus after it, so planning starts
  with at least the bonus. With an empty pool nothing is restocked; trucks do it in the wave. The
  Area cleared card shows what the restock took (`+4 drones restocked (−8 supply)`).
- **The bonus is 8 (Build 41, owner), it was 5.** With an empty pool 5 bought nothing: an
  outpost and a truck cost 6, an FPV spot 8. Now it always pays for one of them. The same
  on Easy, Normal and Hard; Survival keeps its full restock. Earlier sections name the old 5.
- **The warehouse is in view when planning begins.** When the Area cleared card or the
  briefing closes, the map moves so that the warehouse and the 2 hexes around it are
  visible; it stays as it is if they are already.
- **The Trucks button shows a lack of trucks:** red with `No trucks`; orange with `On order`
  while the first new one is on its way; orange with `2 waiting` when units need supply and
  no truck is free for them. Only a lack that one more truck would solve counts: not units
  without a route, a convoy on hold or an empty pool. The truck panel says the same in a
  sentence above `Order truck`.

### 6.34 A phone held sideways (Builds 42 and 43, owner)

"Review and improve the app UI in landscape view." What the review found: below 900 px of width
the sheet covered nearly the whole map (the strike panel hid its own target), the briefing
showed one and a half of its seven units, and the Area cleared card lost its buttons.

- **The map on the left, one column of panels on the right** at the full height, as on a
  desktop but narrower. Nothing opens over the map except the minimap. The event feed stands in
  the free top of the column and gives way to an open panel: over the low map it hid targets.
  The marker of the east side stands at the right edge of the screen, not beside the column.
- **Cards use the width:** two columns, so the buttons that move the game on are always in view.
- Portrait and desktop keep their arrangement. One change for all: the wing's four orders
  (Go to spot, Edit mission, Recall, Move) share one grid, so its panel is a row shorter.
- The arrangement is chosen by the size of the screen, not by a setting; turning the phone
  switches at once and keeps the place on the map. Details: UI.md section 2.

## 7. Future ideas (backlog, not scheduled)

In priority order:

1. **Unit experience**: built, see 6.32.
2. **Upgrade picks**: pick 1 of 3 global upgrades after waves 3, 6 and 9
   (list in section 3).
3. **Decoy unit** (section 3). Skipped for now by the owner.
4. **Large maps: travel distance and extra bases** (map sizes can be chosen
   since 6.14; on the standard map deployment travel takes 2 to 3 turns).
   With the warehouse at the map edge, deploying and resupplying the front
   of a big map would take many turns. Planned answers:
   - **Forward depot**: a supply point the player builds closer to the
     front, from which new units set off and trucks load; it is worth
     defending.
   - **Additional main bases** ("request new brigade"): after a waiting
     period a new main base appears, extending coverage to the flanks. Each
     base deploys and supplies only its own units and has its own supply
     pool and truck fleet.
5. **Enemy knowledge and air units.** The enemy starts out knowing only
   where the warehouse is. To find FPV spots, recon wings and truck routes
   it needs scouts and recon flights; the player counters with their own
   anti-air units (for example FPV spots with an interceptor
   specialization). Sappers become air units that drop mines on truck
   roads, countered by interceptors, and mines can be detected by UAVs.
6. **UAV missions, next steps.** The missions are built (6.15). Later:
   - **Follow:** built in Build 32, see 6.27.
   - **Taking turns:** two wings share a mission; one UAV launches when the
     other goes to recharge.
   - A stay time (number of turns) per point.
7. **Terrain effects for all units.** Built, see 6.23. Still open: **hills** (new
   terrain) add range to FPV spots, UAVs and outposts on them, and make them
   easier to discover.
8. **EW and AA teams are support only.** Built, see 6.14.
9. **FPV scouting: search and strike.** Built, see 6.24.
10. **Faster, livelier animations** (owner, Dec 22).
   - **Built in Build 13:** an FPV drone flies to its target (0.4 seconds) and
     hits with a flash; a destroyed enemy unit stays on the map until then.
     UAVs take off, glide to their next area and come home; travelling game
     units drive like trucks; losses and hits flash. A long way is covered
     faster, so one side never moves for more than 0.6 seconds. Notices and
     the end of the game wait until the turn has played (a tap or Enter shows
     them at once).
   - **Built in Build 14:** the turn plays in order: UAVs and enemy units move;
     if a hidden outpost was found, `FOUND` and a pause of half a second; the
     fight, with the enemy hitting back after the outpost's shot; sightings;
     then trucks and travelling game units. Lost game units and trucks stay
     until their moment, and newly spotted enemy units appear when they are
     spotted. A tap skips the rest (and still selects a unit under it), a new
     action never waits, and the menu has Animations: Normal, Fast, Off.
   - The sequence is kept when the renderer changes (docs/RENDERING.md); smoke,
     flashes and shadows get richer with the new one. The notice before a
     discovered outpost's fight (6.9) became the pause in the sequence.
11. **Camouflaged infantry** (owner, Dec 22). A new enemy kind: the same as
    infantry but harder to discover. Later, once thermal cameras are an
    upgrade, infantry in anti-thermal covers that they do not see better.
12. **At most one armor per hex** (owner, Dec 22). Built in Build 31, see 6.26.

### 7.1 Camouflaged infantry: chances to find it

The owner's decision of Dec 22; **not built** (item 11). 0.7 times the chances of
6.23 (0.6 would make them too hard to find). A UAV over the same area for two
turns still finds one in 86% of cases in the open, 66% in a village and 62% in
forest.

| Camouflaged infantry in | UAV | Outpost, 1 hex | Outpost, 2 hexes | FPV search, marker | FPV search, no marker |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open field, ford | 63% | 63% | 42% | 46% | 35% |
| Village, ruins | 42% | 53% | 32% | 35% | 25% |
| Forest | 39% | 42% | 18% | 28% | 14% |

- **Follow-up:** the upgrade Thermal cameras (UAV in forest 40% to 65%) needs a
  new value now that forest starts at 55%, for example 75%.

### 7.2 Hitting units in cover

Built, see 6.23.

### 7.3 FPV scouting

Built, see 6.24.

### 7.4 Two wings that share a route

Owner's request (after Build 26); **proposal, not built**, reworked after the
owner's question in Build 28: what if one UAV cannot reach some points of the
other, and how does the player see it? A UAV flies 6 turns and recharges 3, so
one wing leaves its route unwatched a third of the time.

- **One rule: a shared route only has points that both wings reach.** Both wings
  show the same route with the same numbers, and nothing is skipped silently.
  (The other way, each wing flying only the points it reaches, would give one
  route two meanings: on every second flight a part of it would stay unwatched
  without a word.)
- **Choosing the partner:** `Share route` in the panel of a wing lists the other
  wings with what they reach: `Wing 2 · all 4 points`, `Wing 3 · 2 of 4 points`,
  `Wing 4 · too far` (not selectable).
- **The map shows it before the player agrees:** the area both wings reach is
  lit, the rest dimmed; points outside it are crossed out in orange. The slim bar
  says `Wing 3 can't reach points 3 and 4` with `Share 2 points` and Cancel.
- **Editing later:** only the lit common area takes points; a change counts for
  both wings.
- **After a move** the common area is checked again: points outside it are
  crossed out and left out by both UAVs, and both panels name them.
- **In the air:** one UAV at a time. The partner takes off when the first one
  lands, or on the next turn if it was shot down. With 6.22 the player launches
  the pair by hand once a wave; the relief goes on by itself until a recall.
- Both wings show `In turns with Wing 2`; Stop sharing splits them and each keeps
  the route. Pairs only.
- How much two wings share depends on the distance between them (share of one
  wing's area): 1 hex 90%, 2 hexes 80%, 4 hexes 60%, 6 hexes about 40%. So pairs work
  best close together; the panel says so when the common area is small.
- Left out for now: `Fly together` (a separate copy, both in the air at once).
  Two wings with own missions already do that.

### 7.5 Unit experience

Built in Build 37 with the owner's corrections, see 6.32.
