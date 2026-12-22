# Map renderer: performance findings and graphics plan

Status: **step 1 (quick fix) is built** in Build 11; the rest is a proposal.
Written on Dec 22 after the owner reported lagging zoom on large maps and asked
for more polished graphics. Work on the rest starts after the weekly usage
reset, once the open decisions below are answered.

## 1. Why zooming lags

Measured on Build 10 with a phone-sized page (390 × 844, 3 device pixels per
CSS pixel) and the CPU slowed 4 times. The test machine has no graphics chip,
so absolute times are worse than on a phone; compare rows with each other.

| Huge map (25 × 34) | Median frame | Worst frame |
| --- | ---: | ---: |
| Small zoom steps, terrain already painted | 77 ms | 82 ms |
| Zoom out and back in (52 terrain tiles painted) | 153 ms | 291 ms |
| Zoom out and back in at 2 device pixels per CSS pixel | 48 ms | 209 ms |
| Small zoom steps at 2 / 1 device pixels per CSS pixel | 31 / 17 ms | 38 / 18 ms |

1. **Terrain is repainted while zooming (main cause).** `TerrainCache` keeps
   painted tiles per zoom level, and a new level starts every 1.4× of zoom.
   Crossing one repaints the 15 to 24 tiles on screen, 60 to 90 ms each, on the
   same thread that draws the frame. The 10 ms budget does not help, because at
   least one tile is painted per frame. Larger maps are worse: one level costs
   0.9 to 1.6 s on Huge and 0.2 to 1.3 s on Standard, there are more levels
   between the closest and the widest zoom, and the cache (40 tiles) holds only
   about two of them, so zooming back repaints again.
2. **Every frame redraws the whole screen at full resolution.** Cost follows the
   number of pixels (77, 31 and 17 ms at 3, 2 and 1 device pixels per CSS pixel).
3. **Anything that moves redraws everything.** A flying UAV, a burning mark or a
   pulsing rim triggers a full redraw on every frame, terrain and fog included.

Not the cause: the rules engine (under 1 ms per turn), the fog (about 6 ms on
Huge) and the panels' blur (no difference here; to be checked on a phone).

### 1.1 The quick fix (built)

- No terrain is painted while the player zooms, and at most one tile every 90 ms
  while they pan. Until the camera has settled (140 ms) the last complete zoom
  level is shown, scaled, so it can look soft for a moment.
- The cache holds about three screens of tiles (40 to 96) instead of 40.
- Painting a tile is 2 to 4 times faster: the blurred shadow is drawn only for
  hexes on the map's border, and the paper grain is one repeating image instead
  of about 2,900 dots per tile. The look is the same.
- At most 2 device pixels per CSS pixel are drawn.
- When only fires, pulses or orbiting UAVs move, the map redraws about 30 times
  a second instead of 60.
- Menu, Speed readout shows the last second: frames per second, the longest gap
  between frames, the longest map drawing time, and tiles painted.

Same measurement as above, Huge map, zooming out and back in: median frame 153
to 51 ms, worst frame 291 to 67 ms.

## 2. Options

| Option | Fixes the lag | Polished graphics | Effort |
| --- | --- | --- | --- |
| A. Tune the current Canvas 2D renderer: paint no tiles during a gesture, scale the ones there are, limit to 2 device pixels per CSS pixel | Mostly | No: more detail makes painting slower again | Small |
| **B. GPU renderer with PixiJS** (WebGL) | Yes: zoom only changes the camera; the terrain is painted once | Yes: many sprites, soft shadows, moving water, smoke, smooth fog | Large |
| C. Full 3D with three.js | Yes | Yes, with real 3D models and a tilted camera | Largest; harder to read on a phone |

**Recommendation: A first as a quick fix (done), then B.** B keeps the flat top-down
hex grid, with trees, buildings and units drawn at a slight angle, as in the
owner's mock-ups. Tapping, camera limits, rules and saves stay as they are.

What B changes: only `src/client/render` (about 4,000 lines). The rules engine,
controller, panels, texts and on-map chips stay. PixiJS adds up to about 180 kB
compressed to today's 78 kB (code and styles), plus the pictures.

## 3. Graphics target

From the owner's mock-ups and UI specification v1 (section "visual direction"):

- terrain as one continuous painted landscape instead of separate hexes:
  conifer forests with cast shadows, soft hills, farmland, a river that flows
  through the hexes with sandy banks and moving light, bridges at the fords;
- thin hex lines over the landscape;
- units as small sculpted pieces on round bases with a faction outline; number,
  HP and stock pips stay under them;
- glowing range rings and dashed lines; framed brass panels for the main cards.

Not included unless decided: **roads**. Trucks do not use them, so drawing them
would promise a rule that does not exist.

**Direction after the style sample (owner, Dec 22, built in Build 16):** the
terrain stays as bright, clear hexes much like today's (reopened after Build 17:
the landscape is being tried in code, see 4); the change is in the units: detailed pieces in natural colors on blue and red round bases, a name
label under each piece when zoomed in (numbers and letters otherwise), pips
below, soft shadows.

## 4. Where the pictures come from

| Source | Result | Needs from the owner |
| --- | --- | --- |
| Drawn in code (today's decision), painted once in more detail | Good terrain; units stay simple | Nothing |
| **3D models built by script and rendered to pictures** (Blender runs from Python) | Consistent pieces, one light and angle, easy to change; simpler than the mock-ups | Approve a sample |
| Made with the image tool used for the mock-ups | Closest to the mock-ups; hard to keep one style and angle over all units | Pictures on a plain background, and the right to use them |

**Chosen: the owner's image tool.** `tools/art/pieces/sheet.png` is the owner's
sheet of 16 pieces; `python3 tools/art/pieces/build.py [new-sheet.png]` cleans it
and writes `src/client/render/pieces.webp` (169 kB) and `piece-frames.ts`.
Today's map engine draws them (`pieces.ts`); drawing a frame takes about as long
as before (0.9 to 1.0 ms against 0.8 to 0.9 ms of script time in the test
browser). The camouflaged infantry on the sheet waits for that unit.

A new or larger sheet needs:

- 16 separate pieces in a 4 x 4 grid, at least 2048 x 2048 (the closest zoom
  shows a piece about 250 pixels wide), transparent or on one flat color that no
  piece uses, without bases, text, shadows or overlaps;
- one style, light from the upper left, about 45 degrees from above, facing
  lower left; mirrored in code for lower right;
- the three pieces that turn in flight (UAV, FPV drone, scout drone) seen
  straight from above, so that they can be rotated;
- the truck twice: from the front and from behind, since it drives both ways.

Made in code from the same pieces: two enemy units in one hex (both pieces
smaller, side by side, each on its own base), bases, labels, pips, shadows,
planned, not ready, dimmed, selected, hit and destroyed looks, and later the
ranks.


**Terrain in code (Build 18, being tried by the owner).** `landscape.ts` paints
the landscape of the style sample (section 3) with the canvas: a soft ground
computed on a coarse grid, the river as smooth curves, small solids for houses and
walls, trees drawn once per size and stamped. It goes through the same terrain
cache as the classic look; `Map look` in the menu switches between the two. Once
the owner has chosen, the other one is removed.

**Terrain objects as pictures (alternative, not started).** The
hexes, their colors and the river stay drawn in code. A second sheet in the
style of the pieces replaces the simple trees, houses and rubble: 16 small
separate objects (tree clumps, single trees, bushes, houses, broken walls,
rubble, hay bales, fence, crop patch, rocks, reeds, stepping stones),
transparent, same angle and light as the pieces, no ground under them. Code
scatters them near the edges of a hex, since a unit's base covers its middle
and the terrain must stay readable there (more so once terrain gives cover).
They are painted into the cached terrain layer, so panning should cost the same.
Without a sheet, code can draw better trees and houses; that is a smaller step.

## 5. Steps

Each step ends with a playable build.

1. **Quick fix (A)** and a frame-time readout to measure on the owner's phone.
   Built, see 1.1.
2. **Style sample:** one still scene (terrain, river, forest, an outpost, an
   FPV spot, a truck, two enemy units) for approval before the rest is made.
   Made (`tools/art/style-sample`); the owner chose another direction, see 3.
3. **GPU renderer with today's look**, next to the old one behind a switch, so
   speed is compared on the phone with nothing else changed. The old renderer
   goes once the new one is confirmed.
4. **New units:** built in Build 16, ahead of step 3. Then **terrain** touches
   and **effects** (water, smoke, fog) if wanted.
5. **Panels** in the framed brass style.

Targets, measured on the owner's phone on Huge: zoom and pan at 60 frames per
second (worst frame under 33 ms), no full redraw while nothing moves, a new
Huge map ready in under 1 second.

Risks: phones without WebGL (keep a plain fallback or show a message), memory on
the largest custom maps (terrain split into chunks), browser tests that compare
positions (they use the camera interface, which stays).

## 6. Decisions needed

1. Picture source: decided, the owner's image tool.
2. Camera: top-down grid with pieces at a slight angle (recommended) or a fully
   tilted 3D view.
3. Order against the gameplay list (DESIGN.md section 7).
