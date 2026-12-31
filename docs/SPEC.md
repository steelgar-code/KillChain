# KillChain: game specification

This is the complete description of the game **as it works today** (Build 42),
followed by the planned changes and the future ideas. It describes only the
current rules; how they came to be is recorded in
[`DESIGN.md`](DESIGN.md), the decision log. Where this document and the
code disagree, the code (`src/data`, `src/core`) is the truth and this
document should be fixed.

Related documents:

- [`DESIGN.md`](DESIGN.md): the decision log (why each rule is the way it is).
- [`UI.md`](UI.md): the game screen in detail (layout, panels, tokens, colors).
- [`ARCHITECTURE.md`](ARCHITECTURE.md): code structure, engine API, events.
- [`SIMULATOR.md`](SIMULATOR.md): the headless simulator and its bots.
- [`ROADMAP.md`](ROADMAP.md): milestones and slices.

Numbers come from the rules data in `src/data` and are all tunable. Section
numbers below are stable so other documents can cite them ("SPEC 6.4").

## Contents

1. Overview
2. Map and terrain
3. The player's game units
4. Supply and economy
5. Planning and deployment orders
6. Logistics
7. Spotting and information
8. Player actions
9. Enemy units
10. Waves and intel
11. Turn resolution order
12. Between waves
13. Game screen summary
14. Engineering summary
15. Planned changes
16. Future ideas

## 1. Overview

### 1.1 The game

KillChain is a turn-based strategy board game for the browser, played on a
hex map. The player defends a **warehouse** against waves of enemy units that
choose their own routes. Every kill needs three links: a sensor that spots
the enemy unit, a game unit that can reach it, and supply that keeps that
game unit stocked. Supply travels from the warehouse in a small fleet of
**trucks** that can themselves be caught on the road.

Design pillars:

- **Information is a resource.** Enemy units are invisible unless a sensor
  spots them; a strike needs a spotted target.
- **No fixed path.** Enemy units route by terrain, goals and the memory of
  where they lost units before. A perfect choke point does not last.
- **Fragile support, tough front.** FPV spots, recon wings and trucks are
  destroyed by the first enemy unit that reaches them; only outposts can
  stop an enemy unit.
- **Readable odds.** Every hit chance the player can know is shown. Hidden
  modifiers (unseen jamming) are hinted at after the fact.

### 1.2 Winning and losing

- **Defeat:** the warehouse has taken 3 hits (Easy 4, Hard 2).
- **Victory:** the last wave is cleared: wave 10, on Hard wave 15. Survival has no last
  wave; there the wave reached counts.
- A wave is **cleared** when no **fighting** enemy unit (infantry, raider,
  armor or sapper) is on the map and none is still waiting to arrive. AA
  teams, EW trucks and scout drones only support the others: what is left of
  them withdraws, without counting as destroyed.

### 1.3 The campaign

The campaign has 10 waves, 15 on Hard (section 10). Each wave has a **planning phase**,
in which no turns pass, and then **wave turns** until the wave is cleared or
the game is lost. One map is used for the whole game.

The player chooses the **difficulty** when starting a game (DESIGN.md 6.29). This document
gives the numbers of Normal; the others differ in this:

| | Easy | Normal | Hard | Survival |
| --- | --- | --- | --- | --- |
| Supply at the start, and its cap | 40 | 30 | 25 | 30 |
| Income per turn | +7 | +5 | +4 | +5 |
| Warehouse hits | 4 | 3 | 2 | 3 |
| Waves | 10 | 10 | 15 | endless (10.1) |
| After a cleared wave | lull restock, +8 | lull restock, +8 | lull restock, +8 | full restock (12) |
| Armor comes with an AA team or EW truck | no | no | from wave 5 | always (10.2) |

After a win on Hard the player can **continue in Survival** (section 12).

### 1.4 Flow of a wave

1. **Planning.** The wave intel brief opens (estimated count, enemy kinds,
   likely approach sides). The player gives orders: new game units,
   moves, returns to base (section 5), UAV launches for turn 1, truck
   purchases and toggles. START WAVE ends planning.
2. **Wave start.** Turn 1 begins: deployments set off, planned UAV launches
   happen, the first enemy units spawn, sensors roll, trucks and travelling
   game units move (section 11.1).
3. **Each wave turn.** The player acts (strikes, UAV orders, toggles,
   trucks; section 8), then presses END TURN, which resolves the enemy turn
   and starts the next turn (section 11.2).
4. **Wave cleared.** Between-wave steps run (section 12) and the next
   planning phase begins with the Area cleared card.

## 2. Map and terrain

### 2.1 Grid

- Pointy-top hexes in odd-row offset coordinates; distances use cube
  coordinates (`q = col − (row − (row & 1)) / 2`; distance is the largest of
  the three cube deltas).
- The player chooses the **map size** when starting a game:

  | Size | Columns × rows |
  | --- | --- |
  | Small | 9 × 12 |
  | **Standard** (default) | 11 × 15 |
  | Large | 15 × 20 |
  | Very large | 19 × 26 |
  | Huge | 25 × 34 |
  | Custom | 7 to 31 × 9 to 41 |

  Only the map scales: rows, sector widths and river position in proportion,
  the number of forests, ruins and villages with the area, fords with the
  width (at least 2). Waves, supply, ranges and speeds stay the same, so the
  game is tuned for Standard only. All hex numbers below are for Standard.
- Enemy units enter from the top and the upper sides; the warehouse sits in
  the middle column near the bottom (column 5, row 13).
- The map is generated from the game's seed (section 2.3) and never changes
  during a game.

### 2.2 Terrain types

| Terrain | Foot cost | Vehicle cost | Air cost | UAV spot chance | Cover | Buildable | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Open field | 1 | 1 | 1 | 90% | — | yes | Default terrain. |
| Forest | 1 | 2 | 1 | 55% | −10 points | yes | Hides best; blocks an outpost's view; infantry prefer it. |
| Ruins | 1 | 1.5 | 1 | 60% | −20 points | yes | Protect best; infantry prefer them. |
| River | — | — | 1 | — | — | no | Impassable on the ground. |
| Ford | 1.5 | 1.5 | 1 | 90% | — | yes | The only ground crossings. |
| Village | 1 | 1 | 1 | 60% | −20 points | yes | Protects best; no income. |

- **Move costs** apply to enemy units by movement class (foot: infantry, AA
  team, sapper; vehicle: raider, armor, EW truck; air: scout drone) and to
  the player's trucks and travelling game units, which all use the vehicle
  costs.
- **Spot chances** are the chances to spot an enemy unit (or a hidden mine)
  standing on that terrain (section 7.1). A flying scout drone gets no cover:
  it is always rolled at the open-field chances.
- The UAV spot chance above is for infantry; every chance to find an enemy unit is
  in 7.1.
- **Cover** lowers every hit roll against a unit standing there, for both sides:
  FPV strikes, outpost shots, surprise attacks, and the attacks of enemy units on
  an outpost. Forest takes 10 points, villages and ruins 20; **half of that** where
  the chance is 40% or less. It counts after jamming and before the streak bonus.
  Flying scout drones and mines have no cover.

  | Hit roll | Open field, ford | Forest | Village, ruins |
  | --- | ---: | ---: | ---: |
  | FPV strike | 75% | 65% | 55% |
  | FPV strike, jammed | 40% | 35% | 30% |
  | Outpost (armor) | 55% (30%) | 45% (25%) | 35% (20%) |
  | Surprise attack (armor) | 75% (50%) | 65% (40%) | 55% (30%) |
  | Enemy unit on an outpost | 65% | 55% | 45% |

### 2.3 Map generation

Each attempt fills the map in this order (later steps overwrite earlier ones):

1. Everything is open field.
2. **7 forest blobs:** a seed hex on rows 1 to 12, each of its neighbours
   becomes forest at 55%, and each neighbour of such a neighbour at 22%.
3. **4 ruin hexes** on rows 2 to 11, each with a 60% chance of one extra
   neighbouring ruin.
4. **River:** starts on row 6 or 7 and crosses from left to right, shifting
   one row up or down with a 35% chance per column (kept within rows 5 to 8).
   On a shift both rows of that column are water, so the river has no gaps.
   **3 fords:** 3 different columns among 1 to 9 have fords instead of river.
   They may be side by side: about 42% of maps have 3 separate crossings, 51%
   have 2 and 7% have 1 wide one.
5. **Villages:** 3 south of the river (rows 9 to 13, at least 2 hexes from
   the warehouse, at least 2 rows below the river in that column, not next to
   another village) and 1 north of it (rows 3 to 4, columns 1 to 9, not on
   water); up to 300 tries each.
6. The warehouse hex is always open field.

**Validation:** every spawn sector has at least one spawn hex and a foot
route to the warehouse, and trucks can reach at least 8 buildable hexes from
the warehouse. An invalid attempt is re-rolled from the same random stream
(up to 25 attempts), so the seed still determines the map.

### 2.4 The warehouse

- Fixed on its hex; it is not built and cannot be moved.
- **3 hits.** A ground enemy unit that enters the warehouse hex scores one
  hit and is removed from the map (it is not a kill).
- It is a **ground sensor** like an outpost (section 7.1).
- It is the **loading point** of every truck and the starting point of
  every new game unit.
- Its hex is **safe**: trucks and travelling game units there are never
  destroyed.

### 2.5 Build area

A hex can be the destination of a placement or move order if it is on row 3
or further south, its terrain is buildable (anything but river; fords are
buildable), it is not a spawn hex and not the warehouse, no game unit stands
on it, and no other order already leads there. At most one game unit stands
on a hex.

### 2.6 Spawn sectors

| Sector | Hexes on the 11 × 15 map |
| --- | --- |
| North-west (NW) | Row 0, columns 0 to 3, plus column 0, rows 1 to 2 |
| North (N) | Row 0, columns 4 to 6 |
| North-east (NE) | Row 0, columns 7 to 10, plus column 10, rows 1 to 2 |
| West (W) | Column 0, rows 3 to 5 |
| East (E) | Column 10, rows 3 to 5 |

River hexes are never spawn hexes. A wave attacks from 1 to 3 of these
sectors (section 10.2).

## 3. The player's game units

### 3.1 Summary

| Game unit | Cost | Toughness | Reach | Key numbers |
| --- | --- | --- | --- | --- |
| FPV spot | 8 | Destroyed by the first enemy unit entering its hex | Strikes within 4 hexes | Starts with 2 drones, holds up to 4; 1 launch per turn; hit chance 75%, 40% when jammed; 1 damage; streak bonus +15% after 2 duds in a row (max 95%); can search a hex instead (8.2.1) |
| Recon wing | 10 | Destroyed by the first enemy unit entering its hex | UAV loiter centre within 6 hexes of the wing | One UAV; loiter radius 2; 6 turns of flight; 3 turns of recharge; early recall recharge `max(1, 3 − floor(turns left / 2))`; replacement UAV = 2 crates (4 supply) |
| Outpost | 6 | 2 HP; blocks its hex | Spots enemy units within 2 hexes; fires at adjacent ones | Hit chance 55%, 30% against armor; 1 damage; Hold fire toggle; pins adjacent enemy units while firing |
| Warehouse | — | 3 hits | Spots enemy units within 2 hexes | Fixed; loading point; safe hex |
| Truck | 6 | Destroyed by an enemy unit entering its hex (except at the warehouse) | — | Carries 2 crates; 3 move points per turn; start with 1, at most 4 |

Every game unit travels at **3 move points per turn** (vehicle terrain
costs) when it deploys or moves (section 5). Game units are numbered per kind
on the screen: `FPV 4`, `Wing 1`, `Outpost 2`, `Truck 1`.

### 3.2 FPV spot

- Strikes a **spotted** enemy unit or a revealed mine within 4 hexes, at
  most once per turn, using one drone (section 8.2).
- **Stock:** placed with 2 drones, at most 4. Restocked by trucks (1 crate =
  1 drone) and by the lull restock between waves.
- Asks for supply whenever it is ready and below 4 drones (section 6.3).
- Keeps its **dud streak** across waves and moves (section 8.2).
- **Priority** toggle: its supply requests go first.

### 3.3 Recon wing

- Operates one **UAV** with these states:
  - **ready**: on the ground, can be ordered to launch;
  - **flying**: loitering over a centre hex with some turns of flight left;
    it spots enemy units and hidden mines within 2 hexes of the centre;
  - **recharging**: on the ground for some turns, then ready;
  - **lost**: shot down, or lost in a landing accident (3.8); it stays lost until a truck delivers a replacement
    (2 crates). A lost UAV is either *not ordered* or *ordered* (a supply
    request exists).
- UAV orders (launch, re-task, recall) are carried out at the start of the
  enemy turn (section 8.3).
- A lost UAV is **ordered again automatically** (section 6.11).
- **Priority** toggle for its replacement request.
- A delivered replacement UAV is **ready at once**, with no recharge.
- The wing needs no supply except to replace a lost UAV.

### 3.4 Outpost

- The only game unit that blocks its hex and can stop enemy units.
- **2 HP**; heals to full between waves; takes no supply.
- A ground sensor: a roll at 1 hex (sure while it fires), a lower one at 2 hexes,
  where forest blocks its view (section 7.1).
- **Hold fire** (the default) or **firing** (section 8.4). A firing outpost
  shoots an adjacent enemy unit every turn, pins adjacent enemy units and is
  shot at by them.
- **Hidden** until it fires, is bumped into or is flown over by a scout
  drone; after that it is **revealed** until it moves to a new hex, where it
  arrives hidden again, on Hold fire. A revealed outpost cannot hold fire
  (section 8.4).

### 3.5 Warehouse

See 2.4. It holds the shared supply pool (section 4) and the idle trucks.

### 3.6 Trucks

See section 6. Trucks are bought, not placed: they start at the warehouse,
drive automatically and are drawn on the map with their route.

### 3.7 Deployment states

Every game unit (not trucks) has a deployment state (section 5):

| State | Where it is | Acts? |
| --- | --- | --- |
| Reserve | Waiting at the warehouse for its order to begin (a new unit) | No |
| Packing | Standing on its hex for 1 turn before it travels | No |
| Travelling | On the road like a truck | No |
| Digging in | Standing on its destination for the rest of its arrival turn | No |
| Ready | Standing on its hex | Yes |

A game unit that is not ready is **idle**: it does not spot, strike, launch,
fight or ask for supply (section 5.7).

### 3.8 Experience

Every game unit (not trucks) gains experience by doing its job; its rank follows by
itself. All chances in this document are those of a **Veteran**; the other ranks multiply
them:

| Rank | Rolls the unit makes | Rolls against the unit | UAV lost on landing |
| --- | ---: | ---: | ---: |
| Newbie | ×0.7 | ×1.3 | 15% |
| Trained | ×0.94 | ×1.05 | 3% |
| Veteran | ×1 | ×1 | no roll |
| Elite | ×1.04 | ×0.95 | no roll |

| Unit | Gains | Trained | Veteran | Elite |
| --- | --- | ---: | ---: | ---: |
| FPV spot | 1 per turn with a launch (strike, search or mine), hit or miss; 0.5 per ready turn without one (at upkeep) | 8 | 30 | 75 |
| Recon wing | 1 per turn its UAV is in the air (at upkeep) | 8 | 30 | 75 |
| Outpost | 1 per turn it is ready (at upkeep), 10 more per turn of fighting | 8 | 70 | 180 |

- **Rolls the unit makes:** an FPV spot's rolls to hit and to find, a UAV's and an
  outpost's rolls to spot (not the sure spots), an outpost's shots.
- **Rolls against the unit:** enemy attacks on an outpost, AA fire at the wing's UAV.
- **Order:** jamming and cover change the chance first, then the rank, rounded to a whole
  percent, then the streak bonus of an FPV spot (8.2). When spotting, jamming and the
  watched rule (7.1) come after the rank. A rank never lifts a chance above 95%.
- **Start:** a unit placed in the planning phase of wave 1 starts as Trained (with 8
  experience), every unit bought later as a Newbie (with 0).
- **An FPV spot** gains at most 1 per turn: the launch and the time are not added. It
  learns on quiet turns with no drones left, too. Its panel shows whole points, rounded down.
- **A turn of fighting** is one in which the outpost fires, is next to a ground enemy unit
  while firing, or made its surprise attack. It counts if the outpost survives it.
- **Landing accident:** rolled when a UAV lands with an empty battery and when it is
  recalled, also because its wing packs up. The UAV is lost as after AA fire (6.11). There
  is no roll when a cleared wave brings it home.
- Experience stays with the unit when it moves, between waves and when a wing loses its
  UAV. It is gone when the unit is destroyed or returned to base. The warehouse has no
  rank and spots like a Veteran.
- **On the screen:** one to three chevrons on the unit's base (a Newbie has none), the
  rank with the way to the next one in its panel, and what the rank changes in the target
  panel. See UI.md section 3.

## 4. Supply and economy

- **One shared pool** at the warehouse pays for everything.
- **Start:** 30. **Cap:** 30. The cap applies to every addition (income,
  wave bonus, truck refunds, unit refunds); supply above the cap is lost
  (counted in the statistics as wasted).
- **Income:** +5 at the upkeep of every wave turn from turn 2 on (turn 1 has
  no upkeep). No income in planning.
- **Wave bonus:** +8 when a wave is cleared (not after the last one, which ends the
  game; in Survival a full restock instead). It is added after the lull restock (6.13), so
  planning always starts with at least 8, enough for an FPV spot, an outpost or a truck.
- Villages give nothing.

| Price | Supply | Paid when |
| --- | --- | --- |
| FPV spot | 8 | The placement order is given |
| Recon wing | 10 | The placement order is given |
| Outpost | 6 | The placement order is given |
| Truck | 6 | Bought |
| Crate (1 drone) | 2 | A truck loads it at the warehouse |
| Replacement UAV (2 crates) | 4 | A truck loads it at the warehouse |

| Refund | Amount |
| --- | --- |
| Placement order cancelled before it begins | Full price |
| Game unit returned to base (arrives at the warehouse) | Full price (drone stock is not refunded) |
| Crates a truck brings back (recalled, target lost, surplus after delivery, wave cleared) | 2 per crate |
| Game unit or truck destroyed | Nothing; cargo on a destroyed truck is lost |

These are the numbers of Normal; for the other levels see 1.3.

## 5. Planning and deployment orders

### 5.1 Planning phase

No turns pass in planning: no enemy unit moves, no truck drives and no
income arrives. The player can:

- give **placement**, **move** and **return** orders, and change or cancel
  them for free;
- give **launch** orders to ready UAVs of ready recon wings (carried out
  when the wave starts);
- buy trucks (ready at once), and toggle Hold fire, Priority and Hold
  convoy;
- undo any of the above (section 8.6).

During a wave game units can be bought and moved too (5.8); return orders
are given in planning only.

### 5.2 Placement orders (new game units)

- The player picks a kind and a hex in the build area (2.5). The price is
  paid at once and the new game unit waits **in reserve** at the warehouse;
  the map draws it on its planned hex.
- Its planned hex can be changed for free, and cancelling it refunds the
  full price.
- A new FPV spot carries its starting 2 drones with it.

### 5.3 Move orders

- A deployed game unit can be ordered to another hex in the build area.
- Until the wave starts it still stands on its old hex, so two game units
  cannot swap hexes in one planning phase.
- A moving game unit keeps its drone stock, HP, UAV state and toggles; an
  outpost arrives hidden again, on Hold fire (3.4).

### 5.4 Return to base

- A deployed game unit can be ordered back to the warehouse.
- When it arrives its **full price is refunded** (the cap applies; drone
  stock is not refunded) and the unit is removed. Destroyed on the way, it
  gives nothing.
- Because removing and rebuilding takes longer than moving, it is never the
  better choice for repositioning.

### 5.5 Order rules

- One order per game unit: a new move order replaces the old one; giving the
  same destination or a second return order is refused.
- A destination must be buildable, have no game unit and no spotted ground
  enemy unit standing on it, and not be another order's destination.
- A move or return order given to a recon wing cancels its pending UAV order,
  and a wing with such an order cannot get UAV orders (it packs up at wave
  start).
- A return order is refused for a game unit still in reserve (cancel it
  instead).

### 5.6 Timing

| Step | New game unit | Moved or returning game unit |
| --- | --- | --- |
| Wave start | Sets off from the warehouse | Starts packing up (stands on its hex) |
| Turn 1 logistics step | Travels | Still packing |
| Turn 2 upkeep | — | Starts travelling |
| Arrival (a logistics step) | Stops, digs in for the rest of that turn | Same (a returning unit is refunded instead) |
| Next upkeep | Ready; it spots in that turn's detection step | Same |

Example: a new outpost 3 field hexes from the warehouse arrives in turn 1
and is ready from turn 2. An existing game unit moved 3 field hexes packs in
turn 1, arrives in turn 2 and is ready from turn 3.

**Travel** works like truck travel (6.5): 3 move points per turn of vehicle
terrain cost, no saving of unused points, routed over what the player knows
and re-routed before every step. With no route the game unit waits.
Travelling game units move after the trucks, in id order. The screen shows
each order's timing tag (`travel 1 · dig in 1`, `pack 1 · travel 2 · +8 on
arrival`).

**Dangers on the road.** A travelling game unit is exposed like a truck:

- an enemy unit entering or spawning on its hex destroys it (outposts
  included);
- stepping into a hex with a hidden mine destroys it and uses the mine up;
- stepping into a hex with undetected ground enemy units destroys it and
  spots all of them (an ambush);
- raiders hunt travelling game units like trucks in transit (9.5).

Packing and digging-in game units stand on their hex and are attacked as
usual (an FPV spot or recon wing is overrun; an outpost blocks its hex).
Travelling game units leave no truck traffic for sappers. The warehouse hex
is safe.

**Wave clear.** Game units still packing, travelling or digging in finish
at once: returning ones arrive and are refunded, the others stand ready on
their destination.

### 5.7 Not ready means idle

While in reserve, packing, travelling or digging in, a game unit:

- does not spot and gives no sensor coverage;
- cannot strike or receive UAV orders;
- (outposts) neither fires nor pins, and adjacent enemy units do not shoot
  it; while standing on its hex it still blocks it, and an enemy unit
  stepping in bumps into it and reveals it;
- asks for no supply, and no truck is sent to it.

Hold fire and Priority can still be toggled, and UAV timers keep ticking.

### 5.8 Orders during a wave

In the player's turn of a wave, game units are bought (5.2) and moved (5.3) as
in planning. The price is paid at once.

- **When it begins:** at the next upkeep, when a bought truck joins as well.
  From there 5.6 applies as from wave start: a new game unit drives in that
  turn's logistics step, a moving one packs up for that turn first. For a trip
  of one turn, ordered in turn 5: a new game unit is ready in turn 7, a moved
  one in turn 8.
- **Until it begins** a deployed game unit still acts, in the enemy turn too, and
  the order can be changed or cancelled for free (a new game unit gives its full
  price back).
- **After that** it cannot be cancelled. The destination of a packing or
  travelling game unit can still be changed, also for one on its way back to
  base; a game unit that digs in takes no orders.
- A recon wing that packs up brings its flying UAV back as after a recall (8.3).
- A truck on its way to a game unit that leaves turns back (6.6).
- Orders that have not begun when the wave ends stay as orders for the next wave.

## 6. Logistics

### 6.1 The truck fleet

- The player starts with **1 truck**. **Buy a truck** for 6 supply, up to
  **4** trucks (trucks owned plus trucks on order).
- Bought in planning: ready at once. Bought during a wave: joins the fleet
  at the warehouse at the next upkeep.
- A destroyed truck is gone; buy another to replace it.
- Idle trucks wait at the warehouse and are safe there.

### 6.2 Cargo

- A truck carries up to **2 crates**. One crate costs 2 supply, paid when the
  truck loads.
- 1 crate = 1 FPV drone. A replacement UAV = 2 crates.
- Outposts take no crates.

### 6.3 Supply requests

A supply request exists for:

- every **ready FPV spot below 4 drones** (it asks for enough crates to
  fill up);
- every **ready recon wing whose UAV is lost and ordered**.

Open requests (not already served by a truck) are ranked:

1. requests a truck can reach before unreachable ones;
2. units with **Priority** first;
3. FPV spots before UAV orders;
4. FPV spots by lowest stock;
5. shortest truck route from the warehouse;
6. lowest unit id.

### 6.4 Dispatch

In every logistics step (section 11), unless **Hold convoy** is on, every
idle truck in truck id order takes the best open reachable request:

- it loads `min(2, crates needed, crates the pool can pay for)`;
- a drone request needs at least 1 crate; a UAV request needs both crates or
  none;
- if the best request cannot be paid for, **dispatch stops** for this step:
  cheaper requests do not jump the queue;
- one truck serves **one game unit per trip**, so with a single truck game
  units are supplied one by one;
- requests no truck can reach wait (they are listed last in the queue).

### 6.5 Movement and routing

- **3 move points per turn** of vehicle terrain cost; a step is taken only if
  its cost fits the points left; unused points are lost.
- The route is the cheapest path over what the **player knows**:

| Hex | Route cost |
| --- | --- |
| Base | Vehicle terrain cost (river impassable) |
| Holds a spotted ground enemy unit | Impassable |
| Holds a revealed mine | Impassable |
| Next to a spotted ground enemy unit | +3 (once per hex) |
| Holds a last-seen marker of a ground enemy unit | +1.5 (once per hex) |

- Scout drones and their markers are ignored (they cannot harm a truck).
  Undetected enemy units and hidden mines are unknown to routing.
- Routes are recomputed before every step, so trucks swerve around newly
  spotted enemy units. With no route a truck waits where it is.

### 6.6 Delivery and return

- Entering the target's hex delivers at once: drones up to the FPV spot's
  maximum, or a replacement UAV, which is **ready at once** (it can be
  ordered to launch on that turn).
- Surplus crates stay on the truck. The truck keeps its remaining move
  points and starts home in the same turn.
- Back at the warehouse its surplus is refunded and it becomes idle; it can
  be dispatched again in the next logistics step.
- If the target is destroyed, or no longer needs the cargo (a UAV is no
  longer lost), the truck turns back and its cargo is refunded on arrival.

### 6.7 Dangers to trucks

- **Overrun:** an enemy unit entering or spawning on a truck's hex destroys
  the truck and its cargo, and keeps moving. Never on the warehouse hex.
- **Ambush:** a truck that steps into a hex holding undetected ground enemy
  units is destroyed with its cargo, and every ground enemy unit there is
  spotted for this turn.
- **Mines:** a truck that steps onto a hidden mine is destroyed with its
  cargo and the mine is used up; this happens before any ambush on that hex
  and spots no enemy unit.
- **Hunters:** raiders hunt trucks in transit (any truck that is not idle
  and not on the warehouse hex).
- **Truck traffic:** every hex a truck enters during a wave (except the
  warehouse) is stamped with the turn number; sappers mine hexes used in the
  last 5 turns (9.9).

### 6.8 Recall

**Recall** (per truck, outbound trucks only): the truck turns back now; its
cargo is refunded when it reaches the warehouse, at once if it has not left
yet.

### 6.9 Hold convoy

**Hold convoy** (one global toggle): no new dispatches while it is on;
trucks already out finish their trips.

### 6.10 Priority

**Priority** (per FPV spot or recon wing): its request goes ahead of every
request without Priority (6.3). The trucks overview shows it as a star on
the request queue.

### 6.11 Replacement UAVs and supply waits

- **Automatic order:** when the player presses END TURN or START WAVE, the
  replacement of every lost UAV not yet ordered is ordered (a request for 2
  crates, 4 supply). There is no setting and no order by hand.
- **Supply wait:** when dispatch stops because the pool cannot pay for the
  best request while a truck is idle, every UAV request still queued cannot
  be paid either. Each such wing that is not already waiting is marked as
  waiting and the player gets one notice (`NEW UAV WAITS FOR SUPPLY`). The
  mark clears when a truck loads for the wing, so the next wait is told
  again.

### 6.12 "Supplied" status

A game unit counts as **supplied** when a truck could currently reach its hex
from the warehouse under the routing rules of 6.5. FPV stock pips are filled
green when supplied and hollow orange with a slash when not; such a unit's
hex gets a pulsing orange rim and the Trucks button a warning dot. A unit in
reserve is supplied if its planned hex is.

The Trucks button is **red** (`No trucks`) without a truck, **orange** (`On order`) while
the first new one is on its way, and orange with a count (`2 waiting`) when more units ask
for supply than trucks are free (idle, or joining this turn) although the pool, with the
coming income, would pay for one more trip. Units without a route and a convoy on hold do
not count.

### 6.13 Lull restock

When a wave is cleared (section 12), after the trucks are back, every FPV
spot is filled to 4 drones at 2 supply per drone, Priority spots first, then
in unit order, as far as the pool allows, whether or not a truck could reach
it. The wave bonus is added after it and is not spent. Replacement UAVs are not part of the lull restock: an ordered UAV stays
a request and is delivered by truck in the next wave.

## 7. Spotting and information

### 7.1 Detection

Detection is rolled **every turn**, in the detection step (section
11), for every enemy unit in spawn order. An enemy unit is visible (can be
struck, is drawn on the map) only on a turn when it was spotted.

| Sensor | Range | Chance |
| --- | --- | --- |
| The warehouse; a firing outpost (ground units only) | 1 hex | Sure |
| Any other ready outpost | 1 hex | *Outpost, 1 hex* below |
| Ready outpost or the warehouse | 2 hexes, if it can see the hex | *Outpost, 2 hexes* below |
| Flying UAV | Within 2 hexes of its loiter centre | *UAV* below |

Chances by the terrain of the enemy unit's hex, for quiet units (infantry, AA
teams, EW trucks, mines) and, after the slash, loud ones (raiders and armor). FPV
search: 8.2.1.

| On | UAV | Outpost, 1 hex | Outpost, 2 hexes | FPV search, marker | FPV search, no marker |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open field, ford | 90 / 95% | 90 / 100% | 60 / 90% | 65 / 75% | 50 / 60% |
| Village, ruins | 60 / 80% | 75 / 100% | 45 / 80% | 50 / 60% | 35 / 45% |
| Forest | 55 / 70% | 60 / 100% | 25 / 50% | 40 / 50% | 20 / 30% |

- **Forest blocks sight:** a hex 2 away from an outpost or the warehouse is seen
  only if at least one of the hexes between them is not forest.
- Sensors are checked in that order (sure spots, then ground rolls in unit
  order, then UAV rolls); the first success spots the enemy unit.
- **Jamming:** every rolled chance (not the sure spot) is multiplied by 0.6
  when any EW truck, spotted or not, is within 3 hexes of the enemy unit.
- **Watched enemy units (DESIGN.md 6.21):** an enemy unit in sight since the last
  turn is watched. As long as the hex it moved to is in the range of any
  sensor, the chance to miss it is a quarter of the usual (after jamming):

  | Watched infantry stays in sight of | Field, ford | Village, ruins | Forest |
  | --- | ---: | ---: | ---: |
  | A UAV | 97.5% | 90% | 89% |
  | An outpost on Hold fire, 1 hex away | 97.5% | 94% | 90% |
  | An outpost or the warehouse, 2 hexes away | 90% | 86% | 81% |

  Once lost, it is rolled with the usual chances again.
- **Scout drones** have no terrain cover: they are rolled at the open-field
  chances wherever they are, and forest does not hide them.
- FPV spots and recon wings do not spot by themselves. Game units that are
  not ready do not spot.
- A UAV sees its area only in the detection step: a launch or re-task takes
  effect at the start of the enemy turn, so its new area is first rolled on
  the next turn. There is no immediate scan.
- **Ambushes** (6.7, 5.6) spot every ground enemy unit in the ambush hex for
  that turn.

### 7.2 Last-seen markers

An enemy unit that drops out of view leaves a "?" marker on the hex where it
was last seen, for 2 turns, fading with age. Markers of ground enemy units
add +1.5 to truck routes (6.5).

### 7.3 Hidden mines

After the enemy units, every hidden mine is rolled with the chances of
spotting infantry on that hex (7.1), ×0.6 when jammed; next to the warehouse or
a firing outpost it is found for sure. A revealed mine stays revealed.

### 7.4 Sensor coverage

The map shades each hex by coverage: inside a flying UAV's area (2), in the view
of a ready outpost or the warehouse (1: up to 2 hexes, without what forest
hides), searched by an FPV drone this turn and seen by nothing else (3, until the
turn ends; 8.2.1), or unobserved (0, fogged; darker during a wave than in
planning).

### 7.5 The player view

The player sees only what their sensors know. The engine's player view
(`view(state)`) is the hidden-information boundary:

- **Shown:** the map, own game units with their states, orders and routes,
  trucks and their routes, the request queue, spotted enemy units, last-seen
  markers, revealed mines, the intel, supply, income, the danger memory, the
  hexes sappers may target (`Sapper risk`), sensor coverage, statistics, and
  how many enemy units of the current wave are still to arrive (not their
  kinds or sectors).
- **Hidden:** undetected enemy units, hidden mines, the contents of the
  spawn queue and the random state.
- **Hit chances shown** count only spotted EW trucks. A dud caused by an
  unseen EW truck is flagged "possible jamming nearby".
- **Events:** steps of an enemy unit are shown only if it was spotted when it
  moved and still is; contact events with a hidden enemy unit (overruns,
  warehouse hits, bumps, outpost fire, UAV losses) are shown without its
  identity; a planted mine is shown only once revealed.
- **Refusals leak nothing:** striking a hidden enemy unit and a missing one
  give the same reason; the same for hidden mines and empty hexes.

### 7.6 What enemy units know

- Enemy units always know where FPV spots, recon wings, trucks, travelling
  game units and the warehouse are.
- They know an outpost only once it is **revealed**: it fired, an enemy unit
  bumped into it, or a scout drone flew within 2 hexes of it. It stays
  revealed, also across waves, until it moves to a new hex.
- They know where they lost units before (danger memory, 9.4).

## 8. Player actions

### 8.1 Action summary

| Action | When | Effect |
| --- | --- | --- |
| Place, move, cancel order | Any | Section 5; during a wave 5.8 |
| Return to base | Planning | 5.4 |
| START WAVE | Planning | Section 11.1 |
| Strike (enemy unit or revealed mine) | Wave | Resolved at once (8.2) |
| Search a hex with an FPV drone | Wave | Resolved at once (8.2.1) |
| Surprise attack of a hidden outpost | Wave | Resolved at once (8.4) |
| Launch, re-task, recall UAV; cancel UAV order | Planning (launch only) or wave | Carried out at the start of the enemy turn (8.3) |
| Add or remove a mission point, clear the mission | Any | 8.3.1 |
| Launch mission (When ready on Wait for order) | Any | A launch order to point 1 (8.3.1) |
| Stay here / Resume mission | Wave | Holds or continues the mission (8.3.1) |
| When ready: Auto-launch or Wait for order; On contact: Follow or Fly through | Any | 8.3.1 |
| Follow an enemy unit with a wing | Wave | A UAV order (8.3.2) |
| Hold fire toggle | Any | 8.4 |
| Priority toggle | Any | 6.10 |
| Buy truck | Any | 6.1 |
| Recall truck | Any | 6.8 |
| Hold convoy toggle | Any | 6.9 |
| END TURN | Wave | Section 11.2 |

### 8.2 FPV strikes

- **Conditions:** the FPV spot is ready, has a drone, has not launched this
  turn, and the target is a **spotted** enemy unit (or a revealed mine)
  within 4 hexes.
- **Hit chance:** 75%, or 40% if an EW truck is within 3 hexes of the
  target. The chance shown counts only spotted EW trucks; the dice roll uses
  the real chance. The cover of the target's hex lowers it (2.2).
- **Resolution:** at once, during the player's turn. One drone and the spot's
  launch for this turn are used. A hit does 1 damage; an enemy unit at 0 HP
  is destroyed and leaves danger memory (9.4). The end check runs after every
  strike, so a strike can clear the wave at once.
- **Once per turn:** each FPV spot launches at most once per turn; the count
  resets at upkeep and when a wave is cleared.
- **Streak bonus:** each FPV spot counts its duds in a row. From 2 duds on,
  its strikes get +15% hit chance until one hits (a hit resets the count).
  The bonus does not stack, never lifts a chance above 95% and never lowers
  a higher one. It applies to jammed strikes (40% → 55%) and to strikes on
  mines, to the shown and the real chance alike, and the count is kept
  across waves.
- **Strikes on mines:** an FPV spot can strike a revealed mine within 4 hexes
  at the same chance as a strike on an enemy unit on that hex (jamming and
  streak bonus included). A hit clears the mine.
- Scout drones can be struck like any enemy unit.
- **The target panel** (client): selecting a target, by tapping an FPV spot
  first or the target first, opens one panel with the target's info, one
  chip per FPV spot in reach (hit chance, drones left) and the STRIKE
  button. One tap on a chip previews that spot; one tap on STRIKE confirms.
  Tapping the target first previews the spot with the best hit chance, then
  the most drones, then the nearest; tapping a spot first previews that
  spot. If the target survives, the panel stays open, the spot that struck is
  shown as used and the next best spot is previewed. A destroyed target
  closes the panel. See UI.md section 3.

#### 8.2.1 FPV scouting: search and strike

- **Conditions:** as for a strike, but the target is any hex within 4 hexes of the
  FPV spot (a river hex too), whatever is known about it.
- The drone searches that hex and the hexes next to it. **First roll:** one per
  hidden enemy unit there, with the *FPV search* chance of 7.1 (×0.6 when jammed).
  The higher *marker* chance counts for a unit whose last-seen marker lies in the
  searched area. Every unit found is spotted for the turn.
- **Second roll:** the drone strikes the found unit nearest to the chosen hex
  (ties: spawn order) with the usual hit chance (8.2).
- One drone and the spot's launch for this turn are used, also when nothing is
  found. Enemy units already in sight are neither searched for nor struck.
- The searched area is out of the fog until the turn ends, also if nothing was
  found. What was found shows for a second before the drone strikes it; the feed
  and the target panel follow after that.
- **On the screen:** `Search a hex` in the FPV spot's panel, or `Search · FPV 2` on
  the label of a hex nobody sees or with a last-seen marker (the spot with the
  most drones, then the nearest). A tap chooses the hex; every hex of the area
  shows its chance to find, for infantry or for the unit of a last-seen marker.
  The bar shows both rolls (`Find 35–50%`, `then hit 55–75%`); SEARCH launches.

### 8.3 Recon UAV orders

- **One standing order per recon wing:** launch (ready UAV), re-task (flying
  UAV, to a new centre) or recall (flying UAV). A new order replaces the
  pending one; giving exactly the pending order again is refused. Orders can
  be changed or cancelled any number of times until END TURN.
- **Conditions:** the wing is ready and has no move or return order; the
  loiter centre is within 6 hexes of the wing; a re-task cannot target the
  current centre.
- **Execution:** at the start of the enemy turn (step 1b), in unit order,
  before AA fire. A launch into the range of an AA team can be shot down in
  the same enemy turn; a re-task or recall away from it is safe. Orders given
  in planning are carried out at wave start, before turn 1's spawn and
  detection. UAVs never fly during planning, so planning only knows launch
  orders.
- **Flight time counts from arrival:** a launched UAV watches its area in
  exactly 6 detection steps, starting with the next one. Ordered in turn
  `t`, it watches turns `t+1` to `t+6`, lands at the upkeep of turn `t+7`
  and is ready again at the upkeep of turn `t+10` (3 turns of recharge). A
  UAV launched at wave start watches turns 1 to 6.
- **Recall:** the UAV lands at the start of the enemy turn and recharges for
  `max(1, 3 − floor(turns left / 2))` turns; that recharge already ticks at
  the same turn's upkeep.
- **Last turn of flight:** a UAV with 1 turn left takes no re-task or recall:
  it returns to recharge at the end of the turn. The screen marks it (orange
  dashed area, `LAST TURN` tag, battery glyph, an important feed line) and
  disables Go to spot and Recall.
- **AA fire** (step 2): each flying UAV is checked against every AA team,
  spotted or not, within 3 hexes of its loiter centre, 30% each; the first
  success shoots it down (`UAV down`), and the UAV is **lost**.
- **Replacement:** ordered automatically (6.11), a request for 2 crates; the
  delivered UAV is ready at once.
- **Wave clear:** flying and recharging UAVs are ready again and pending UAV
  orders are dropped, and every wing waits for the player's launch (8.3.1).
  Lost UAVs stay lost (an ordered one stays a request).

#### 8.3.1 UAV missions

- **Mission:** a recon wing keeps an ordered list of up to 6 different points
  within 6 hexes of the wing (for a wing with a placement or move order: of
  the hex it goes to; a wing returning to base takes no points). It is kept
  through recharging, the loss of the UAV and the end of the wave. Points out
  of range after a move stay in the list and are skipped.
- **What the UAV does by itself,** in step 1b, if the wing is ready and has no
  pending order (an order of the player always goes first):
  - *UAV ready, Wait for order* (the default): it waits. **Launch mission**
    orders the launch to point 1.
  - *UAV ready, Auto-launch:* it launches to point 1.
  - *UAV flying:* it flies to the point after the last one it flew to; after
    the last point comes point 1. With a single point it stays there. On its
    last turn of flight it does nothing.
  - *Following:* with On contact on Follow (the default), it follows a spotted
    enemy unit within 2 hexes of its centre instead (8.3.2).
  - *On hold by the player:* it stays, and follows nothing by itself.
- **Resume mission** ends a hold or following: the UAV flies on at End turn and does
  not follow the enemy units it saw by itself again, until it lands. **Stay here** puts
  the mission on hold where the UAV is. A re-task (Go to spot), or a launch
  to another hex, puts the mission on hold there.
- **New wave:** at the end of a wave every wing goes back to Wait for order, and
  a new wing starts on it: the player launches each UAV, or switches it to
  Auto-launch, once a wave (also while planning).
- **Recall:** ordering it changes When ready to Wait for order at once. The
  player may switch it back; cancelling or replacing the recall before End turn
  brings the earlier setting back.
- **Shot down:** When ready stays as it was: on Auto-launch the delivered UAV
  launches to point 1 by itself, on Wait for order it waits. After a flight, a
  recall, a loss or the end of the wave, the next flight starts at point 1 with
  no hold.
- **Danger:** AA teams change nothing in the mission. A wing whose UAV will be
  within 3 hexes of a spotted AA team when AA teams fire next is marked.

#### 8.3.2 Following an enemy unit

- **What it does:** in step 1b the UAV moves its centre to the hex of its target, or,
  if that is more than 6 hexes from the wing, to the closest hex within 6 from which
  the target is still within 2 hexes. If there is none, it stops following (`out of
  reach`). A target seen by any game unit counts as seen.
- **By itself:** a UAV flying its mission, with Follow on, picks one of the spotted enemy
  units within 2 hexes of its centre: not an AA team, not one the player told it to
  pass (Resume mission) on this flight, and none that another UAV follows or has in
  its area. UAVs with an order to follow come first, then those already following,
  then those that stay in place, then the others in unit order. Of several units: fighting before
  support, then the one with the most spotted enemy units within 2 hexes of the UAV's
  new centre, then the closest to the warehouse, then spawn order.
- **By order** (from the enemy unit's panel, wave only): any spotted enemy unit, for a
  ready wing whose UAV is ready or flying (not on its last turn of flight) and can
  reach it as above. A ready UAV launches to it. It ends a hold of the mission. A
  pending order of another wing for the same unit is dropped, and a wing that already
  follows it goes on with its mission.
- **After detection** (step 9): the UAV notes where its target is now. If the target is
  not spotted, it is lost: the UAV searches the last seen hex for one more turn, and stops
  following if the target is not spotted by then, or at once if the next turn is its
  last one in flight.
- **Target destroyed,** gone off the map in sight, or in the warehouse: it stops at once,
  and a pending order for that unit is dropped.
- **Afterwards** the UAV flies to the mission point after the last one it flew to;
  without a mission it stays where it is.
- Told to the player: when it starts to follow or finds its target again, when the
  target is lost, and when it stops because the target was not found or is out of reach.

### 8.4 Outposts

- **Firing**: a ready outpost that is not holding fire.
  - In outpost combat (step 4) it shoots the adjacent ground enemy unit with
    the lowest HP (ties: spawn order) at 55%, or 30% against armor, for 1
    damage (less in cover, 2.2). Doing so reveals it.
  - It **pins** every adjacent ground enemy unit: a pinned enemy unit does not
    move (and gains no move points) while that outpost stands, is ready and
    fires. An enemy unit that steps next to a firing outpost stops for the
    turn.
  - After the outposts fire, every ground enemy unit next to a firing outpost
    attacks the first such outpost (unit order): it hits **65%** of the time
    (less if the outpost stands in cover, 2.2) for its damage value (9.1; armor 2,
    infantry and raiders 1). AA teams and
    EW trucks do not attack. An outpost at 0 HP is destroyed.
  - On average one outpost stops about two infantry units arriving one per
    turn; it nearly always loses to one armor.
- **Hold fire** (the default; toggle, any time while the outpost is hidden):
  the outpost does not shoot, does not pin and is not shot at; it **stops
  nobody**, enemy units walk past it. It stays hidden unless an enemy unit
  bumps into it or a scout drone finds it.
- **Surprise attack** (player's turn): a ready, hidden outpost shoots a
  spotted ground enemy unit next to it, with **+20 points** on its hit chance
  (75%, or 50% against armor). It is chosen in the target panel, next to the
  FPV spots. The attack reveals the outpost and turns Hold fire off, so it
  pins from then on. It does not shoot again in that turn's outpost combat,
  but adjacent enemy units still attack it there.
- **A revealed outpost cannot hold fire:** being revealed switches Hold fire
  off, and the switch stays disabled until the outpost moves to a new hex
  (it is hidden again when it arrives).
- **Bump:** a ground enemy unit whose next step enters a standing outpost's
  hex bumps into it: the outpost is revealed, Hold fire switches off, and the
  enemy unit stops for the turn with no move points left. This also happens
  to outposts that are packing or digging in.
- Outposts never engage scout drones, and scout drones never bump into
  outposts.
- Outposts heal to 2 HP between waves. One armor hit (2 damage)
  destroys a full outpost.

### 8.5 Trucks

Buy truck, Recall, Hold convoy and Priority are described in section 6.

### 8.6 Undo

Undo (a client feature) takes back actions that rolled no dice and did not
change the phase or turn: placement, move, return and cancel orders, UAV
orders and their cancels, the Hold fire, Priority and Hold convoy toggles, Buy truck and Recall truck. Up to 30 steps
are kept. Strikes, searches, START WAVE and END TURN cannot be undone and clear the
undo history.

## 9. Enemy units

### 9.1 Kinds

| Kind | Letter | HP | Move points | Bank cap | Damage to outposts | Movement | Danger weight | Avoids revealed outposts | Goal |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Infantry | I | 1 | 1 | 2 | 1 | Foot | 1.0 | yes | Warehouse; attacks an FPV spot or recon wing close to its way; prefers forest and ruins |
| Raider | R | 1 | 2 | 3 | 1 | Vehicle | 0.6 | yes | Nearest FPV spot, recon wing, truck in transit or travelling game unit within 6, else warehouse |
| Armor | T | 3 | 1 | 2 | 2 | Vehicle | 0.3 | no | Nearest revealed outpost within 6, else warehouse; outposts hit it at 30% |
| AA team (support) | A | 1 | 1 | 2 | 0 | Foot | 0.8 | yes | Escorts an infantry or armor unit within 12, else warehouse; shoots at UAVs |
| EW truck (support) | E | 2 | 1 | 2 | 0 | Vehicle | 0.8 | yes | Escorts an infantry or armor unit within 12, else warehouse; jams |
| Scout drone (support) | S | 1 | 3 | 4 | 0 | Air | 0.5 | no | Sweeps over FPV spots and recon wings, then the warehouse, then leaves |
| Sapper | P | 1 | 1 | 2 | 1 | Foot | 1.0 | yes | Recent truck hexes within 6 while carrying mines, else warehouse |

**Support** units do not keep a wave going on their own (1.2).

Special abilities:

- **AA team:** each turn, a 30% chance to shoot down each UAV whose loiter
  centre is within 3 hexes (8.3).
- **EW truck:** jams everything within 3 hexes: FPV hit chance 40% instead
  of 75%, and every rolled detection chance ×0.6. It also jams itself.
- **Scout drone:** flies; reveals every outpost within 2 hexes of each hex it
  spawns on or enters; harmless (9.8).
- **Sapper:** carries 2 mines and plants at most one per turn (9.9). **Not in
  any wave for now** (DESIGN.md 6.12).

### 9.2 Movement basics

- Enemy units move in **spawn order**, one at a time.
- Each turn an enemy unit adds its move points to a **bank** capped at move
  points + 1, then takes steps while the bank covers the next hex's move
  cost, at most 4 steps per turn. A vehicle with 1 move point crosses forest
  (cost 2) every other turn.
- A **pinned** enemy unit (next to a firing outpost) does not move, gains no
  move points and plans no route.
- **Stacking:** at most 2 ground enemy units per hex, and at most one of them
  armor. A hex without room blocks the step (see making way, 9.6). Scout drones ignore stacking and do not count
  for it.
- The goal and the route are **re-evaluated before every step**.

**The march (DESIGN.md 6.30).** On maps with a spawn hex more than 13 hexes from the
warehouse, a ground enemy unit that the player has never spotted, more than 10 hexes from the
warehouse, more than 3 from every game unit and every truck on the road, and outside every
flying UAV's area, gets **6 move points** per turn instead of its own, whatever its kind, and
may take as many steps. The step that ends one of these conditions ends its turn. Small and
Standard maps have no march.

### 9.3 Path cost

Every enemy unit takes the cheapest path to its goal under its kind's cost
per hex:

`cost(h) = move(kind, h) + pref(kind, h) + weight(kind) × danger(h) + avoid(kind, h) + lanes(h)`

- **move:** the terrain move cost for its movement class (2.2).
- **pref:** +0.6 for infantry on any hex that is not forest or ruins.
- **danger:** the danger memory (9.4) times the kind's danger weight (9.1).
- **avoid:** +3 for each revealed outpost standing within 1 hex (its own hex
  included), for every kind except armor and scout drones.
- **lanes (lane spread):** +0.5 for every route that enemy units earlier in
  spawn order planned through the hex this turn. Every ground enemy unit
  plans its route at the start of its move and adds it to the lane traffic
  after moving, so a wave from one sector splits across several lanes.
  Scout drones neither pay nor add lane traffic. Lane traffic lasts one
  movement step.

Routes are computed with distance fields cached per turn (per kind, cost
field and goal); equally cheap paths are broken by the lowest neighbour
index. A newly revealed outpost during movement refreshes the costs.

### 9.4 Danger memory

- When an enemy unit is destroyed (by an FPV strike or an outpost), its hex
  gets +3 danger, hexes 1 away +1.5 and hexes 2 away +0.5.
- Memory **persists across waves** and decays to 85% when a wave is cleared.
- Effect: a kill zone that worked in one wave is avoided in the next, so the
  player has to move or extend coverage.
- Warehouse hits and scout drones leaving the map add no danger.
- The **Enemy memory** toggle in the menu shows it as a heat map.

### 9.5 Goals per kind

All range checks count **walking distance**: a target is in range
only if the enemy unit's own cheapest path there takes at most that many
steps, so a target across the river does not count. Ties between equally near targets go
to the lowest id (the oldest). Every goal falls back to the warehouse.

- **Infantry:** heads for the warehouse, preferring forest and ruins. On its
  way it **locks on** to the nearest FPV spot or recon wing within 2 steps if
  going there makes its walk at most 3 steps longer, and enters its hex, which
  destroys it. It keeps that target until it is destroyed, is more than 4
  hexes away or can no longer be reached. The gap between 2 and 4 stops it
  switching back and forth.
- **Raider:** hunts the nearest FPV spot or recon wing standing on its hex,
  truck in transit or travelling game unit within 6; it enters the target's
  hex, which destroys it, and then picks the next target. It keeps the target
  it chose until that one is gone or can no longer be reached, so it never
  walks back and forth between two.
- **Armor:** hunts the nearest revealed, standing outpost within 6 and keeps
  to it in the same way. It ends
  up next to the outpost, pinned while the outpost is ready and fires.
- **AA team and EW truck (escorts):** pick the nearest infantry or armor unit
  within 12 as their **leader**, keep it until it is destroyed, and move until
  within 1 hex of it. A leader has at most one AA team and one EW truck; the
  next one looks for the nearest free leader. An escort next to its leader waits for it
  (also while the leader is pinned) and trails it as it moves on, so it ends
  up 1 to 2 hexes behind; it never enters its leader's hex on purpose. With
  no free leader within 12 it heads for the warehouse. On Hard and in Survival it picks
  the nearest free armor unit first, and infantry only without one.
- **Scout drone:** see 9.8.
- **Sapper:** see 9.9.

### 9.6 Taking a step

Before each step the enemy unit picks its goal and the next hex on its route,
then:

1. A scout drone done with its sweep on its exit hex leaves the map; a
   sapper on a minable hex plants a mine and stops (9.9).
2. An escort within 1 hex of its leader stops.
3. If the bank does not cover the next hex's cost, it stops.
4. **Bump:** the next hex holds a standing outpost: the outpost is revealed
   and switches to firing, and the enemy unit stops with an empty bank
   (ground enemy units only; 8.4).
5. **Full hex:** the next hex holds 2 ground enemy units, or an armor unit when
   the mover is armor: the mover waits,
   unless one of them **makes way** by swapping places with it. It does so
   if it is not pinned, can enter the mover's hex, and either is an escort
   waiting for its leader or wants to step into the mover's hex itself (two
   groups meeting head-on pass each other). The swap must leave at most one
   armor unit on each hex. The first such enemy unit in
   spawn order makes way; it spends no move points and the hex it enters
   applies as usual.
6. It moves and pays the cost; the hex it entered applies:
   - the **warehouse**: 1 hit, the enemy unit is removed;
   - **overrun**: every FPV spot and recon wing standing there, every
     travelling game unit and every truck there is destroyed, and the enemy
     unit keeps moving (never on the warehouse hex; ground enemy units only).
7. A sapper on a minable hex plants and stops; any ground enemy unit now
   next to a firing outpost stops (pinned).

Spawning onto a hex applies the overrun too (9.7 and 10.2). Villages have no
effect.

### 9.7 Overrun and warehouse hits

- FPV spots, recon wings and trucks are destroyed by the first ground enemy
  unit that enters (or spawns on) their hex; the enemy unit keeps moving.
- Outposts block their hex instead (bump), unless they are travelling.
- The warehouse takes 1 hit per enemy unit that enters it; after 3 hits the
  game is lost.

### 9.8 Scout drones

- **Flies:** cost 1 on every hex, river included. Never pinned, ignores
  stacking, never bumps outposts, never overruns, never ambushes trucks and
  never hits the warehouse. Outposts never engage it, and truck routing
  ignores it.
- **Reveals:** every hidden outpost standing within 2 hexes of a hex it
  spawns on or enters is revealed (Hold fire does not help, and is switched
  off), so armor can hunt it from that turn on.
- **Sweep:** its goal is the nearest FPV spot or recon wing standing on a hex
  it has not flown over yet (ties: lowest id); then the warehouse (flying
  over it does nothing); then the nearest spawn hex of any sector, where it
  **leaves the map** (not a kill, no danger memory). A scout-only wave
  therefore always ends.
- Spotted at open-field chances anywhere (7.1); FPV spots strike it at the
  normal chance; destroying it leaves danger memory.

### 9.9 Sappers and mines

*Sappers are in no wave for now, so no mines appear, and the Sapper risk
toggle and the help text are hidden. The rules below stay in the engine.*

- **Truck traffic:** every hex a truck enters during a wave (not the
  warehouse) is stamped with the turn. A hex counts as **recently used** if
  stamped within the last 5 turns. Traffic is forgotten when a wave is
  cleared. The **Sapper risk** toggle in the menu shows these hexes.
- **Minable hex:** recently used, not the warehouse, no mine on it, and no
  game unit standing on it.
- **Goal:** while carrying a mine, the nearest minable hex within 6 (walking
  distance; ties: lowest hex index); otherwise the warehouse, which it hits
  like infantry.
- **Planting** is part of its move: on a minable hex at the start of its move
  it plants and does not move; after a step onto one it plants and stops.
  Planting empties its bank, so it plants at most one mine per turn; at most
  one mine per hex. A pinned sapper neither moves nor plants.
- **Mines** start hidden and are rolled every detection step (7.3).
  Enemy units ignore mines.
- **Hidden mines** destroy the first truck or travelling game unit that
  enters the hex (the mine is used up). They are unknown to truck routing,
  the view and the "supplied" status.
- **Revealed mines** are impassable for truck routing and can be cleared by
  an FPV strike (8.2).
- **Between waves** every mine is removed.

### 9.10 Order and tie-breaks

All lists are processed in a fixed order: enemy units in spawn order, game
units and trucks in id order (ids come from one counter shared by game units,
trucks and enemy units, so a lower id is older), sensors in unit order, and
every remaining tie ends on the lowest id or hex index. This keeps every game
reproducible from its seed and actions.

## 10. Waves and intel

### 10.1 The wave table

| Wave | Infantry | Raider | AA team | Armor | EW truck | Scout | Sapper | Total | Sectors | New kind | Note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 5 | | | | | | | 5 | 1–2 | Infantry | Basics; 3 appear in turn 1 |
| 2 | 5 | 2 | | | | | | 7 | 1–2 | Raider | Raiders hunt support units |
| 3 | 4 | 1 | | | | | | 5 | 1–2 | | Practice |
| 4 | 5 | 2 | | | | | | 7 | 1–2 | | More raiders |
| 5 | 6 | 2 | 1 | | | | | 9 | 1–2 | AA team | Anti-air |
| 6 | 6 | 2 | 1 | 1 | | | | 10 | 1–2 | Armor | Armor |
| 7 | 7 | 2 | 1 | 2 | 1 | | | 13 | 1–2 | EW truck | Jamming |
| 8 | 7 | 3 | 1 | 3 | 1 | 1 | | 16 | 1–2 | Scout drone | Scout drones reveal outposts |
| 9 | 9 | 3 | 2 | 3 | 1 | 1 | | 19 | 1–2 | | More of everything |
| 10 | 10 | 4 | 2 | 5 | 2 | 2 | | 25 | 3 | | Three-sector assault |

The progression teaches one threat at a time: wave 1 is infantry only,
raiders join in wave 2, then at most one new kind per wave, and wave 10 is
the finale from three sectors.

This is the table of Easy and Normal. **Hard** has 15 waves of its own:

| Wave | Infantry | Raider | Armor | AA team | EW truck | Scout | Total | Sectors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 5 | | | | | | 5 | 1–2 |
| 2, 3 | 5 | 2 | | | | | 7 | 1–2 |
| 4 | 6 | 2 | | | | | 8 | 1–2 |
| 5 | 6 | 2 | 1 | 1 | | | 10 | 1–2 |
| 6 | 6 | 3 | 1 | 1 | | | 11 | 1–2 |
| 7 | 7 | 2 | 2 | 1 | 1 | | 13 | 1–2 |
| 8 | 7 | 3 | 2 | 1 | 1 | 1 | 15 | 1–2 |
| 9 | 8 | 3 | 3 | 2 | 1 | 1 | 18 | 1–2 |
| 10 | 10 | 4 | 3 | 2 | 2 | 1 | 22 | 3 |
| 11 | 9 | 4 | 4 | 2 | 2 | 1 | 22 | 1–2 |
| 12 | 10 | 4 | 4 | 2 | 2 | 2 | 24 | 1–2 |
| 13 | 10 | 4 | 5 | 3 | 2 | 2 | 26 | 1–2 |
| 14 | 11 | 4 | 5 | 3 | 3 | 2 | 28 | 1–2 |
| 15 | 12 | 4 | 6 | 4 | 3 | 2 | 31 | 3 |

**Survival** starts with wave 1 of Normal. Every later wave is the one before plus the
next step of five, which then repeat: 1 infantry, 1 raider / 2 infantry / 1 armor, 1 AA
team / 1 infantry, 1 raider, 1 scout drone / 1 infantry, 1 armor, 1 EW truck. A wave of 25
or more enemy units comes from 3 sectors. After a win on Hard the same steps continue from
its wave 15.

### 10.2 Sectors and spawning

- A wave uses **1 or 2 sectors** (50% each), chosen at random, unless it
  fixes its number: wave 10 uses exactly 3 (Hard: 10 and 15; Survival: from 25 enemy
  units).
- The wave's enemy units are **shuffled** into a queue, and each is assigned
  one of the wave's sectors at random.
- **Spawning** (step 7 of every turn, and at wave start): up to **2** queued
  enemy units (3 in turn 1 of wave 1) appear, each on a random hex of its sector holding fewer than
  2 ground enemy units, for armor also no other armor (a scout drone may use any
  hex of its sector). If the
  head of the queue has no free hex, spawning stops for this turn.
- **Armor with an escort** (Hard from wave 5, Survival): an armor unit brings one of the
  wave's AA teams or EW trucks. It appears in the same turn, on top of the limit, on the
  armor's hex or the closest one of the sector with room, and follows the armor from the
  start.
- **Survival** adds one enemy unit per turn every 5 waves, up to 4.
- **Attack plan (DESIGN.md 6.30):** a wave with raiders and slower fighting units draws one
  of three plans at random. **Raid:** raiders are first in the queue. **Assault:** a raider
  may appear only later than its turn by the lead it gains before the front (8 hexes from the
  warehouse; at most 3 turns). **Breakthrough:** raiders are spread over the second half of
  the queue and held back by that lead and 2 more turns. Units held back let the others
  pass; when no fighting enemy unit is on the map, the next one appears at once.
- Spawning onto a hex overruns what is there (9.7); a scout drone spawning
  reveals outposts around it instead.

### 10.3 Intel

At the start of every planning phase the wave intel opens on its own:

- **Estimated count:** the real count ±1 (uniform), at least 2.
- **Kinds:** every enemy kind in the wave (without counts).
- **Likely approach sides:** the real sectors; for a **single-sector** wave a
  false second sector is added 60% of the time, so intel is never fully
  trusted. Waves with several real sectors show exactly those. The map shows
  an approach glow and chevrons on those edges, during planning and the wave.
- **Likely plan:** Raid, Assault or Breakthrough (10.2); a wrong one 25% of the time.
  Nothing for a wave without raiders.
- **NEW kinds:** kinds the player has not met in an earlier wave are marked
  NEW with one line on what they do. Only earlier waves are read, so nothing
  about later waves leaks.

### 10.4 Area cleared card

When a wave is cleared the map stays clear for about 1.4 seconds, so the last
hit is seen (a tap or Enter skips the pause); then a card opens above the
dimmed map: `AREA CLEARED · WAVE n`, reward pills (`+8 supply`, drones
restocked, outposts healed, trucks back, UAVs ready), a stats line (`Enemy
units stopped: 3 · Your losses: 0`), and the next wave's intel (count, approach
sides, likely plan, NEW kinds with their picture and glossary text, known kinds).
`Plan wave n+1` closes it and opens the planning orders; the map moves so that the
warehouse and the hexes around it are in view.

A new game opens on a **briefing** instead: `Defend your land!`, the player's
game units and the main enemy units (infantry, raiders, armor) with pictures
and one short text each, the strategy, and wave 1's estimated count and
approach sides. `Deploy forces` opens the planning orders; it does not start
the wave. `Difficulty and map` opens New game and `How to play` the rules. Once the full
briefing has been closed, later games open on a short one with only wave 1's
intel, and `Full briefing`; the menu's Briefing shows the full one again.

## 11. Turn resolution order

The order is fixed; balance depends on it (for example, AA fire comes before
enemy movement, and UAV orders before AA fire).

### 11.1 Wave start (START WAVE)

1. The wave begins at turn 1.
2. **Deployments begin:** game units in reserve set off (travelling); game
   units with a move or return order start packing.
3. **Lost UAVs** are ordered again (6.11); then UAV orders given in planning
   are carried out (launches).
4. **Spawn** (as step 7).
5. **Detection** (as step 9).
6. **Logistics** (as step 10).
7. **End check** (as step 11).

Turn 1 has no upkeep: no income, no timers.

### 11.2 Each turn (END TURN)

| Step | What happens |
| --- | --- |
| 1. Player turn | Before END TURN: strikes, searches and surprise attacks resolve at once (with an end check after each); orders, toggles, purchases and recalls. |
| 1b. UAV orders | New UAVs are ordered for the wings that lost theirs (6.11). Then every pending launch, re-task and recall is carried out, and wings without an order fly their mission, in unit order (8.3). |
| 2. AA fire | Each flying UAV is checked against every AA team within 3 hexes of its loiter centre, 30% each (by the wing's rank, 3.8); the first success downs it. |
| 3. Enemy movement | In spawn order (section 9): pinned units skip; banks fill; steps with bumps, making way, warehouse hits and overruns; scout drones reveal outposts and may leave; sappers plant mines. |
| 4. Outpost combat | Firing outposts with adjacent ground enemy units reveal themselves and shoot; then every ground enemy unit next to a firing outpost attacks it, hitting 65% of the time, less in cover (8.4). |
| 5. — | No step (kept for numbering). |
| 6. Turn +1 | The new turn begins. |
| 7. Spawn | Up to 2 queued enemy units appear (10.2). |
| 8. Upkeep | +5 income (capped); experience of flying UAVs and ready outposts (3.8); UAV timers (flying UAVs lose a turn, except those launched in step 1b; a UAV out of flight time lands, with the risk of an accident (3.8), and recharges for 3 turns; recharging UAVs count down and become ready); FPV launch counts reset; trucks bought last turn join; packing game units start travelling; digging-in game units are ready; orders given in the last turn begin (5.8). |
| 9. Detection | Enemy units in spawn order, then hidden mines in planting order (section 7). |
| 10. Logistics | Dispatch idle trucks (6.4), then move every truck in transit in id order (deliveries, returns, mines, ambushes, truck traffic), then move every travelling game unit in id order (5.6). |
| 11. End check | Warehouse at 0 hits: defeat. No fighting enemy unit on the map or in the queue: wave cleared (section 12). |

## 12. Between waves

When the end check finds the wave cleared, support units still on the map or
to come withdraw, the marks of destroyed units disappear, and:

- **On the last wave** (10, on Hard 15) the game is won at once (no bonus, no further
  steps). On Hard the result card then asks `Continue in Survival?`: the warehouse is
  repaired, the steps below run with a full restock, and the waves keep growing.
- **Otherwise**, in this order:
  1. Trucks in transit return to the warehouse at once; their cargo is
     refunded.
  2. Game units still packing, travelling or digging in finish at once
     (returning ones arrive and are refunded; the others are ready on their
     destination).
  3. Every mine is removed and truck traffic is forgotten.
  4. Outposts heal to 2 HP; FPV launch counts reset; flying and recharging
     UAVs are ready (lost UAVs stay lost).
  5. Pending UAV orders are dropped and every wing goes back to Wait for
     order (8.3.1).
  6. Danger memory decays to 85%.
  7. Lull restock (6.13).
  8. +8 wave bonus (capped). In Survival, instead of steps 7 and 8, a **full restock**, free of charge: supply to the
     cap, every FPV spot to 4 drones, lost UAVs replaced. Lost trucks and warehouse hits
     stay as they are.
  9. The next wave's planning begins: its queue and intel are prepared and
     the Area cleared card opens.

Kept across waves: the experience of every unit, danger memory (decayed), revealed outposts, Hold fire,
Priority and Hold convoy settings, FPV stock and dud
streaks, lost UAVs and their requests, the fleet, supply and warehouse hits.

## 13. Game screen summary

The full specification is [`UI.md`](UI.md); this is a summary.

- **One screen, no page scrolling**, phone portrait first; on a desktop the
  bottom sheet is docked as a 380 px panel on the right, on a phone held sideways as a
  narrower one at the full height. Only the map pans and zooms (drag, pinch, wheel; Map button with minimap, Fit and zoom).
- **Zones:** top bar (`W3/10 · T16` or `PLAN`, supply `26/30 +5`, warehouse
  pips, Map, Menu); event feed at the top left (latest important events,
  tap for the field log); the map; one bottom sheet at a time; the dock
  (Trucks button with idle/total and a warning dot, Undo, END TURN or START
  WAVE).
- **Unit-first play:** the player selects their own game unit first, then
  what it does. Selecting an FPV spot shows its reach and every target's hit
  chance; selecting a target opens the target panel (8.2). Selecting a recon
  wing shows its mission as numbered points joined by a line, its current and
  next areas (`Next turn`), its battery as one bar per turn with when a recall
  would have it ready, an AA warning, the orders and the mission settings; its
  area is highlighted, tethered to the
  wing and the other wings dimmed. While hexes are chosen (mission points,
  Go to spot, Move) a slim bar replaces the dock and the sheet. `Wing 2: UAV
  waits for launch` above the dock (during a wave) opens a wing that waits for
  the player. Tapping terrain shows a popup with
  its effects, one per line with an icon (`Harder to hit (−20%)`),
  and observer chips for the recon wings watching that hex.
- **Planning, a unit just placed or moved:** the map shows its area (FPV range, UAV
  range or what an outpost sees) and the rail what the terrain does
  for it, one line per effect with an icon (`Harder to hit (−10%)`,
  `Trucks slower (×2)`; DESIGN.md 6.25).
- **Planning:** the Orders rail (`+ FPV spot 8`, `+ Recon wing 10`,
  `+ Outpost 6`, `+ Truck 6`); arm a kind, tap hexes to place orders with
  timing tags; selected game units offer Move, Cancel order and Return to
  base.
- **Units (during a wave):** the `Units` button on the left above Trucks opens the same
  rail to buy game units; the sheet of a game unit offers Move, Change
  destination and Cancel order. Orders show the turn the game unit is ready
  (`Outpost 2 ordered · ready T8`). End turn closes the rail.
- **Trucks overview:** `Order truck N` first (cost, when it comes; a line when the fleet is
  complete), each truck's state and cargo, the request queue with Priority stars, units
  without a truck route, Hold convoy.
- **Field log:** newest first, grouped by turn; important events by default,
  `Show all` adds routine ones.
- **Notice popups:** after an action resolves, losses are merged into one
  card per turn (`LOSSES THIS TURN`, with `A new UAV is ordered at End turn:
  Wing 2.`), and a new UAV waiting for supply gets its own
  card. At most one is open; the rest queue. The menu's **Pause on alerts**
  (on by default) turns them off.
- **Questions before going on:** End turn asks `You still have units that can
  target enemies: FPV 1. Are you sure you want to end your turn?` while an FPV
  spot can still strike a spotted enemy unit (not for mines, and not for a hidden
  outpost next to an enemy unit). Start wave asks `You still have available
  resources: 12 supply. Start the wave anyway?` while the supply pays for a game
  unit or a truck that can be ordered. No, the default answer (on the right, also Enter,
  Escape and a tap beside the card), goes back; Yes (or `Y`) goes on. They do not depend on Pause on alerts.
- **Auto-strike:** during a wave, with nothing selected and an enemy unit in
  reach of an FPV spot that can strike, a round red button (`AUTO` with the number of
  enemy units in reach) stands on the right above END TURN. One tap strikes for the player, one strike after
  another, then ends the turn without a question.
  - *Target:* the one struck last until it is destroyed; else an EW truck, then
    enemy units that could enter the hex of the warehouse, a game unit or a truck
    on their next move (with one saved move point; a firing outpost stops ground
    units next to it), then AA teams, then the rest; at equal rank the best hit
    chance.
  - *Spot:* the fewest other targets, then the best hit chance, the most drones,
    the nearest. It uses the last drone too.
  - *The turn stays open,* with a notice, if a spotted enemy unit could enter the
    warehouse's hex on its next move. A tap anywhere, Enter, Space or Escape
    stops it before the next strike.
  - No mines, no searches, no surprise attacks of outposts, no UAV orders.
- **A press and a turn are seen:** a pressed button goes down; when the turn or
  the wave begins, a flash runs over the main button and the wave pill, and `Turn
  4` (or `Wave 2`) stands over the map for about a second.
- **Menu:** New game, How to play, Glossary and Briefing as large buttons, then
  the settings: Enemy memory overlay, Event feed, Language (English or
  Ukrainian; the first start follows the browser), Pause on alerts,
  Animations, Speed readout (off by default; frame times of the map); the seed,
  the map size and the difficulty are shown.
- **Modal cards:** the menu, New game, How to play and the briefing dim the map,
  and nothing under them can be used until they are closed. Escape and the back
  arrow return to the card before; the cross and a tap beside the card close all.
- **New game:** the difficulty (Easy, Normal, Hard, Survival) with its numbers and what it
  changes, then the map size, five sizes and Custom with two sliders.
- **How to play:** four tabs. Rules; Your units (FPV spot, recon wing, outpost,
  truck, warehouse); Enemies (every kind the waves can bring); Terrain (all six).
  Each entry of the last three has a picture, one to three short sentences and
  its numbers on small plates. The rules are one line each, then a map key and
  the controls.
- **Map language:** player game units are drawn pieces on blue round bases
  with a number and stock or HP pips; enemy units are pieces on red bases with
  their letter (a brighter base when targeted; two in one hex are smaller, side
  by side); zoomed in, names replace numbers and letters; not-ready units are
  grey with an hourglass; a hidden outpost stands under a net on a dark base
  with a dashed rim, a firing or revealed one is open on a blue base, with a
  brick dot when revealed;
  a destroyed game unit or truck leaves a mark until the wave ends, on fire
  with smoke during the first turn;
  last-seen markers are dashed "?"; UAV markers carry their wing's number;
  results (HIT, MISS, UAV down) float at the hex. Colors are tokens in UI.md
  section 5 (Signal Brass for the primary action, Crimson only for commit and
  threat).
- **Keyboard (desktop):** Enter (START WAVE / END TURN), 1 to 9 (choose a
  target), Space (STRIKE or SEARCH), A (Auto-strike), Esc (back one level), Z or Ctrl+Z (Undo), T
  (trucks), U (units, during a wave), L (field log), M (map), F (fit), + and − (zoom).
- **Autosave** after every action; a reload restores the game, the field log
  and the settings.
- **App and offline play (DESIGN.md 6.28):** the game can be installed from the browser
  and, after the first visit, starts and plays without a network. On Android a card asks
  once whether to install it, at a quiet moment; the Menu has the button on every device
  where the browser can install it.

## 14. Engineering summary

- **Stack:** TypeScript (strict), Vite, Vitest, Canvas 2D and DOM with no
  framework, Node 22. Fonts are bundled. Art is drawn procedurally (no
  bitmaps).
- **Layers:** `src/data` holds every tunable number as typed, frozen tables
  (`BASE_RULES`); `src/core` is the pure rules engine; `src/sim` the bots and
  simulator; `src/client` the browser client. Rules code reads numbers only
  through `rulesFor(state)`, the single place where the difficulty derives
  effective values (upgrades would, too).
- **Determinism:** `src/core` and `src/data` use no DOM, no `Math.random`,
  no clock (enforced by ESLint and a separate typecheck). All randomness
  comes from a seeded generator (mulberry32, string seeds hashed with
  FNV-1a) stored in the state. A game is fully described by seed, options
  and action list; `replay` rebuilds it and `stateHash` fingerprints it.
- **Engine API:** `newGame`, `apply` (never mutates; an illegal action returns
  the same state and a reason), `checkAction`, `legalActions` (matches
  `checkAction` exactly), `view` (the hidden-information boundary, 7.5),
  `visibleEvents`, `serialize` / `deserialize`, `replay`, `stateHash`.
- **Client:** only `controller.ts` holds the game state; everything else
  reads the player view and visible events (enforced by ESLint). Buttons are
  enabled from `legalActions`; the client never re-implements a rule.
- **Saves and migrations:** the whole state as JSON with a `version`
  (currently **15**); one migration per version step (1→2→…→15) upgrades old
  saves. The browser autosaves to `localStorage` after every action; a
  corrupt or unreadable save starts a new game.
- **Golden replays:** `tests/replays/*.json` store a seed, an action list
  played by a deterministic bot and the expected outcome and `stateHash`.
  After an intended rules change, `npm run replays:update` regenerates them.
- **Tests:** unit tests for every rule on hand-drawn maps with pinned dice;
  fuzz games with state invariants checked after every action; view
  invariance tests (hidden state never changes the view); client tests
  (jsdom); Playwright end-to-end tests on a phone (upright and
  sideways) and a desktop viewport.
  `npm run check` runs typecheck, lint and tests.
- **Simulator:** bots that see only the player view (`balanced`,
  `outpost-heavy`, `fpv-heavy`, `recon-heavy`, `random`, `passive`) play
  many games on worker threads and report win rates, wave reached, turns per
  wave, kill sources, truck statistics and a kill heat map. CI runs 200 games
  per strategy on every push and fails on any error; win-rate gates are off
  until the balance pass. See SIMULATOR.md.
- **Deployment:** GitHub Actions builds and deploys to GitHub Pages on every
  push to `main` and to the work branch, so every iteration is playable.
- **Offline:** a web app manifest and a small service worker (`src/pwa`) that stores the
  files of one build; the build writes their list into it (ARCHITECTURE.md section 12).

## 15. Planned changes

Decided by the owner and not built yet. 15.1 to 15.5 were built in Build 10;
their rules are in 6.11, 8.4, 9.5 and 13.

### 15.6 Notice before a discovered outpost's fight

Built as a pause in the turn's playback (Build 14): the outpost is marked
`FOUND`, half a second passes, then the fight and the return fire play.

### 15.7 Balance pass

- Targets: **waves last 10 to 16 turns**; the **balanced bot wins 40 to 55%**
  of games; **no strategy wins over 60%**.
- Build 29 (120 quick games): the balanced bot wins 27 to 31%, 33% in Build 28;
  most losses are in waves 1 and 2.
- Before that (Build 8, 200 quick games, balanced bot): it won 52%, down from 83%
  before the 2 HP outposts and the harder first waves. Waves 1 and 2 now
  cost it 31 of 200 games (none before), and wave 3 (5 enemy units) is easier
  than wave 2 (7). Measured before the 65% enemy hit chance, the removal of
  sappers and everything in Build 10. No more simulator runs until
  the gameplay rules are settled.
- Build 34 adds difficulty levels with waves planned by rough numbers only (DESIGN.md
  6.29); no games were simulated for them. `npm run sim -- --mode hard` plays them.
- Levers, in the order to try them: supply cap, drone cost and wave bonus; FPV
  hit chance and range; UAV flight and recharge turns and the AA chance; wave
  sizes and spawn rate; danger memory weights and decay.
- Then a full end-to-end test run.

### 15.8 Localization

Ukrainian is the next language, after the balance pass. The plan is in
[LOCALIZATION.md](LOCALIZATION.md).

### 15.9 Open questions

- Whether the count of enemy units still to arrive should stay visible.
- Wave 1 difficulty and a possible outpost cap: decided with simulator data
  in the balance pass.
- The repository license is not decided; no license file is added.

## 16. Future ideas

The backlog from DESIGN.md section 7, in priority order. None is scheduled.

### 16.1 Unit experience

Built, see 3.8.

### 16.2 Upgrade picks

Pick 1 of 3 global upgrades after waves 3, 6 and 9:

| Upgrade | Effect |
| --- | --- |
| Thermal cameras | UAV forest spot chance 55% → 75% (to be confirmed) |
| Hardened datalinks | FPV jammed hit chance 40% → 55% |
| Long-range batteries | UAV flight 6 → 9 turns |
| Extended FPV range | FPV range 4 → 5 |
| Fortified outposts | Outpost HP 2 → 3 |
| Motor pool | +1 maximum fleet size; trucks get 4 move points |
| Armored cabs | Each truck survives its first ambush or overrun per wave, turning back at once |
| Decoys | Unlocks the decoy unit (16.3) |

### 16.3 Decoy unit

*Skipped for now by the owner.* Costs 3 supply, is destroyed on contact, and looks like an FPV spot to
raiders, drawing them off course.

### 16.4 Large maps: travel distance and extra bases

Map sizes can be chosen since Build 10, still without these (on the Standard
map deployment travel takes 2 to 3 turns). With the warehouse at the map edge, deploying and
resupplying the front of a big map would take many turns. Planned answers:

- **Forward depot:** a supply point the player builds closer to the front,
  from which new game units set off and trucks load; it is worth defending.
- **Additional main bases** ("request new brigade"): after a waiting period
  a new main base appears, extending coverage to the flanks. Each base
  deploys and supplies only its own game units and has its own supply pool
  and truck fleet.

### 16.5 Enemy knowledge and air units

- The enemy starts out knowing only where the warehouse is. To find FPV
  spots, recon wings and truck routes it needs scouts and recon flights.
- The player counters with their own anti-air game units (for example FPV
  spots with an interceptor specialization).
- Sappers become air units that drop mines on truck roads, countered by
  interceptors, and mines can be spotted by UAVs.

### 16.6 UAV missions, next steps

Following an enemy unit is built: see 8.3.2. Still open: two
wings share a mission and take turns (one UAV launches when the other goes to
recharge); a stay time per mission point.

### 16.7 Terrain effects for all units

Built in Build 29: see 2.2 and 7.1. Still open: **hills**, a new terrain that adds
range to FPV spots, UAVs and outposts and makes them easier to discover.

### 16.8 EW trucks and AA teams as support only

Built in Build 10: see 1.2 and 9.5.

### 16.9 FPV scouting: search and strike

Built in Build 29: see 8.2.1.

### 16.10 Other backlog (not prioritized)

Camouflaged infantry, a
new enemy kind that is harder to find (0.7 times the chances of 7.1; DESIGN.md 7.1).

From the roadmap and the original pitch: combat changes after an owner
discussion (outposts and enemy units exchanging fire), crowded unit markers
near the warehouse, sound, a tutorial, a menu for seeds, hand-made scenario maps, a colour-blind
palette, and an acoustic sensor upgrade for outposts (direction of enemy
units within 4 hexes).
