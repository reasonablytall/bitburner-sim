#!/bin/sh
# Pack the package as npm would publish it, install the tarball into an empty project and run the
# installed CLI. Catches files missing from "files" in package.json and a bin that only works in the repo.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT INT TERM

cd "$ROOT"
TARBALL=$(npm pack --silent --pack-destination "$WORK" | tail -n 1)
echo "smoke: packed $TARBALL"

cd "$WORK"
npm init -y > /dev/null
npm install --no-audit --no-fund --silent "./$TARBALL"
BIN="$WORK/node_modules/.bin/bitburner-sim"

"$BIN" --help < /dev/null > /dev/null
EXAMPLE="$WORK/node_modules/bitburner-sim/examples/warfare-gang.js"
"$BIN" gang "$EXAMPLE" --duration 2h --json "$WORK/result.json" < /dev/null > /dev/null
node -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).runs[0].result;
  if (r.simulatedMs !== 2 * 3600_000) throw new Error("unexpected simulatedMs " + r.simulatedMs);
' "$WORK/result.json"
echo "smoke: installed CLI ran $EXAMPLE for 2h of game time"
