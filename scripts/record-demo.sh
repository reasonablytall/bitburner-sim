#!/bin/sh
# Record the README's terminal demo (docs/demo.svg). Needs util-linux `script` and python3.
set -e
cd "$(dirname "$0")/.."
npm run -s build
tmp=$(mktemp -d)
script -q -T "$tmp/timing" -O "$tmp/out" \
  -c "stty cols 110 rows 42; node bin/bitburner-sim.js gang examples/warfare-gang.js < /dev/null" >/dev/null
python3 scripts/cast2svg.py "$tmp/out" "$tmp/timing" docs/demo.svg \
  --cols 110 --rows 42 --cmd "bitburner-sim gang examples/warfare-gang.js"
rm -r "$tmp"
