# KillChain: game screen UI specification

The agreed direction for the one-screen client ("draft D" on the design
canvas, restyled with the owner's v2 visual spec). This document is the
reference for implementing the UI; DESIGN.md section 6.5 is the decision it
implements. Rules are in DESIGN.md; this file only covers presentation.

## 1. Principles

- One game screen, no page scrolling. Only the map pans and pinch-zooms.
- Phone portrait first (360 to 430 px wide, `100dvh`); desktop uses the same
  components, with the bottom sheet docked as a right-side panel.
- Phone landscape has its own arrangement: the panels stand beside the map, see section 2.
- Maps can be larger than the screen (DESIGN.md 6.7).
- The map is the interface: the player selects their own game unit first,
  then what it does (DESIGN.md 6.2).
- At most one panel open at a time. Little chrome; the map stays visible.

## 2. Screen zones

| Zone | Place | Contents |
| --- | --- | --- |
| A. Top bar | Top safe area, about 44 px, one row | `W3/10 · T16` (tap: wave info, composition and approach sides), supply `26/30 +5`, warehouse integrity as 3 pips, Map button (minimap with Fit inside), Menu. |
| B. Event feed | Top-left, over the map | The latest 2 important events over a soft left-edge dark gradient scrim, the older line fading. A small toggle hides and shows it (hidden state: `Events · 3 new`, counting only important events since the player last viewed the feed or the field log). Tapping it opens the field log as the bottom sheet. |
| C. Map | Full bleed, behind everything | Pan, pinch-zoom, tap to select. Approach glow and chevrons on the entry sides; small arrows at the screen edge point to detected enemy units outside the view. |
| D. Bottom sheet | Above the dock, one at a time | See section 3. Nothing selected: the Orders rail in planning, no sheet during a wave (the Units button opens the rail). |
| E. Dock | Bottom safe area, about 54 px | Trucks button showing idle/total (`1/2`) with a warning dot when a unit has no truck route, red without trucks (`No trucks`), orange while the first one is on order or units wait for a free one (`2 waiting`; DESIGN.md 6.33); Undo; the primary END TURN (START WAVE in planning). |

**Phone landscape (DESIGN.md 6.34).** On a low, wide screen (at most 500 px high and at
least 560 px wide; `panelAtSide` in `app.ts`, the same numbers in `styles.css`):

- The dock, the sheet and the buttons above them form one column on the right, 38% of the
  width (288 to 350 px), at the full height. The map has the rest to itself, so a chosen
  target and its panel are seen side by side.
- The top bar ends where the column begins. The event feed stands in the free top of the
  column, not over the map; an open sheet takes its place (HIT and MISS float over the map
  in any case).
- The waiting UAV gets a full row above Units and Auto; the slim mode bar has its text above
  its buttons; an order's cost stands under its name.
- An open (i) takes the place of the sheet and scrolls; its title and cross stay.
- The minimap opens beside the column with its buttons at its right side.
- Cards are up to 780 px wide with two columns: briefing (title and buttons, then the
  forces), Menu (buttons, then settings), New game (difficulty, then map size), Area cleared
  (rewards, then intel), end of the game (result, then statistics). How to play has its tabs
  in the title line. Buttons that move the game on are always in view.
- Below 760 px the top bar drops the arrow, below 700 px also the income; below 350 px of
  height the briefing drops its second title.

## 3. Bottom sheet states

Text is a one-line stat fragment (`AA team · 1/1 · Forest`); rule
explanations sit behind an (i) popover.

- **FPV spot selected (wave):** its reach is outlined and every reachable
  detected target shows its hit chance on the map; the sheet lists them.
  Choosing a target (on the map or in the list) opens the target panel with
  this spot previewed.
- **Target panel (DESIGN.md 6.9):** one panel for an enemy unit or a
  revealed mine, whether the player tapped an FPV spot first or the target
  first. Header: the target's info (`Armor · 2/3 · Forest`, the EW line when
  jammed), then `Cover: village, hit chance −20%` where the terrain protects the target. Below it one tidy row of equal-width chips, one per FPV spot in
  reach, each `FPV 4 · 75% · 3` (hit chance, drones left); the row scrolls
  sideways when there are many. Then the crimson STRIKE button with the odds,
  naming the previewed spot (`STRIKE 75%`, `from FPV 4 · uses 1 of 3
  drones`). One tap on a chip previews that spot (its reach, its dashed
  brass line and brackets on the target, its odds); one tap on STRIKE
  confirms. Tapping the target first previews the spot with the best hit
  chance, then the most drones, then the nearest; tapping a spot first
  previews that spot. If the target survives, the panel stays open: the spot
  that struck shows as used (struck through, not choosable) and the next
  best spot is previewed; with no spot left, `No FPV spot left in reach this
  turn` replaces the button. A destroyed target closes the panel. With no
  spot in reach at all, the panel explains why (`1 spot out of range`).
  A hidden outpost next to the target has a chip too (`Outpost 2 · 75% ·
  surprise`). It is never previewed on its own, because the attack reveals
  the outpost; once chosen, the button reads `ATTACK 75%`, `surprise attack ·
  reveals Outpost 2` (DESIGN.md 6.10).
- **Modal cards (DESIGN.md 6.17):** Menu, New game, How to play and the reopened
  briefing open as centred cards above the dimmed map, not as bottom sheets.
  Nothing under a card takes taps, keys or focus. The head (title, back arrow,
  cross) and the foot stay; only the middle scrolls, and only when the screen is
  too short. Escape and the back arrow go to the card before, the cross and a tap
  beside the card close everything.
- **Menu:** four large buttons in two columns, New game (primary brass, first),
  How to play, Glossary, Briefing, and a wide fifth one, Install the game, where the
  browser can install it (DESIGN.md 6.28); then the switches under `On the map` (Enemy
  memory, Event feed) and `Settings` (Language, Pause on alerts, Animations,
  Speed readout). It fits 360 x 640 without scrolling (with Install it scrolls there).
- **Install card (DESIGN.md 6.28):** once, on Android; the brass question card with
  `Not now` and `Install` (primary, right). Only its buttons and Escape answer it.
- **App icon:** a hex of the map with a brass edge, a white reticle and the red mark of an
  enemy unit, on the dark panel color (`npm run icons` draws all sizes).
- **New game (DESIGN.md 6.14, 6.29):** opened by New game in the menu and on the game
  over screen, and by `Difficulty and map` on the briefing. First four buttons in one
  row, Easy, Normal, Hard and Survival, with the numbers of the chosen one (supply,
  income, warehouse hits, waves) and what it changes in a sentence or two under them.
  Then six buttons: the five map sizes
  with their hexes, and Custom, which adds two sliders (columns, rows). The
  current game's difficulty and size are preselected; the start button names both
  (`START · Hard · 11 × 15`). It is crimson and says `ends
  the current game` when there is something to lose, brass otherwise.
- **How to play:** a tall card with four tabs, Rules, Your units, Enemies and
  Terrain (the menu's Glossary opens Your units). An entry of the glossary has
  the drawn piece on its base, or one hex of the terrain painted as on the map;
  the name (enemy units with their map letter); a short text; and its numbers as
  small plates (`Reach 4`, `Hit 75% (40% jammed)`, `1/turn`), label quiet, value
  strong. The Rules tab is a list with hairlines, `Term: one line`, in three
  parts: the rules, `Map key`, `Controls`. Strong words are bone white, names of
  controls brass italics, keys small key caps (DESIGN.md 6.18).
- **Recon wing selected:** current area, the planned area for next turn
  (dashed, tagged `Next turn`), a warning when it lies inside a known AA
  range, and Go to spot / Cancel order / Recall (DESIGN.md 6.3).
- **Truck selected (tap on the map):** route, cargo, ETA, Recall.
- **Trucks overview (Trucks button):** first, when trucks are missing, one line that says
  so (`2 units waiting, no free truck. One more would help.`); then a wide primary `Order truck 4`
  (`6 supply · arrives next turn`; `Fleet complete: 4 trucks.` when full),
  then each truck's state and cargo, the request queue in dispatch order with
  tap-to-prioritise stars, units with no truck route, Hold convoy.
- **Planning, nothing selected: the Orders rail.** Chips `+ FPV spot 8`,
  `+ Recon wing 10`, `+ Outpost 6`, `+ Truck 6` (costs from the rules data;
  two columns on a phone, four on wider screens) and one status line.
  Tapping a unit chip arms that type and highlights valid hexes; tapping a
  hex places the order (DESIGN.md 6.6) and the status line confirms it with
  its timing (`Outpost 1 ordered · travel 1 · dig in 1`, in Field Green).
  The type stays armed for the next tap; tapping the chip again or Escape
  disarms it, and it disarms on its own when no more can be placed. Tapping
  a game unit while armed disarms and selects it. `+ Truck` buys a truck at
  once. No sheet has to be closed by hand between orders. After a unit was
  placed or moved, the terrain's name and its effects on the unit follow, one per
  line with an icon (shield `Harder to hit (−10%)`, truck `Trucks slower (×2)`),
  green for good, orange for bad, and the map shows its area. The rail keeps room
  for three effects, so its height does not change; only an outpost in a forest
  can have four (DESIGN.md 6.25).
- **Planning, unit or order selected:** Move, Cancel order (free), Return to
  base (`pack 1 · travel 2 · +8 on arrival`), each with its timing tag. Once
  the chosen action is complete (the new hex picked for Move, an order
  cancelled, Return to base or a UAV order given) the sheet returns to the
  Orders rail on its own, which confirms the order.
- **During a wave (DESIGN.md 6.31):** the rail is titled `Buy units`, with `set off when
  you end the turn` and a close button; it stays open between orders and closes at End
  turn. In the sheet of a game unit, `Move` (`Change destination` with an order or on the
  way) and `Cancel order` are plain buttons beside the others; they wrap to a row of
  their own when the text does not fit. Orders show the turn the unit is ready (`ready
  T8`) instead of the steps, in the rail, the sheet and the map badge. After a move the
  sheet closes and a short notice confirms it (`Wing 1 will move · ready T8`). A note says
  when a truck on its way to the unit will turn back.
- **Terrain tap:** with nothing armed, tapping plain terrain shows a
  popup at the hex: the name with a Details chevron that opens the full terrain
  sheet, and under it one line per effect with a light blue icon (`UAV finds
  enemies (55%)`, `Harder to hit (−10%)`). It sits above the hex, or below where
  there is no room, on top of the map's other tags. No sheet opens for a plain
  terrain tap.
  When the hex lies inside one or more UAV areas, one chip per observing
  recon wing sits under the pill (`Wing 1 · 2 turns left`, `Wing 2 · last
  turn`); one tap on a chip selects that wing, so the player can find which
  wing watches a spot without hunting for it. On a hex nobody sees, or with a
  last-seen marker, a chip `Search · FPV 2` starts a search there (DESIGN.md 6.24),
  if an FPV spot can launch. Any chip or other tap
  (or Escape, or the same hex again) closes the pill.
- **Field log:** newest first, grouped by turn (Your turn / Enemy turn).
  It lists important events by default; a `Show all` checkbox (saved with
  the client's settings) adds the routine ones.
  - *Important* (also in the event feed): UAV shot down, a UAV's last turn
    of flight, strike results (hit, miss, jammed), enemy units destroyed,
    any game unit or truck lost (overrun, ambush, mines), warehouse hits,
    outpost hits and losses, mines planted and revealed, the wave starting
    and ending.
  - *Routine*: truck dispatches, deliveries and returns, refunds, deployment
    steps (set off, arrival, ready), unit moves, UAV launches and timers,
    restocks, sightings, order and toggle confirmations, `Game resumed`.
- **Notice popups (DESIGN.md 6.9):** a small centred card over a light
  scrim, above every other panel: a title in condensed capitals with a
  warning glyph, one or two lines, and an OK button (primary). Enter, OK or
  a tap anywhere closes it; while it is open it takes Enter, Space and
  Escape and blocks the other shortcuts and map taps. At most one is open;
  the rest queue (`1 more notice` beside OK). Used after an action resolves
  for losses, merged per turn into one card (`LOSSES THIS TURN` · `UAV of
  Wing 2 (AA fire), Truck 1 (overrun).` and `A new UAV is ordered at End
  turn: Wing 2.`; Threat Brick accent), and for a new UAV
  that starts waiting for supply (`NEW UAV WAITS FOR SUPPLY`; Alert Orange
  accent). The menu's `Pause on alerts` toggle (on by default, saved with
  the client's settings) turns them off.
- **Choosing hexes (DESIGN.md 6.15):** mission points, Go to spot and Move are
  modes. A slim bar with a Signal Brass rim takes the place of the dock, and
  the sheet is hidden: `Tap point 2` (Undo, Clear, Done), `Tap the new spot`
  (Cancel) or `Tap a hex for FPV 3` (Cancel). Enter is Done, Escape leaves.
  For UAV hexes the map outside the wing's range is dimmed and the camera
  shows the whole range. A tap on a mission point removes it.
- **Searching with an FPV drone (DESIGN.md 6.24):** `Search a hex` in the sheet of
  an FPV spot opens the same kind of bar: `Tap a hex to search` (Cancel). The map
  outside the spot's reach is dimmed. A tap outlines the seven searched hexes with a
  thin light blue line and writes the chance to find on each, as plain figures
  without a chip. The bar then shows the two
  rolls one under the other, `Find 35–50%` and `then hit 55–75%`, with `this hex and
  all next to it` or `last seen here: raider`, a cross and the crimson SEARCH
  (Enter or Space). The drone flies out, the fog lifts over the area; `NOTHING`, or
  the found units with `FOUND` and after a second the strike. The area stays
  clear, tinted like a UAV's, until the turn ends. The target panel opens only
  after that.
- **Zoom is for the map only:** a pinch, a trackpad pinch or Ctrl + wheel over a
  panel, menu or card does nothing, and the page itself never zooms by touch;
  lists still scroll. Browser zoom from the keyboard or its menu works.
- **Waiting UAV:** a button above the dock, `Wing 2: UAV waits for launch`,
  `Wing 2: UAV has no mission` or `2 UAVs wait for you`, during a wave while
  nothing is selected; it opens the wing. The sheet of a wing closes when its
  mission is launched or a new spot is chosen for its UAV (Go to spot).
- **Units (DESIGN.md 6.31):** a small button, 56 x 48 px, on the left above Trucks: a plus
  and `Units`. During a wave while nothing is selected, in the same row as the waiting UAV
  button and Auto-strike; it opens the Orders rail.
- **Auto-strike (DESIGN.md 6.22):** a round Alert Crimson button, 62 px, at the lower
  right above END TURN, in reach of the thumb: a crosshair, `AUTO`, and the number of
  enemy units in reach on a light badge. It stands beside the waiting UAV button, under the
  same conditions, while an FPV spot can strike an enemy unit; the map between them can
  be tapped. While it runs, it shows a cross next to `Striking · tap to stop`, and a clear
  layer takes every tap. A step comes when the
  last strike has played, at least 0.4 seconds after it; the map pans to the target
  if needed. The second tap of a double tap on the button does not stop it.
- **Follow with (DESIGN.md 6.27):** the last row of an enemy unit's panel, one chip per
  wing that can follow it (`Wing 1`, `Wing 2`). The chip of the wing that follows it, or
  will at End turn, is pressed; a tap on it ends that. No row if no wing can.
- **Recon wing sheet (DESIGN.md 6.15),** from top to bottom:
  - *Head:* the wing's name, and under it what the UAV does now or next with a
    small tag: `Follows: Raider`, `Searches: Raider` `Target lost`, `Flies to point 2 of
    3` `Next turn`, `UAV ready` `Waits for your order`, `Returns to recharge`
    `Last turn`.
  - *Battery:* one bar per turn (light blue; orange on the last turn; green
    while recharging), `3/6 turns left` and `Recall: ready in 2 turns`.
  - The AA warning.
  - *Orders* in two columns, a single last one across the row: Launch mission
    or Resume mission (brass while on hold; Stop following without a mission) or Stay here, Cancel order, Go to spot, Plan or
    Edit mission, Recall with what it saves.
  - *Settings* under a line: On contact (Follow, Fly through) and When
    ready (Auto-launch, Wait for order), then one line on the new UAV that is
    ordered by itself after a loss.
- **Wave intel brief (DESIGN.md 6.8):** from the `W3/10` pill, the regular
  intel sheet: the estimated count, the enemy kinds and the likely approach
  sides; kinds met for the first time are marked NEW with one line on what
  they do.
- **Questions (DESIGN.md 6.19):** a card like a notice popup with a brass left
  edge: `Strikes left` at End turn, `Unused supply` at Start wave, two short
  lines, `Yes` (secondary, left) and `No` (primary, right) side by side. The map is
  dimmed and nothing under it reacts; Enter, Escape or a tap beside it is No, `Y` is
  Yes.
- **Press and new turn (DESIGN.md 6.19):** every button shrinks a little and
  darkens while it is pressed, from the moment the finger lands. When a turn or
  wave begins, a pale brass flash (0.6 s) runs over the main button and the wave
  pill, and a brass framed tag stands over the upper map for 1.3 s (`Turn 4`, below
  it `Wave 2`); it takes no taps. With reduced motion buttons only darken and the
  tag only fades.
- **Area cleared card:** when a wave is cleared, the map stays clear for
  about 1.4 seconds so the last hit is seen (a tap or Enter skips the
  pause; other keys do nothing), then a centred card opens above the dimmed
  map, styled unlike the regular sheets so it stands out: a warm
  parchment-tinted header band in a brass double hairline frame with the
  title `AREA CLEARED · WAVE 1`; reward pills from the wave-clear events
  (`+8 supply`, drones restocked and what they cost, outposts healed, trucks back, UAVs ready; in
  Survival also new UAVs) in Field Green; one stats line (`Enemy units stopped: 3 · Your losses:
  0`; left out when the wave began before a reload). Below a divider, the
  next wave's intel: the estimated count, approach chips (Crimson outline), the
  likely attack plan with what it means (`Likely plan: Raid · raiders come first`;
  also in the wave info sheet; DESIGN.md 6.30),
  NEW kinds with their drawn piece and one line on what they do, and known kinds
  listed compactly.
  Buttons: `Field log` (secondary) and `Plan wave 2` (primary brass; also
  Enter, Escape or a tap on the dimmed map), which closes the card and shows
  the Orders rail. No sheet shows under the card.
- **After a win on Hard (DESIGN.md 6.29):** the result card has a brass-edged box
  `Continue in Survival?` with one sentence on what follows and `Continue` (primary);
  `Field log` and `New game` (secondary) stay under it. The main button of the dock also
  reads `Continue`. Then the Area cleared card shows, with `Warehouse repaired`.
- **Survival** has no last wave: the wave pill reads `W12` instead of `W12/15`.
- **Briefing of a new game (DESIGN.md 6.16):** a tall card with brass corner
  brackets and a `New campaign` ribbon; the title `Defend your land!` with
  `Spot threats. Strike from afar. Keep supply moving.` under it; a blue group
  `Your forces` (outposts, recon UAVs, FPV drones, trucks) and a red group `Main
  enemies` (infantry, raiders, armor), each row a drawn piece on its base with
  one short text; `Strategy`. It fits 393 x 760 without scrolling. The foot always
  stays in view: wave 1's intel in one line, `Deploy forces` (primary; also
  Enter, Escape or a tap beside the card), `Difficulty and map` (with the current
  choice under it) and `How to play`. On a
  short screen the middle scrolls. From the second game on, the card is short:
  title, wave 1's intel, `Deploy forces`, `Difficulty and map` and `Full briefing`.

## 4. Map tokens and overlays

- **Pieces:** every game unit, truck, warehouse and enemy unit is a drawn piece
  in natural colors (the owner's picture sheet, RENDERING.md section 4) on a
  round base: blue for the player, red for enemy units, trucks on a slightly
  smaller one. Everything on the ground is drawn from the back of the map to
  the front, and all tags on top of it, so no piece hides a tag.
- **Player units:** a blue number tag at the lower right of the base and stock
  pips below. Pips are filled green when a truck can reach the unit and hollow
  orange with a slash when not (shape and color both differ). One to three brass
  chevrons at the left of the base show the rank: Trained, Veteran, Elite; a Newbie
  has none (DESIGN.md 6.32). Units are
  numbered per kind: `FPV 4`, `Wing 1`, `Truck 1`. A spot that has launched all
  it can this turn is a grey, paler piece on its blue base.
- **Enemy units:** a red letter tag at the front of the base, HP pips above.
  The selected target has a brighter base with a white rim, a crimson tag and
  brass brackets; the others in reach stay as they are and those out of reach
  dim while the player chooses a target. Two in one hex stand side by side, each
  at 70% size on its own base. The scout drone flies: a red drone above a red
  ring on the ground, turned the way it moves.
- **Names:** from a hex radius of 40 px on, a dark plate under the base shows
  the name (`FPV 4`, `Armor`) instead of the number or letter; pairs keep their
  letters. Below 15 px there are no tags at all.
- **Trucks:** seen from the front when driving down, from behind when driving
  up, mirrored for the other side; crates above the base, a grey base on the way
  back, a white ring when selected.
- **Planned orders:** translucent piece on a base with a dashed white rim and a
  dashed route.
- **Not ready** (packing, travelling, digging in): grey piece and base with an
  hourglass badge. Text badges (`ready T18`, `digging in`) show only when
  the unit is selected or the map is zoomed in.
- **No truck route:** a pulsing Alert Orange rim on the unit's hex, matched
  by the dot on the Trucks button.
- **Chips** (hit chance, badges): 24 to 26 px tall, centred above or below
  their hex with a 1 px dark halo, never across a token's border, each with
  a 40 x 40 px touch target.
- **Lines:** the action line from the acting unit to its target is dashed
  Signal Brass; truck routes are dashed Cartography Blue. UAV routes, planned UAV
  areas and a wing's range are thin dashed light blue lines (light brick in a
  known AA range), what an outpost sees a thin dashed green one.
- **A unit just placed** or moved, until something else is done: its area is tinted and outlined, and the rims
  of the free hexes are fainter meanwhile.
- **Threat rings** appear only in context: AA ranges when a recon wing or an
  AA team is selected; EW cover when an FPV spot is selected or acting.
- **Motion:** enemy units, then trucks and travelling game units, slide hex by
  hex (140 ms a hex, at most 0.6 s for one side); UAVs glide in 0.65 s; an FPV
  drone takes 0.42 s and hits with a flash, and a destroyed enemy unit stays
  until then. The turn plays in order: UAVs and enemy units, a pause of 0.5 s
  with `FOUND` if a hidden outpost was discovered, the fight, sightings, then
  trucks and travelling units; what was destroyed stays until its moment. A tap
  ends it, and a tap on a unit also selects it. Notices and the game-over
  overlay wait until it has played. The menu's Animations setting (Normal,
  Fast, Off) is saved; with Off or reduced motion nothing slides.
- **Results** (HIT, MISS, UAV down) float briefly at the hex where they
  happen; the event feed has them once the action has played.
- **UAV last turn of flight** (it returns to recharge after this turn): an
  important feed line `Wing 2: UAV returns to recharge after this turn`; its
  area ring turns dashed Alert Orange with a `LAST TURN` tag, and the wing's
  piece gets a small battery-low glyph (Alert Orange) at its upper left. The
  sheet shows a `Last turn` tag, and Go to spot and Recall are disabled
  (DESIGN.md 6.11).
- **Outpost looks (DESIGN.md 6.10):** hidden (Hold fire, not revealed) stands
  under a net on a dark base with a dashed light rim; firing or revealed is open,
  with a flag, on the regular blue base. A revealed one also has a brick dot.
- **Marks of destroyed units (DESIGN.md 6.9):** a scorched patch with the burnt
  piece of the lost unit or truck, under every token, until the wave ends. During the first turn it burns: flames and rising smoke (still with
  reduced motion).
- **Revealed outpost:** the Hold fire switch is disabled and says that moving
  the outpost hides it again (DESIGN.md 6.11).
- **UAV areas and markers:** every UAV marker carries its wing's number in
  a small dark disc. While a recon wing is selected, its area ring is solid
  and brighter with a light fill, a thin tether runs from the wing to
  its UAV, and the other wings' areas and UAVs are dimmed, so it is clear
  which UAV belongs to which wing.
- **UAV missions (DESIGN.md 6.15):** the selected wing's points are numbered
  discs joined by a dashed line, the next one Signal Brass; other wings show
  only a small ring on their next point, and nothing during planning. The area of a UAV that
  follows an enemy unit (6.27) is brass and tagged `FOLLOWS RAIDER`; a thin brass line runs
  from the UAV to that unit, which carries a brass pill with an eye and the wing's number.
  While it searches, the tag is an orange `TARGET LOST` and the line, dashed, ends at the last
  seen hex. A Threat Brick triangle with
  `!` marks a UAV, and each point of the selected mission, in range of a
  spotted AA team. The wing's base shows how it launches at its lower left: a
  loop (Auto-launch), a hand (Wait for order) or a brass play sign (waits for
  the player).
- **UAV recharging:** the wing is grey (no hourglass) with a Field
  Green progress ring around its base and a turns-left pip (`2t`). A wing whose
  UAV is ready shows it on the runway; one that lost it has a struck-out plane. Its
  sheet shows a progress bar `Recharging · 1 of 3 · ready T19` instead of a
  disabled Launch button. Timers come from the player's view; the arc's
  whole is the rules' recharge turns (or more, for a longer recharge).

- **Experience (DESIGN.md 6.32):** every unit's panel has a line with the three
  chevrons of its rank (the ones not reached yet are faint), the rank's name and the way
  to the next one (`Newbie 2/8 to Trained`), and under it the unit's chance in the open
  next to a Veteran's (`Hit chance 53% in the open (Veteran 75%)`); a wing also shows the
  risk of a landing accident. A Veteran needs no second line. In the target panel a line
  says what the rank of the chosen unit changes (`Newbie: hit chance −22%`). A new rank
  floats over the unit in green (`TRAINED`) and is a line in the feed; a UAV lost on
  landing flies home and reads `UAV LOST`, and is part of the losses notice.

## 5. Color tokens

| Token | Value | Use |
| --- | --- | --- |
| Smoked Slate surface | `rgba(20,26,21,0.88)` | Top bar pills, sheet, dock, event scrim base. |
| Brass hairline | `rgba(212,198,165,0.22)` | 1 px borders on panels and secondary buttons. |
| Signal Brass (primary) | `#D4A039` | END TURN / START WAVE, selection brackets, action line, crate accents. |
| Crimson (commit/threat) | `#C84640` | STRIKE button, the selected target, approach glow. Nothing else. |
| Cartography Blue | `#4F86B8` | Truck routes, unit glyphs in panels. Bases of the player's pieces: `#5B9BD6` to `#2B6299`, rim `#A9D2F7`, tags `#1D4F80`. |
| Field Green (ready) | `#5CB874` | Warehouse pips, reachable stock pips, `+5` income. |
| Alert Orange | `#E2793B` | No-route warnings and unreachable pips; kept clearly apart from Signal Brass. |
| Enemy Brick | `#9A5043` | Enemy glyphs in panels. Bases of enemy pieces: `#C9584A` to `#8A2D24`, rim `#FFB0A2`, tags `#8D2B22`. |
| Threat Brick | `#D98A7C` | AA range rings, losses, revealed mines, the "planned area in AA range" warning. |
| EW Violet | `#B9A8E6` | EW cover ring and the EW tag on hit chances. |
| Text | `#F4F1E8` (quiet: `#C7CFC8`) | Labels. |

App background `#141A15`.

## 6. Buttons, type and surfaces

- **Three button tiers.** Primary: solid fill, at most one per context
  (END TURN in Signal Brass with dark label; STRIKE in Crimson with white
  label); while STRIKE is shown, END TURN drops to the secondary tier.
  Secondary: Smoked Slate with a brass hairline (Trucks, Move,
  Go to spot, chips). Quiet: transparent with a faint hairline (Undo,
  Recall, Cancel order).
- **Type:** Barlow and Barlow Condensed (in Ukrainian Fira Sans Condensed and
  Fira Sans Extra Condensed); `font-variant-numeric: tabular-nums`
  for counters, supply, hit chances and timing tags; no interface text below
  12 px (numbers and letters drawn inside map tokens may be smaller).
- **Surfaces:** crisp hairlines and translucent scrims, `backdrop-filter:
  blur(8px)`, no heavy drop shadows over the map; an opaque fallback where
  blur is unsupported or slow.
- **Undo** reverts planning orders and other actions with no dice roll; a
  strike cannot be undone.

## 7. Map art

Terrain is drawn in code, with no pictures (`landscape.ts`): one continuous
ground that varies over the map, meadows and crop fields, a winding river between
sandy banks, plank bridges at the fords, fir forests, broken walls and red-roofed
villages with shadows, thin hex lines on top. Hexes out of sight are darkened. The
earlier look with a flat color per hex was removed in Build 22.

Units are pictures drawn with the owner's image tool; bases,
shadows, tags and all other looks are drawn by the game. Until the pictures have
loaded, a white glyph stands on each base.

Not adopted from the owner's reference specs:
- **Roads** would change movement rules, so they are not drawn.
- **Sculpted or isometric miniatures** would need painted art; the owner
  chose procedural art.

## 8. As built: where the client differs

The client follows this document, with these differences:

- **Wave pill in planning:** `W3/10 · PLAN` instead of a turn number, since
  planning has no turns.
- **Event feed toggle:** a 28 px pill inside a 36 px touch target, so it
  stays small but is easy to tap.
- **Map popover:** the minimap (tap or drag to jump), Fit, and zoom in and
  out buttons, for mice without a wheel and for keyboard players.
- **Off-screen arrows:** besides arrows to detected enemy units, an arrow
  points to the warehouse when it is off screen, because on a large map it
  is easy to lose.
- **Target panel with no spot previewed** (none left or none in reach):
  the target is marked with the selection rim on its hex, not brackets.
  Brackets mean "the chosen target" only, so they never appear without the
  action line. Tapping the target's hex again moves on to the next target
  there (an enemy unit standing on a revealed mine).
- **Approach glow:** hugs the map's edges where the map is smaller than the
  screen (desktop), and stays on during the wave, so the player still sees
  where enemy units enter. With the panels beside the map and the map zoomed in
  under them, the east marker stands at the right edge of the screen above the
  panels, not at the column (`rightEdge` in `camera.ts`); it stands against the
  panels only when they leave less than 40 px free.
- **Escape and taps on empty ground:** step back one level: drop the chosen
  target, else leave build, move or aim mode, else close the open panel,
  else clear the selection.
- **Keyboard (desktop):** Enter for START WAVE / END TURN, 1 to 9 to choose
  a target of the selected FPV spot, Space for STRIKE, A for Auto-strike, Z or Ctrl+Z for Undo,
  T for Trucks, U for Units (during a wave), L for the field log, M for the map popover, F for Fit, + and
  - to zoom.
- **Intel brief and Area cleared card:** NEW tags in Signal Brass (not
  Crimson, which is kept for commit and threat). The regular intel sheet has
  a "Plan the wave" button. The card does not open on its own when a saved
  game is resumed, since which panel was open is not saved.
- **Terrain pill and Orders rail labels:** fords read `Ford (river
  crossing)`; the terrain sheet says `Buildable` / `Not buildable` in
  planning.
- **Desktop panel:** 380 px wide, under the top bar, with the dock below it;
  the map fits and centres in the area to its left.
