// Exercise the exact binary distributed by Vite, with TS as independent referee.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { moves, formatFen, iccs } from '../engine/index.ts'
import { loadEngine } from '../src/wasm.ts'
import { positions } from './positions.ts'

const wasm = loadEngine(new Uint8Array(readFileSync('src/yijing.wasm')))
for (const { board, side, name } of positions) {
  for (const [id, nnue] of ([false, true, 'deep', 'legacy'] as const).entries()) {
    const result = wasm(board, side, 4, 0, nnue)
    const native = execFileSync(
      'rust/target/release/examples/measure',
      [[1, id, 4, 0, formatFen(board, side)].join(' ')],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ).split(' ')
    assert.deepEqual(
      [iccs(result.move!), result.score, result.depth, result.nodes].map(String),
      native.slice(0, 4),
      name,
    )
    assert.equal(result.depth, 4)
    const timed = wasm(board, side, 8, 5, nnue)
    assert.ok(moves(board, side).some((m) => m.from === timed.move?.from && m.to === timed.move.to))
  }
}
assert.throws(() => wasm([], 1, 3))
assert.throws(() => wasm(positions[0].board, 0, 3))
console.log('WASM passed 20 Native comparisons, 20 timed searches and input validation')
