# Roadmap

Each milestone is built by one or more subagents; the lead agent plans,
reviews, integrates and verifies the gates. Agent choice follows task
difficulty: a **deep-reasoning** agent for rules, AI and balance judgement; an
**implementation** agent for well-specified work (UI, rendering, tooling,
tests); a **light** agent for small mechanical tasks.

| # | Milestone | Agent | Gate to pass |
| --- | --- | --- | --- |
| M1 | Scaffold + deterministic core engine (prototype rules ported, truck logistics, seeded maps, engine API, saves) | Deep reasoning | Unit tests for every rule, golden replays, typecheck + lint clean |
| M2a | Browser client: polished tactical-map renderer, panel UI, input, autosave | Deep reasoning | Full game playable in the browser on the engine API; e2e smoke test |
| M2b | Headless simulator: bots, batch runner, balance report, CI + Pages deploy workflow | Implementation | 500 bot games run without errors; report produced |
| M3a | v1 enemies and AI: scout drone, sapper + mines, escort grouping, lane spread, FPV streak protection | Deep reasoning | Rule tests + simulator still error-free |
| M3b | v1 progression: 10-wave campaign, endless mode, upgrades, decoy, map sizes, seed validation, scenario maps, difficulty | Implementation | Rule tests + simulator still error-free |
| M4a | v1 UX: menus, seeds/sharing, upgrade pick, tutorial, accessibility, keyboard play, undo, zoom | Implementation | e2e tests for menus, tutorial, keyboard play |
| M4b | v1 feel: turn-replay animations, trucks/drones/effects, synthesized sound | Implementation | Visual check, reduced-motion respected, no test regressions |
| M5 | Balance tuning with the simulator | Deep reasoning | Balanced bot 40–55 % win rate, no strategy over 60 %, turns per wave 10–16 |
| M6 | QA, code review, documentation pass, release | Implementation + deep-reasoning review | All gates green, deployed to Pages |

## Iterations after the first playtest

The owner reviews a playable build after every short slice (GitHub Pages
deploys every push to the work branch).

| Slice | Content | Status |
| --- | --- | --- |
| 1 | 10-wave campaign, scouts, sappers and mines in the client | Done |
| 2 | Playtest changes: fixed income (no villages), unit-first strikes, UAV orders next turn | Done |
| 2b | Timed deployment: orders in planning, units travel, pack up and dig in (DESIGN 6.6, 5.35); engine, bots and minimal client support | Done |
| 3 | UI redesign: draft D agreed, restyled per the owner's v2 visual spec; spec in docs/UI.md | Mockup restyle next |
| 4 | Implement the game screen per docs/UI.md, including the deployment orders from 2b | After 2b |
| 5 | Wave progression (DESIGN 6.8), feed and log filter, Orders rail, UAV last-turn and recharge states, area cleared card | Done (Build 6) |
| 6 | Pick a recon wing by tapping a hex it observes; one target panel; auto-order UAV; notices | Done (Build 7) |
| 7a | DESIGN 6.11: pause before the Area cleared card, no UAV orders on the last turn, revealed outposts cannot hold fire (a moved one hides again), outposts 2 HP, harder waves 1 and 2 | Done (Build 8) |
| 7b | DESIGN 6.12: enemy units hit outposts 65% of the time, no sappers for now | Done (Build 9) |
| 7c | Rest of DESIGN 6.10 and 6.14: auto-order at End turn, hidden and firing outpost looks, Hold fire on by default, surprise attack, infantry attacking nearby units, support units (AA, EW, scouts) that follow infantry or armor and do not keep a wave going, wreck marks, map sizes | Done (Build 10) |
| M | UAV missions and a clearer select-location mode (DESIGN.md 6.15) | Done (Build 12) |
| A | Turn playback and strike animations (DESIGN.md section 7, item 10) | Done (Builds 13 and 14) |
| 7d | Finding chances and cover per terrain (DESIGN.md 6.23), FPV scouting (6.24), on the branch `claude/fpv-scouting-and-cover` | Done (Build 29); searched areas out of the fog, lighter UAV routes, area and terrain of a placed unit (6.25) in Build 30, terrain effects as lines with icons and at most one armor per hex (6.26) in Build 31, both after the owner's playtests |
| 7e | Other candidates in DESIGN.md section 7, each confirmed by the owner first | Not started |
| G | Faster map rendering and polished graphics (docs/RENDERING.md): quick zoom fix, style sample, GPU renderer, new art | Quick zoom fix done (Build 11); the owner's drawn pieces are in the game (Build 16); the new map engine for big maps after the owner's approval |
| 8 | Balance pass (balanced bot at 52% of 200 quick games after 7a, but 31 of the losses are in waves 1 and 2, and wave 3 is easier than wave 2), full e2e run | After the weekly usage reset |
| L1–L3 | Localization, Ukrainian first (docs/LOCALIZATION.md): all text in one place (Build 25), Ukrainian with its own font and a language switch (Build 26); the owner's review of the wording is open | Now |
| T1 | Auto-strike and end the turn; UAVs start a wave by hand (DESIGN.md 6.22) | Done (Build 28) |
| 7e | A wing follows an enemy unit (DESIGN.md 6.27), round auto-strike button, terrain wording, on the branch `claude/fpv-scouting-and-cover` | Done (Build 32) |
| P1 | Installable app with offline play and one question on Android (DESIGN.md 6.28), on the branch `claude/fpv-scouting-and-cover` | Done (Build 33) |
| D1 | Difficulty levels, 15 waves on Hard with escorted armor, Survival mode (DESIGN.md 6.29), on the branch `claude/fpv-scouting-and-cover`; balance runs still open | Done (Build 34) |
| E1 | March far from the base and three attack plans with an intel hint (DESIGN.md 6.30), on the branch `claude/fpv-scouting-and-cover` | Done (Build 35) |
| O1 | Buying and moving game units during a wave (DESIGN.md 6.31), on the branch `claude/fpv-scouting-and-cover` | Done (Build 36) |
| X1 | Unit experience: four ranks and landing accidents (DESIGN.md 6.32), on the branch `claude/fpv-scouting-and-cover`; makes the start harder, balance runs still open; FPV spots also learn on quiet turns | Done (Builds 37, 38) |
| T2 | Two wings that share a route and take turns (DESIGN.md 7.4) | Proposed, waits for the owner |
| Later | Combat changes after the owner discussion (outposts and enemy units exchanging fire), crowded unit markers near the warehouse, sound, tutorial, a menu for seeds; backlog in DESIGN.md section 7 | Planned |

Status is tracked in the commit history; this table is updated when a
slice lands.
