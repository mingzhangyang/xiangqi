#!/usr/bin/env bash
# Run from repository root on a quiet Linux host. Each case is a separate process.
set -euo pipefail
out=${1:-benchmarks/phase9-perf}
mkdir -p "$out"
measure() {
  echo "$1 $2 $3" >&2
  node tools/measure9.ts "$1" "$2" "$3" > "$out/$1-$2-$3.json"
}
measure ts 1 classic
measure native 1 classic
measure wasm 1 classic
measure scalar 1 nnue
measure native 1 nnue
measure wasm 1 nnue
measure ts 1 nnue
measure native 2 classic
measure native 4 classic
