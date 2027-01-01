#!/usr/bin/env bash
# Compile 540eeb8 in a separate checkout first. Use its prebuilt WASM.
# BASE=/path/to/checkout FAIRY=/path/to/fairy bash tools/matches10.sh
set -euo pipefail
: "${BASE:?Set BASE to the 540eeb8 checkout}"
out=${1:-dist/matches10}
mkdir -p "$out"
old="$BASE/rust/target/release/yijing"
new=rust/target/release/yijing
unset YIJING_NATIVE YIJING_WASM YIJING_EVAL YIJING_REFERENCE_EVAL
match() {
  echo "$1" >&2
  node tools/arena.ts "$2" "$3" 600 "${4:-validation}" 3 > "$out/phase10-$1.json"
  node tools/replay9.ts "$out/phase10-$1.json"
}
if [[ -n ${FAIRY:-} ]]; then
  YIJING_NATIVE="$old" match baseline-fairy "uci:$FAIRY" 60
fi
YIJING_NATIVE="$new" match vs-540eeb8 "uci:$old" 60
if [[ -n ${FAIRY:-} ]]; then
  YIJING_NATIVE="$new" match fairy "uci:$FAIRY" 60
fi
YIJING_WASM=src/yijing.wasm match wasm-vs-540eeb8 "wasm:$BASE/src/yijing.wasm" 60
export YIJING_NATIVE="$new"
YIJING_EVAL=classic YIJING_REFERENCE_EVAL=legacy match classic-vs-legacy "uci:$new" 30
YIJING_EVAL=deep YIJING_REFERENCE_EVAL=nnue match deep-vs-nnue "uci:$new" 30
YIJING_EVAL=deep YIJING_REFERENCE_EVAL=classic match deep-vs-classic "uci:$new" 30
match longer "uci:$old" 100 continuations
YIJING_EVAL=legacy match search-only "uci:$old" 30
