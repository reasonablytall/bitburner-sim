#!/bin/sh
# Fidelity check: run the same seeded gang scenario in bitburner-src's real, fully booted game (its own
# Jest environment) and in our stubbed bundle (game/generated/game.js), then require identical snapshots.
#
# Usage: sh scripts/fidelity.sh [path/to/bitburner-src]    (or BITBURNER_SRC=...; default vendor/bitburner-src)
# The checkout must have node_modules installed (npm ci). Only a temporary test directory is added to it,
# and it is removed again on exit.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=${1:-${BITBURNER_SRC:-$ROOT/vendor/bitburner-src}}
SRC=$(cd "$SRC" && pwd)
OUT=${FIDELITY_OUT_DIR:-$ROOT/out/fidelity}
DEST="$SRC/test/jest/bitburner-sim-fidelity"

if [ ! -d "$SRC/node_modules" ]; then
  echo "fidelity: $SRC has no node_modules; run 'npm ci' there first." >&2
  exit 2
fi

LOCK=$(node -p "require('$ROOT/game/game.lock.json').commit")
HEAD=$(git -C "$SRC" rev-parse --short=9 HEAD)
case "$HEAD" in
  "$LOCK"*) ;;
  *) echo "fidelity: warning: $SRC is at $HEAD but game.lock.json pins $LOCK" >&2 ;;
esac

mkdir -p "$OUT"
rm -f "$OUT/real.json" "$OUT/bundle.json"

cleanup() { rm -rf "$DEST"; }
trap cleanup EXIT INT TERM
mkdir -p "$DEST"
cp "$ROOT/fidelity/real-side.jest.ts" "$DEST/fidelity.test.ts"
cp "$ROOT/fidelity/actions.mjs" "$DEST/actions.js"

echo "fidelity: building bundle"
node "$ROOT/scripts/build-game.mjs" --src "$SRC" > /dev/null

echo "fidelity: real game (bitburner-src jest) ..."
(cd "$SRC" && BBSIM_FIDELITY_OUT="$OUT/real.json" npx jest --ci --runInBand "test/jest/bitburner-sim-fidelity/")

echo "fidelity: bundle ..."
node "$ROOT/fidelity/bundle-side.mjs" "$OUT/bundle.json"

node "$ROOT/fidelity/compare.mjs" "$OUT/real.json" "$OUT/bundle.json"
