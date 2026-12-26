# Kill Chain simulator

A headless simulator that plays many games with bots and reports balance
metrics. It is the main tool of the balance milestone: change a number in
`src/data`, run the simulator, read what moved.

The simulator imports the engine directly (`src/core/index.ts`) and runs in
plain Node 22 through type stripping: no build step, no extra dependencies.

## Running it

```sh
npm run sim -- --games 1000 --bot balanced --seed 1 --workers 4 \
  --out reports/sim.json --md reports/sim.md
```

| Flag | Meaning |
| --- | --- |
| `--games <n>` | Games per strategy (default 100). |
| `--bot <ids\|all>` | Comma-separated strategy ids, or `all` (default). |
| `--seed <text>` | Run seed. Game `i` is seeded `<seed>-<i>`, the same for every strategy, so strategies are compared on the same maps and waves. Default `1`. |
| `--mode <id>` | Difficulty: `easy`, `normal` (default) or `hard`. Survival has no end to win, so it is not offered. |
| `--workers <n>` | Worker threads (default: CPU count; `1` runs in-process). |
| `--out <file>` / `--md <file>` | Write the JSON / Markdown report (folders are created). |
| `--gate-bot <id>` | Strategy the gates apply to (default `balanced`). |
| `--min-win-rate <x>` / `--max-win-rate <x>` | Fail (exit 1) if the gate bot's win rate is below / above `x` (0 to 1). Off by default. |
| `--quiet` | No console summary. |

Exit codes: `0` ok; `1` a game threw or hit a guard, or a gate failed; `2` bad
arguments. Reports go to `reports/`, which is git-ignored. A committed sample
is in [`docs/reports/baseline-m2.md`](reports/baseline-m2.md).

**Determinism.** The same flags give the same report; only the `timing` block
differs. Worker count does not matter: jobs are independent batches, and
records are sorted before aggregation.

**Errors.** Any exception inside a game (an engine bug, a bot choosing an
illegal action) is caught and recorded with the game seed, the bot and the
action index; the run continues and the CLI exits 1. Guards turn endless games
into the same kind of error: more than 6000 actions in a game, a wave longer
than 80 turns, or more than 150 actions in one turn (`DEFAULT_GUARDS` in
`src/sim/play.ts`). Errored games are excluded from every rate.

## Modules

| File | Role |
| --- | --- |
| `src/sim/bots/types.ts` | `Bot`, `BotInput`, seeded random helpers. |
| `src/sim/bots/geometry.ts` | Map analysis from the view: distances, approach paths and heat, expected enemy front. |
| `src/sim/bots/heuristic.ts` | The parametrised heuristic player and the four `Strategy` weight sets. |
| `src/sim/bots/random.ts` | `random` and `passive`; also the fuzz tests' random policy. |
| `src/sim/bots/index.ts` | Registry (`BOTS`, `BOT_IDS`). |
| `src/sim/record.ts` | `GameRecorder`: folds engine events into one `GameRecord` per game. |
| `src/sim/play.ts` | Plays one game with guards; never throws. |
| `src/sim/report.ts` | Pure metric maths, Markdown, gates. |
| `src/sim/run.ts`, `worker.ts` | Job planning and the worker-thread pool. |
| `src/sim/cli.ts` | The command line. |

## Fair play

A bot never sees the `GameState`. `Bot.decide` receives `{ view, legal,
events }`: the player's `view(state)`, `legalActions(state)` and the
player-visible events (`visibleEvents`) of the previous action. So bots know
what a human could read from the screen, and nothing else. This is enforced
three ways: by the interface; by an ESLint rule (`src/sim/bots/**` may import
only `core/index.ts`, and not `GameState`, `view`, `apply`, `BASE_RULES`...);
and by tests (`tests/sim-bots.test.ts`: an import scan, and a test that a bot's
decisions are unchanged when only hidden state, such as undetected enemies,
the spawn queue and the RNG, is altered). Bots break ties with a seeded
generator derived from the game seed, so they are deterministic.

The simulator itself reads the engine's full event list: it measures the game,
it does not play it.

## Strategies

| Id | Idea |
| --- | --- |
| `balanced` | Mix of about 45% outposts, 40% FPV spots, 15% recon wings; at least one of each; up to 2 wings. |
| `outpost-heavy` | 60% outposts (up to 12), few FPV spots, one wing; no hold fire. |
| `fpv-heavy` | 60% FPV spots (up to 10), 3+ trucks, lower strike threshold. |
| `recon-heavy` | Two wings first, up to 3 (40% of the mix); re-tasks UAVs more eagerly. |
| `random` | Uniformly random legal actions, with some bias to build and strike. The baseline. |
| `passive` | Builds nothing; starts waves and ends turns. The floor. |

The four heuristic strategies share one decision procedure
(`src/sim/bots/heuristic.ts`) and differ only in the `Strategy` weights:
`shares`, `minimum`, `maximum` (unit mix), `reserve`, `fleetBase` and
`fpvPerExtraTruck`, `strikeThreshold`, `band` (preferred distance from the
warehouse per unit kind), `shield`, `minLaunchScore`, `holdFire`,
`retaskGain`. Add a strategy by adding an entry to `STRATEGIES`.

**Planning.** (1) Drop FPV spots no truck can reach (the view's `reachable`
flag): a planned one is cancelled for a full refund, a deployed one is
ordered back to base (DESIGN.md 6.6). (2) Order a replacement for a lost UAV.
(3) Buy the unit kind that is furthest below its share of the mix (after the
per-kind minimums), order it to the best-scoring legal hex, and repeat while
supply allows; placement scores count every unit where its order puts it.
(4) Plan the UAV launches for turn 1 (orders given in planning are carried
out when the wave starts; only ready wings without a move order can fly),
then start the wave. New units drive out and dig in during the first turns. Trucks are bought during the wave, from income
that would otherwise be lost at the supply cap.
Placement scores: outposts go where predicted enemy paths (foot-cost shortest
paths from the sectors named by the intel, with a small weight on the other
sectors and on the enemy-memory overlay) pass, 3 to 6 hexes from the warehouse,
spread apart, and next to FPV spots and recon wings to pin raiders there; FPV
spots cover as much approach as possible within range 4 not already covered,
stay next to the warehouse (every path ends there), off the path itself, and
must be reachable by truck; recon wings sit behind the line.

**Wave.** Each decision takes the first applicable rule: (1) **strike** the
visible enemy with the best value, `hit chance x threat / hit points`, where
threat counts the enemy kind (AA near a flying UAV, EW, raiders near FPV spots,
recon wings or trucks), proximity to the warehouse (scaled by hits left) and
whether it is the last hit; enemies within 4 hexes of the warehouse are always
struck; the spot with the most drones fires. (2) **UAVs**: UAV orders are
carried out at the start of the enemy turn and the new area is first seen on
the next turn (DESIGN.md 6.3), so the bot plans a launch or re-task to the
loiter centre with the best score for the next turn: expected enemy front
(path position that infantry would have reached by then), last-seen markers,
terrain detection chance, preferably within FPV range and not already covered
by outposts or another UAV's planned area; centres within 3 hexes of a
detected or last-seen AA team are almost forbidden (UAVs are ordered away at
once). A planned order is replaced only when a target beats it by
`retaskGain`, and cancelled when staying put became better; a lost UAV is
re-ordered when supply allows. (3) **Trucks**: buy one when the fleet is below
its target or requests queue up behind busy trucks. (4) **Priority** on FPV
spots with at most 1 drone near the action and on wings waiting for a UAV.
(5) **Hold fire** on unrevealed outposts while armor is within 4 hexes (it
would reveal them; armor hunts revealed outposts). (6) End the turn.

## Metrics

All are computed from engine events and stats (`GameRecorder`), never by
re-implementing rules. "Per game" averages are over games that did not error.

| Metric | Definition |
| --- | --- |
| Win rate, 95% CI | Victories / games; Wilson score interval. |
| Wave reached | Defeats per wave (the wave in which the game ended); victories counted separately. |
| Turns per wave | Mean turn count at which each wave ended, over games that played it. Spec target: 10 to 16. |
| Warehouse hits per wave | `warehouseHit` events per wave, averaged over games that played the wave. The warehouse has 3 hits for the whole game. |
| Supply wasted | `stats.supplyWasted`: supply lost at the cap. |
| Drones fired, dud share | `stats.strikes`; `stats.duds / stats.strikes`. |
| Kill share | `enemyKilled` events by `fpv` or `outpost`. |
| Unit losses | `unitOverrun` by unit kind plus `outpostDestroyed`; trucks from `truckOverrun` and `truckAmbushed`. |
| Trucks | `truckDelivered`, `truckAmbushed`, `truckOverrun`, `truckBought` per game. |
| UAVs lost | `uavDown` and `uavCrashed` events (AA fire and landing accidents). |
| Kill heat map | `enemyKilled` hexes per wave, summed over games. Maps are generated per seed, so the picture blends many maps; the warehouse is always on the bottom row. |
| Kill-zone movement | Per wave: centroid of kills, its distance from the previous wave's, and the cosine similarity of the two kill distributions (1 = same zones). The enemy-memory mechanic should push similarity down in later waves; the baseline shows it barely does against these bots. |

## Reading a report

Start with the summary table: win rate with its interval (a difference smaller
than the intervals is noise; use more games or look at paired seeds). Then
"Wave reached" shows where a strategy dies. The healthy shape from the spec:
no strategy above 60% while `balanced` is at 40% to 55%. Turns per wave tell
whether the pace is right; warehouse hits per wave show whether leaks are early
or late. Supply wasted at the cap says whether income outruns what can be spent
(supply can only be spent on units in planning, on drones through trucks and
on trucks). Kill share and losses show which unit carries the defence and what
the enemy kills. The heat map and the kill-zone table show whether fights move
between waves. Errors, if any, are listed first.

Bots are heuristics: a result is "what this bot does", not what is possible.
Compare strategies and builds against each other and across rule changes with
the same seed; do not read absolute win rates as human win rates.

## CI

`.github/workflows/ci.yml` runs on every push and pull request: `npm ci`,
typecheck, lint, tests, build, then a smoke run
(`npm run sim -- --games 200 --bot all --seed ci --workers 4`). Any error fails
the job; the win-rate gates are off until the balance milestone enables them
(for example `--min-win-rate 0.3 --max-win-rate 0.65` for `balanced`, the
original spec's gate). The Markdown report is appended to the job summary and
uploaded as the `sim-report` artifact (with the JSON). `pages.yml` deploys
`dist/` to GitHub Pages on pushes to `main`.
