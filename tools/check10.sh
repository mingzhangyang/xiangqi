#!/usr/bin/env bash
# Node 24, Rust 1.91.1 with wasm32-unknown-unknown, Python 3. Run from repo root.
set -euo pipefail
(
  cd rust
  cargo fmt --check
  cargo clippy --all-targets -- -D warnings
  cargo test
  cargo test --test board -- --ignored
  cargo test --features scalar
  cargo build --locked --release --bin yijing --example measure
  cargo build --locked --release --features scalar --target-dir target/scalar --example measure
)
node tools/eval9.ts | cargo run --quiet --manifest-path rust/Cargo.toml --example eval9
python3 tools/protocol9.py
npm run wasm
node tools/wasm9.ts
node tools/tactics9.ts | diff -u benchmarks/phase10-tactics.json -
node tools/replay9.ts benchmarks/phase9-{vs-057d9aa,fairy,wasm-vs-057d9aa,wasm-fairy,baseline-fairy}.json
node tools/summary9.ts | diff -u benchmarks/phase9-summary.json -
node tools/replay9.ts benchmarks/phase10-{vs-540eeb8,wasm-vs-540eeb8,search-only,classic-vs-legacy,deep-vs-nnue,deep-vs-classic,baseline-fairy,fairy,longer}.json
node tools/summary10.ts | diff -u benchmarks/phase10-summary.json -
