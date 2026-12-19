# Roadmap

Each milestone is built by one or more subagents; the lead agent plans,
reviews, integrates and verifies the gates. Model choice follows task
difficulty: **Opus** for rules, AI and balance judgement; **Sonnet** for
well-specified implementation (UI, rendering, tooling, tests); **Haiku** for
small mechanical tasks.

| # | Milestone | Owner model | Gate to pass |
| --- | --- | --- | --- |
| M1 | Scaffold + deterministic core engine (prototype rules ported, truck logistics, seeded maps, engine API, saves) | Opus | Unit tests for every rule, golden replays, typecheck + lint clean |
| M2a | Browser client: polished tactical-map renderer, panel UI, input, autosave | Sonnet | Full game playable in the browser on the engine API; e2e smoke test |
| M2b | Headless simulator: bots, batch runner, balance report, CI + Pages deploy workflow | Sonnet | 500 bot games run without errors; report produced |
| M3a | v1 enemies and AI: scout drone, sapper + mines, escort grouping, lane spread, FPV streak protection | Opus | Rule tests + simulator still error-free |
| M3b | v1 progression: 10-wave campaign, endless mode, upgrades, decoy, map sizes, seed validation, scenario maps, difficulty | Sonnet | Rule tests + simulator still error-free |
| M4a | v1 UX: menus, seeds/sharing, upgrade pick, tutorial, accessibility, keyboard play, undo, zoom | Sonnet | e2e tests for menus, tutorial, keyboard play |
| M4b | v1 feel: turn-replay animations, trucks/drones/effects, synthesized sound | Sonnet | Visual check, reduced-motion respected, no test regressions |
| M5 | Balance tuning with the simulator | Opus | Balanced bot 40–55 % win rate, no strategy over 60 %, turns per wave 10–16 |
| M6 | QA, code review, documentation pass, release | Sonnet + Opus review | All gates green, deployed to Pages |

Status is tracked in the pull requests / commit history; this table is
updated when a milestone lands.
