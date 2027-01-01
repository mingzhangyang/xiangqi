import test from 'node:test'
import assert from 'node:assert/strict'
import {
  R,
  P,
  compileNetwork,
  compileEvaluation,
  evaluate,
  explainEvaluation,
  featureIndex,
  initial,
  moves,
  neuralScore,
  parseFen,
  phase5Weights,
  type NetworkSpec,
} from '../engine/index.ts'
import { SearchPosition } from '../engine/evaluation.ts'
import { line } from '../tools/positions.ts'

function blank(hidden = 1): NetworkSpec {
  return {
    schema: 'yijing-nnue-v1',
    hidden,
    input: Array(700 * hidden).fill(0),
    bias: Array(hidden).fill(0),
    output: Array(hidden).fill(0),
  }
}

test('NNUE uses own and opposing piece planes, relative ranks and mirrored files', () => {
  assert.equal(featureIndex(R, 45, 1), 225)
  assert.equal(featureIndex(R, 53, 1), 225)
  assert.equal(featureIndex(R, 45, -1), 570)
  assert.equal(featureIndex(-P, 85, 1), 699)
  assert.equal(featureIndex(-P, 85, -1), 304)
  for (const [piece, index, side] of [
    [0, 0, 1],
    [-8, 15, 1],
    [2, 90, -1],
    [2, 20, 0],
  ])
    assert.throws(() => featureIndex(piece, index, side), RangeError)
})

test('NNUE rejects malformed, truncated, sparse and out-of-range weights', () => {
  const spec = blank()
  for (const bad of [
    null,
    [],
    {},
    { ...spec, schema: 'v2' },
    ...[0, 65, 1.5, NaN].map((hidden) => ({ ...spec, hidden })),
  ])
    assert.throws(() => compileNetwork(bad), /NNUE/)
  for (const key of ['input', 'bias', 'output'] as const) {
    const bound = key === 'output' ? 8192 : 4096
    for (const v of [0.5, Infinity, NaN, bound + 1, -bound - 1, '0', undefined]) {
      const values = [...spec[key]]
      assert.throws(() => compileNetwork({ ...spec, [key]: [...values.slice(1), v] }), /NNUE/)
    }
    for (const values of [[], null, new Array(spec[key].length), [...spec[key], 0]])
      assert.throws(() => compileNetwork({ ...spec, [key]: values }), /NNUE/)
  }
  assert.equal(compileNetwork(blank(64)).hidden, 64)
})

test('NNUE copies integer weights, clips after accumulation and rounds both signs equally', () => {
  const { board } = parseFen('4k4/9/9/9/9/R8/9/9/9/3K5 w')
  const spec = blank()
  spec.input[225] = 128
  spec.output[0] = 16
  const half = compileNetwork(spec)
  spec.input[225] = 127
  assert.equal(neuralScore(board, -1, compileNetwork(spec)), 0)
  spec.output[0] = -16
  spec.input[225] = 128
  assert.equal(neuralScore(board, 1, compileNetwork(spec)), -1)
  spec.bias[0] = 4096
  assert.equal(neuralScore(board, 1, compileNetwork(spec)), 0)
  assert.equal(neuralScore(board, 1, half), 1)
  assert.equal(neuralScore(board, -1, half), -1)
  assert.equal(
    neuralScore(
      board
        .slice()
        .reverse()
        .map((p) => -p),
      -1,
      half,
    ),
    1,
  )
  assert.equal(
    neuralScore(
      board.map((_, i) => board[i + 8 - 2 * (i % 9)]),
      1,
      half,
    ),
    1,
  )

  // Nine contributions of 4096 overflow a signed 16-bit accumulator.
  const heavy = blank()
  heavy.input.fill(4096, 0, 350)
  heavy.input.fill(-4096, 350)
  heavy.output[0] = 16
  const many = Array(90).fill(0)
  many.fill(P, 0, 9)
  assert.equal(neuralScore(many, 1, compileNetwork(heavy)), 1)
  for (const sign of [-1, 1]) {
    heavy.output[0] = sign * 8192
    assert.equal(neuralScore(many, 1, compileNetwork(heavy)), sign * 96)
  }
})

test('NNUE accumulators match rescans through captures, siblings and undo with an optional residual', () => {
  const spec = blank(5)
  let seed = 281
  spec.input = spec.input.map(() => ((seed = (seed * 48271) % 2147483647) % 73) - 36)
  spec.bias = [20, 200, 72, 57, 100]
  spec.output = [270, -430, 155, -302, 580]
  const network = compileNetwork(spec)
  const profile = compileEvaluation(phase5Weights, network)
  const pos = new SearchPosition(initial, true, profile)
  const plain = new SearchPosition(initial, false, profile)
  const { history } = line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 h0h6 g6g5 h6e6')
  const path = []
  const scores = new Set<number>()
  function check() {
    for (const side of [1, -1]) {
      const { neural, total } = explainEvaluation(pos.board, side, profile)
      scores.add(neural)
      assert.equal(total, evaluate(pos.board, side) + neural)
      assert.equal(explainEvaluation(pos.board, side).neural, 0)
      assert.equal(pos.score(side), total)
      assert.equal(plain.score(side), evaluate(pos.board, side, false))
      assert.equal(plain.score(side), evaluate(pos.board, side, false, profile))
    }
  }
  check()
  for (const [i, m] of history.entries()) {
    for (const alternate of moves(pos.board, i % 2 ? -1 : 1)) {
      const captured = pos.make(alternate)
      plain.make(alternate)
      check()
      pos.undo(alternate, captured)
      plain.undo(alternate, captured)
    }
    const captured = pos.make(m)
    plain.make(m)
    path.push({ m, captured })
    check()
  }
  assert.ok(path.some((s) => s.captured))
  for (const { m, captured } of path.reverse()) {
    pos.undo(m, captured)
    plain.undo(m, captured)
    check()
  }
  assert.ok(scores.size > 10)
  assert.deepEqual(pos.board, initial)
})

test('v2 clips each view before subtraction and rounds dense ties in integer space', () => {
  const spec = {
    ...blank(16),
    schema: 'yijing-nnue-v2',
    dense: 8,
    weights: Array(128).fill(0),
    bias2: Array(8).fill(0),
    output: Array(8).fill(0),
  }
  const { board } = parseFen('4k4/9/9/9/9/R8/9/9/9/3K5 w')
  spec.input[225 * 16] = 1
  spec.weights[0] = 128
  spec.output[0] = 4096
  const model = compileNetwork(spec)
  spec.weights[0] = 127
  assert.equal(neuralScore(board, 1, compileNetwork(spec)), 0)
  assert.equal(neuralScore(board, 1, model), 1)
  assert.equal(neuralScore(board, -1, model), -1)
  spec.bias2[0] = 65536
  spec.weights[0] = 4096
  assert.equal(neuralScore(board, 1, compileNetwork(spec)), 0)
  spec.bias2[0] = -3840
  assert.equal(neuralScore(board, 1, compileNetwork(spec)), 1)
  for (const invalid of [
    { dense: 7 },
    { hidden: 0 },
    { weights: [] },
    { bias2: [] },
    { output: Array(16).fill(0) },
    { weights: Array(128).fill(-4097) },
    { bias2: Array(8).fill(1048577) },
    { bias2: Array(8).fill(-0.25) },
  ])
    assert.throws(() => compileNetwork({ ...spec, ...invalid }), /NNUE/)
})
