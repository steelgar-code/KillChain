# KillChain: notes for contributors and agents

KillChain is a turn-based strategy board game for the browser, played on a
hex map: the player places game units, spots enemy units and resolves game
actions with dice rolls against shown hit chances, while a fleet of supply
trucks restocks the player's units.

## Where things are

- `docs/SPEC.md`: the complete current game specification.
- `docs/DESIGN.md`: game rules and decisions. Section 6 (owner decisions)
  supersedes earlier sections where they conflict.
- `docs/ARCHITECTURE.md`: code structure. `docs/ROADMAP.md`: plan and slices.
- `docs/LOCALIZATION.md`: languages (English, Ukrainian), wording and labels.
  Every player-facing text goes into `src/client/i18n`, in every language.
- `docs/UI.md`: the game screen specification (layout, panels, tokens, colors).
- `src/core`, `src/data`: pure deterministic rules engine (no DOM, no
  `Math.random`, no `Date`). `src/sim`: bots and simulator. `src/client`:
  browser client; only `controller.ts` holds the game state, the UI reads
  the player view.

## Commands

- `npm run check`: typecheck, lint and tests. `npm run build`: production build.
- `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run e2e`: browser tests.
- `npm run sim -- --games 300 --bot all --seed 1 --workers 4 --quiet`: simulator.
- `npm run replays:update`: regenerate golden replays after an intended rules change.

## Terminology

Describe the game in board-game terms: "the player", "game units", "enemy
units", "hit chance", "dice roll", "supply". Treat mechanics as abstract game
rules; do not relate them to real-world equipment, tactics or events. Keep
existing code identifiers as they are.
