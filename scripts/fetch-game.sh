#!/bin/sh
# Fetch the pinned bitburner-src commit into vendor/bitburner-src.
# Only needed to rebuild game/generated/*; the generated bundle is committed.
set -e
cd "$(dirname "$0")/.."
REPO=$(node -p "require('./game/game.lock.json').repo")
COMMIT=$(node -p "require('./game/game.lock.json').commit")
if [ ! -d vendor/bitburner-src/.git ]; then
  git clone --filter=blob:none --no-checkout "$REPO" vendor/bitburner-src
fi
git -C vendor/bitburner-src fetch --quiet origin
git -C vendor/bitburner-src checkout --quiet "$COMMIT"
echo "bitburner-src at $(git -C vendor/bitburner-src log -1 --oneline)"
