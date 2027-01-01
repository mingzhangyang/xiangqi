#!/usr/bin/env bash
# Usage: FAIRY=/absolute/path/to/fairy-stockfish bash tools/matches9.sh [output-dir]
set -euo pipefail
: "${FAIRY:?Set FAIRY to the trusted external UCI opponent}"
out=${1:-dist/matches}
mkdir -p "$out"
unset YIJING_WASM YIJING_NATIVE
for backend in native wasm; do
  if [[ $backend == native ]]; then
    export YIJING_NATIVE=rust/target/release/yijing
    prefix=phase9
  else
    unset YIJING_NATIVE
    export YIJING_WASM=src/yijing.wasm
    prefix=phase9-wasm
  fi
  node tools/arena.ts engine/index.ts 60 600 validation 3 > "$out/$prefix-vs-057d9aa.json"
  node tools/arena.ts "uci:$FAIRY" 60 600 validation 3 > "$out/$prefix-fairy.json"
  node tools/replay9.ts "$out/$prefix-vs-057d9aa.json" "$out/$prefix-fairy.json"
done

unset YIJING_WASM
node tools/arena.ts "uci:$FAIRY" 60 600 validation 3 > "$out/phase9-baseline-fairy.json"
node tools/replay9.ts "$out/phase9-baseline-fairy.json"
