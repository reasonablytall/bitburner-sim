# bitburner-sim

Run your [Bitburner](https://github.com/bitburner-official/bitburner-src) scripts against a
deterministic, time-accelerated simulation of the game. A day of game time takes a few seconds, and
two versions of a script can be compared on identical random rolls. Only **gangs** are simulated
so far.

```sh
git clone <this repo> bitburner-sim && cd bitburner-sim && npm install && node bin/bitburner-sim.js gang run examples/warfare-gang.js
```

![HTML report](docs/report.png)

![CLI output](docs/cli.png)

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

# Script arguments go after --
bitburner-sim gang run dist/gang.js -- --aggressive 5
```

Every run writes an HTML report, the script's log and a time series to your temp folder and prints
their paths. Run `bitburner-sim --help` for every option.

### Scenarios

Runs start from a fresh gang: Slum Snakes in BitNode 2, no members, $1b. Pipe JSON on stdin to
change any part of that; anything left out keeps the fresh value:

```sh
echo '{"faction":"NiteSec","player":{"money":0}}' | bitburner-sim gang run dist/gang.js
bitburner-sim gang run dist/gang.js < mid-run.json
```

The full shape, with every field, is the `Scenario` type in
[src/sim/scenario.ts](src/sim/scenario.ts).

### What the script can call

Everything in `ns.gang` and `ns.formulas.gang` is the game's own code, and the basics around it work
as in the game: `sleep`/`asleep`, `print`/`tprint` and the log controls, `ns.format`, `args`,
`exit`/`atExit`, `getScriptName`, `getHostname`, `getPlayer`, `getServerMoneyAvailable("home")`,
`fileExists("Formulas.exe")` and `ns.ui` (ignored). Don't:

- call any other `ns` function (hacking, servers, `run`, `singularity`, ...). It throws
  `NotSimulated`; `--lenient` makes it warn and return `undefined` instead.
- loop without an `await`. Game time only moves while the script waits, so the run fails after
  `--hang-timeout` (10s by default).
- rely on `getPlayer()` fields other than money and karma, which are placeholders.

### Determinism

The same script, scenario and seed always give the same results. Inside the script, `Math.random`
is seeded (on its own stream, so it never shifts the game's rolls), and `Date`, `performance.now`
and timers run on game time. The only things that vary between runs are the script thread timings,
which are real CPU time.

## How it works

The gang code (`src/Gang/*` and its helpers) is bundled straight from a pinned bitburner-src commit,
so the formulas, tasks, equipment, territory and clashes are the game's own. The few game systems
it imports that aren't simulated (the player, factions, dialogs, save/load) are replaced with small
stubs in `game/stubs/`. A virtual clock then jumps from one gang update to the next, with the script
running in a `node:vm` sandbox. `npm run fidelity` checks the bundle against the full game, tick for
tick.

## Development

`npm install && npm link && npm run watch`, then run `bitburner-sim` from anywhere; `npm test` runs
the tests.

## AI disclosure

This project was designed and written with substantial help from an AI coding
assistant (Claude, by Anthropic). The design, the code, the tests and this
README were largely produced by the assistant, then reviewed and directed by the
maintainer. The simulated game logic itself is not AI-written: it is Bitburner's
own source, compiled unchanged (see NOTICE). Please report anything that behaves
differently from the real game.

## License

The harness is MIT licensed (see `LICENSE`). `game/generated/game.js` contains code compiled from
Bitburner, which is licensed under Apache 2.0 with the Commons Clause (see `NOTICE`).
