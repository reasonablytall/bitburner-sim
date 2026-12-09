# bitburner-sim

Run your [Bitburner](https://github.com/bitburner-official/bitburner-src) scripts against a
deterministic, time-accelerated simulation of the game, and get numbers back. Use it to see how a
strategy performs over a day of game time in a few seconds, or to compare two versions of a script
on identical random rolls.

Only **gangs** are simulated so far. Hacking and other mechanics are planned.

```
$ bitburner-sim gang run examples/warfare-gang.js --duration 24h

bitburner-sim · game 3.1.0 (4fc57dde1) · scenario fresh · seed 1 · territory tick phase 89
script examples/warfare-gang.js (sha 9cdbd46) · simulated 24h00m in 7.6s

                      final         milestones
members               12            12 @ 6h36m
respect               808.63m       +150.15k/s at end
territory             76.8%         25% @ 17h37m · 50% @ 21h11m · 75% @ 23h49m · 100% not reached
power                 27.72k        warfare on @ 10h49m
gang income           $19.97t       $3.76b/s at end
equipment spent       $348.69b
money at end          $19.62t
faction rep           14.82m
wanted penalty        avg -11.01%   worst -99.97% · over 10% for 3h06m
deaths / ascensions   0 / 71
clashes won / lost    3,772 / 809

script wakes    43,201
thread held     7184.2ms total, including ns calls (94.5% of wall time)
per wake        mean 0.166ms · p50 0.149 · p95 0.386 · p99 0.564
longest hold    7.87ms at game time 6h30m
holds > 200ms   0

API calls: gang.getEquipmentCost 4,720,870 · getPlayer 4,720,870 · ...
Not simulated: none
```

## Install

Requires Node 20 or later.

```sh
git clone <this repo> bitburner-sim
cd bitburner-sim
npm install          # also builds dist/
npm link             # optional: puts `bitburner-sim` on your PATH
```

Without `npm link`, run it as `node /path/to/bitburner-sim/bin/bitburner-sim.js ...`.

## Usage

```sh
# Run a script for 24 game hours from a fresh gang
bitburner-sim gang run dist/gang.js --duration 24h

# TypeScript works directly. --root is what "/lib/util.js"-style imports resolve against
bitburner-sim gang run src/gang.ts --root src

# Stop as soon as a goal is reached
bitburner-sim gang run dist/gang.js --duration 3d --until territory>=1

# 20 seeds in parallel, reported as median and p10/p90
bitburner-sim gang run dist/gang.js --seeds 20

# Compare two scripts on the same seeds
bitburner-sim gang compare dist/gang-old.js dist/gang.js --seeds 20

# Keep the script's log and a time series for plotting
bitburner-sim gang run dist/gang.js --log out/gang.log --trace out/gang.csv --trace-interval 5m

# Full results as JSON
bitburner-sim gang run dist/gang.js --json out/result.json

# Script arguments go after --
bitburner-sim gang run dist/gang.js -- --aggressive 5
```

Run `bitburner-sim --help` for every option.

### Report

Every run also writes a self-contained HTML report to your temp folder (`$TMPDIR/bitburner-sim/`)
and prints its path at the end. `--open` opens it when the run finishes. The report contains:

- the text summary, led by three key times: 12 members, lowest clash win chance above 50%, and
  100% territory
- charts over game time: respect, wanted level penalty, wanted level, territory, power, gang
  income, money, faction reputation, members and the lowest clash win chance
- what members are doing: how many are on each task over time (stacked), total member-time per
  task, and a timeline row per member coloured by their main task. Tasks are counted at every gang
  update, so short switches such as one-tick Territory Warfare for power are included
- tasks too hard for the member: time spent on a task that pays respect or money while the
  game's gain formulas pay that member nothing for it (their stats are below the task's
  difficulty), over time and totalled by task and by member. The summary and the live view report
  it too, and the live view warns when it starts, then again after 1h, 2h, 4h… per task
- each member's ascension multipliers for every stat, once excluding and once including
  equipment and augmentations, then each member's skill levels
- a PDF and CDF of how long the script held the thread on each wake, to the microsecond

With `--seeds`, the lines are medians with p10–p90 bands. With `compare`, both scripts are drawn
on the same charts. Hover a chart to read values.

The charts don't use a chart library. `src/report/client.js` draws every line pixel by pixel into
a canvas at device resolution (Bresenham), so lines are exactly 1px wide with no anti-aliasing.
The colours are Bitburner's default theme.

### Live progress

While a run is going, a status block redraws in place on stderr:

```
bitburner-sim gang run examples/warfare-gang.js · scenario fresh · seed 1
██████████████████████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░ 57.1%
game time 13h42m / 24h00m   speed 8,610x   wall 5.7s
members 12 / 12   deaths 0   warfare on   min clash win 55.7%
respect        9.93m (+1.18k/s)          ▁▁▁▁▁▁▁▁▃▃▄▅▆▆▆▇▇▇▇▇▇▇▇▇▇███████████████
wanted penalty -0.89%                    ▄▄▄███▇▇▂▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁
territory      15.8%                     ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▂▂▃▆▆▇▇▇█
power          123.66                    ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▃▅▅▆▆▆▇▇▇▇████▇▇▇▇▇▇▇
gang income    $8.16m/s                  ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▂▂▃▃▃▄▄▅▅▅▅▆▆▆▇▇████
money          $77.13b   faction rep 228.99k
script    24,664 wakes · busy 5.5s (95.2% of wall) · max 3.9ms @ 4h36m · ● in script 0ms
```

Sparklines show each stat from the start of the run up to now (respect, power and income on a log
scale). `ns.tprint` output, member deaths and warnings print above the block with their game time. With several
seeds you get one line per run. When stderr isn't a terminal, a progress line prints every 10%.
`--no-live` turns this off.

### Script thread stats

Bitburner runs scripts on the same thread as the game. The harness measures every stretch of time
your script holds the thread: from the moment it's woken (by `nextUpdate`, `sleep` or a timer)
until it's waiting again. This includes the time spent inside `ns` calls, as in the game.

- **script wakes**: how many times the script was resumed.
- **thread held**: total real time spent in your code, including the `ns` calls it makes, and its
  share of the run's wall time. The rest is the simulator itself, which is cheap, so a script that
  makes many `ns` calls per update will show a share close to 100%. The game's own `ns` wrapper does
  more work per call (RAM checks, logging), so treat these times as a lower bound for the real game.
- **per wake**: mean and percentiles of each hold.
- **longest hold**: the worst one, and when it happened in game time.
- **holds > 200ms**: holds longer than one game cycle. In the real game, each of these delays the
  game by at least one cycle.

These are real wall-clock measurements, so they vary a little between runs and machines. Everything
else is deterministic. A script that never yields (a loop with no `await`) is stopped after
`--hang-timeout` (default 10s) and the run fails.

### Scenarios

A scenario is the starting state. `bitburner-sim gang scenarios` lists the presets:

| preset          | what it is                                                       |
| --------------- | ---------------------------------------------------------------- |
| `fresh`         | New Slum Snakes gang in BitNode 2, no members, $1b, no other income (default) |
| `fresh-broke`   | Same, with $0                                                    |
| `fresh-income`  | Same, plus $1m/s from outside the gang                           |
| `fresh-nitesec` | New NiteSec hacking gang                                         |

For anything else, write a JSON file. Leave out any field to keep the `fresh` value:

```json
{
  "name": "mid-run",
  "faction": "Slum Snakes",
  "bitnode": { "n": 2, "level": 1 },
  "player": { "money": 5e10, "incomePerSec": 2e6, "factionFavor": 50, "factionRepMult": 1.2, "formulas": true },
  "gang": {
    "respect": 1e6,
    "wanted": 1,
    "bonusTimeMs": 0,
    "members": [{ "name": "a", "task": "Train Combat", "str_exp": 5e4, "str_asc_points": 2e4 }]
  }
}
```

`gang.territoryTickPhase` (0-99) is how many game cycles have already counted toward the next
territory and power update when the run starts. That update happens every 100 cycles (20s). In a
real game the phase is arbitrary relative to when your script starts, so by default each seed picks
one at random; set it to pin it. The run header prints the phase that was used.

The wanted level penalty is reported the way the game's UI shows it: the share of respect and money
gains lost to wanted level, so `-0.01%` means almost nothing is lost.

`incomePerSec` is flat income from everything that isn't the gang (hacking etc.). It matters because
gang scripts usually spend `getPlayer().money` on equipment. `bitnode.gangSoftcap` overrides that
multiplier directly.

To start from where your real game is, export your save (Options › Export game) and run:

```sh
bitburner-sim gang scenario --from-save bitburnerSave.json.gz -o my-gang.json
bitburner-sim gang run dist/gang.js --scenario my-gang.json
```

### What the script can call

| API | Behaviour |
| --- | --- |
| `ns.gang.*` | The game's own implementation (every function) |
| `ns.formulas.gang.*` | The game's formulas (needs `formulas: true` in the scenario, the default) |
| `ns.sleep`, `ns.asleep` | Virtual time, with the game's concurrency check |
| `ns.getPlayer()`, `ns.getServerMoneyAvailable("home")` | Money and karma are real. Other fields are placeholders |
| `ns.print`, `printf`, `tprint`, `tprintf`, `disableLog`, `enableLog`, `isLogEnabled`, `clearLog`, `getScriptLogs` | Logging, with game-time timestamps in `--log` |
| `ns.format.*`, `ns.args`, `ns.exit`, `ns.atExit`, `ns.getScriptName`, `ns.getHostname`, `ns.fileExists("Formulas.exe")` | As in the game |
| `ns.ui.*` | Accepted and ignored |
| anything else | Throws `NotSimulated`. Use `--lenient` to warn and return `undefined` instead |

Inside the script, `Math.random`, `Date`, `performance.now`, `setTimeout` and `setInterval` all run
on the simulation's clock and seed. `React` is a stub that renders nothing.

### Determinism

The same script, scenario and seed give the same game results on every run.
`--jobs` doesn't matter either: each seed runs in its own worker. What the script sees:

| Inside the script | Behaviour |
| --- | --- |
| `Math.random()` | Seeded from `--seed`, on a stream of its own. The game's rolls come from a separate stream, so drawing more or fewer numbers in the script doesn't shift the game's rolls |
| `Date.now()`, `new Date()` | Game time, starting at 2026-01-01T00:00:00Z. `new Date(...)` with arguments is an ordinary date |
| `performance.now()` | Game milliseconds since the run started |
| `setTimeout`, `setInterval`, `ns.sleep`, `ns.asleep` | Fire at game times, in order. CPU time spent in the script never moves the clock: a busy loop sees `Date.now()` stand still |
| `crypto`, `process`, `require`, `fetch`, `setImmediate` | Not defined. There is no real-time clock or randomness source to reach for |

Things that can still make a script behave differently between runs:

- **Formatting a date for display.** `toString()`, `toLocaleString()` and `Intl` use the machine's
  time zone and locale. Use `toISOString()`, or the game-time numbers directly, for anything the
  script makes decisions on.
- **Garbage collection.** `WeakRef` and `FinalizationRegistry` callbacks depend on when the
  collector runs, which isn't deterministic.
- **Changing the script.** Any change to what the script does or when it does it can change the
  game's outcome, as in the real game. The separate random stream only means the script's own
  `Math.random()` use doesn't reshuffle the game's dice.
- **The hang watchdog.** `--hang-timeout` is measured in real time, so a script that is slow on a
  slow machine can be stopped on one machine and not another.

The script thread stats (holds, PDF and CDF) are real CPU time and vary from run to run by design.
Nothing else in the results depends on them.

## How it works

- **Real game code.** `scripts/build-game.mjs` compiles the gang code (`src/Gang/*`,
  `NetscriptFunctions/Gang.ts`, the BitNode multipliers and a few helpers, 39 files in all) from a
  pinned bitburner-src commit into `game/generated/game.js`. A few of its imports (the global
  Player, factions, dialog boxes, save/load plumbing) are redirected to small stand-ins in
  `game/stubs/`. The formulas, tasks, equipment, territory and clash logic are the game's, unchanged.
- **Virtual clock.** The game runs in 200ms cycles, processes the gang every 10 cycles (2s), and
  updates territory and power every 100 cycles. The simulator jumps straight from one event to the
  next (a gang update, or a timer your script is waiting on), so a day of game time takes seconds.
  Your script's own CPU time doesn't advance game time; the thread stats above report it instead.
- **Determinism.** Every `Math.random()` in the game code draws from a seeded generator, and your
  script gets a separate seeded stream. Two scripts compared on the same seed face the same NPC
  gangs. See [Determinism](#determinism) for what the script sees.
- **Isolation.** Each run happens in its own worker thread, with the script inside a `node:vm`
  context. Runs share a buffer of live stats with the CLI, which draws progress from it and
  watches for scripts that hang.

### Fidelity check

`npm run fidelity` boots the complete game in bitburner-src's own Jest environment and runs a
scripted 5,000-tick gang scenario against it. The scenario covers recruiting, all task types,
equipment, ascension, territory warfare, bonus time and member deaths. It runs the same scenario
against the generated bundle and requires every snapshot to match exactly. It needs a full
bitburner-src checkout with `npm ci` already run:

```sh
npm run fetch-game                     # clones the pinned commit into vendor/bitburner-src
(cd vendor/bitburner-src && npm ci)
npm run fidelity
```

### Updating to a new game version

Edit `game/game.lock.json`, then run `npm run fetch-game`, `npm run build:game` and
`npm run fidelity`. If the game's gang code starts importing something new, the build lists every
game file it pulled in, which shows where a new stub is needed.

## Development

```sh
npm install
npm test            # builds, then runs the CLI test suite
npm run typecheck
```

## AI disclosure

This project was designed and written with substantial help from an AI coding assistant (Claude, by
Anthropic). The design, the code, the tests and this README were largely produced by the assistant,
then reviewed and directed by the maintainer. The simulated game logic itself is not AI-written: it
is Bitburner's own source, compiled unchanged (see NOTICE). The fidelity check above is what keeps
the stand-ins honest. Please report anything that behaves differently from the real game.

## License

The harness is MIT licensed (see `LICENSE`). `game/generated/game.js` contains code compiled from
Bitburner, which is licensed under Apache 2.0 with the Commons Clause (see `NOTICE`).
