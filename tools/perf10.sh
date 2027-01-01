#!/usr/bin/env bash
# BASE contains the 540eeb8 build and its checked-in WASM.
set -euo pipefail
: "${BASE:?Set BASE to the 540eeb8 checkout}"
out=${1:-dist/perf10}
mkdir -p "$out"
unset YIJING_BASE
for engine in native wasm; do
  YIJING_BASE="$BASE" node tools/measure9.ts "$engine" 1 classic > "$out/$engine-09.json"
  for profile in classic nnue deep; do
    node tools/measure9.ts "$engine" 1 "$profile" > "$out/$engine-$profile.json"
  done
done
