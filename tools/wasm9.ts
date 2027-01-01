// Exercise the exact binary distributed by Vite, with TS as independent referee.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { analyze, moves, compileEvaluation, compileNetwork, phase5Weights } from '../engine/index.ts'
import { loadEngine } from '../src/wasm.ts'
import { positions } from './positions.ts'

const wasm = loadEngine(new Uint8Array(readFileSync('src/yijing.wasm')))
const model = compileEvaluation(
  phase5Weights,
  compileNetwork(JSON.parse(readFileSync('engine/phase8.json', 'utf8'))),
)
for (const { board, side, name } of positions) {
  for (const nnue of [false, true]) {
    const result = wasm(board, side, 3, 0, nnue)
    const ts = analyze(board, side, { depth: 3, evaluator: nnue ? model : undefined })
    assert.deepEqual(result.move, ts.move, name)
    assert.equal(result.score, ts.score, name)
    assert.equal(result.depth, 3)
    const timed = wasm(board, side, 8, 5, nnue)
    assert.ok(moves(board, side).some((m) => m.from === timed.move?.from && m.to === timed.move.to))
  }
}
assert.throws(() => wasm([], 1, 3))
assert.throws(() => wasm(positions[0].board, 0, 3))
console.log('WASM passed 10 TS comparisons, 10 timed searches and input validation')
