import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  analyze,
  compileEvaluation,
  initial,
  evaluate,
  phase5Weights,
  phase6Weights,
} from '../engine/index.ts'
import { SearchPosition } from '../engine/evaluation.ts'
import { example, key, predict } from '../tools/model.ts'
import { tune } from '../tools/tune.ts'
import { line, matchOpenings } from '../tools/positions.ts'
import { tactics, defensiveTactics } from '../tools/tactics.ts'
import { records } from '../tools/corpus.ts'

test('integer features, line cache and material tables agree for non-default profiles', () => {
  const history = line(records('phase5-fairy-validation')[0].join(' ')).history
  for (const weights of [
    phase6Weights,
    { ...phase5Weights, cannonMobility: 3, pawnPair: 17, legCost: 2 },
  ]) {
    const evaluator = compileEvaluation(weights)
    const p = new SearchPosition(initial, true, evaluator)
    const stack = []
    for (const m of history) {
      stack.push({ m, captured: p.make(m) })
      const score = evaluate(p.board, 1, true, evaluator)
      assert.equal(p.score(1), score)
      assert.equal(predict(example(p.board, 1, 0.5), weights), score)
      assert.equal(p.score(-1) + score, 0)
    }
    for (const { m, captured } of stack.reverse()) {
      p.undo(m, captured)
      assert.equal(p.score(1), evaluate(p.board, 1, true, evaluator))
    }
    assert.equal(p.score(1), 0)
  }
  for (const rook of [NaN, 1.5, -1, 1001])
    assert.throws(() => compileEvaluation({ ...phase5Weights, rook }), RangeError)
})

test('training key identifies color rotation and file reflection without losing the turn', () => {
  const { board, side } = matchOpenings[0]
  assert.equal(
    key(board, side),
    key(
      board.map((_, i) => board[i + 8 - 2 * (i % 9)]),
      side,
    ),
  )
  assert.equal(
    key(board, side),
    key(
      board
        .slice()
        .reverse()
        .map((p) => -p),
      -side,
    ),
  )
  assert.notEqual(key(board, side), key(board, -side))
})

test('replaying both archives reproduces the bounded training result and loss audit', () => {
  const report = tune()
  const stored = JSON.parse(readFileSync(new URL('../benchmarks/phase6.json', import.meta.url), 'utf8'))
  assert.deepEqual(report.weights, phase6Weights)
  assert.deepEqual(report.losses, stored.losses)
  for (const split of ['training', 'validation'] as const) {
    for (const group of ['quiet', 'middle'] as const) {
      const { candidate, prior } = report[split][group]
      assert.equal(candidate.positions, stored[split][group].candidate.positions)
      assert.ok(candidate.mse < prior.mse)
      assert.ok(Math.abs(candidate.crossEntropy - stored[split][group].candidate.crossEntropy) < 1e-10)
    }
  }
})

test('the candidate passes the tactical suite without changing default scores', () => {
  const { board, side } = matchOpenings[0]
  const original = analyze(board, side, { depth: 3 })
  const evaluator = compileEvaluation(phase6Weights)
  assert.ok(analyze(board, side, { depth: 3, evaluator }).move)
  assert.ok(tactics({ evaluator }).every((r) => r.passed))
  assert.ok(defensiveTactics({ evaluator }).every((r) => r.passed))
  assert.equal(analyze(board, side, { depth: 3 }).score, original.score)
  assert.equal(
    analyze(board, side, { depth: 3, evaluator: compileEvaluation(phase5Weights) }).score,
    original.score,
  )
})
