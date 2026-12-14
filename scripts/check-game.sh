#!/bin/sh
# Rebuild game/generated/ from the pinned bitburner-src checkout and fail if it differs from what is
# committed. Needs vendor/bitburner-src (npm run fetch-game) or a path as the first argument.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=${1:-${BITBURNER_SRC:-$ROOT/vendor/bitburner-src}}
cd "$ROOT"
node scripts/build-game.mjs --src "$SRC" > /dev/null
if ! git diff --exit-code --stat -- game/generated; then
  echo "check-game: game/generated/ differs from a fresh build. Run npm run build:game and commit the result." >&2
  exit 1
fi
echo "check-game: game/generated/ matches a fresh build of $(git -C "$SRC" rev-parse --short=9 HEAD)"
