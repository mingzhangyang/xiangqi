import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, iccs, initial, moves, play, solve } from '../engine/index.ts'
import { MateGuard } from '../engine/guard.ts'
import { positions } from '../tools/positions.ts'
import { records, replay, phase4Defenses } from '../tools/corpus.ts'

test('short mate verification catches quiet threats and agrees with the puzzle solver', () => {
  let refuted = 0
  for (const [name, game, ply] of phase4Defenses) {
    const tokens = records(name)[game - 1]
    const { board, side } = replay(tokens, ply)
    const guard = new MateGuard()
    const before = board.slice()
    const played = moves(board, side).find((m) => iccs(m) === tokens[ply])!
    assert.ok(guard.loss(board, side, played, () => {}))
    for (const depth of [2, 3]) {
      const result = analyze(board, side, { depth })
      refuted += result.guardRefutations
      assert.ok(result.move)
      assert.equal(
        guard.loss(board, side, result.move, () => {}),
        0,
      )
      const next = play(board, result.move)
      assert.equal(solve(side === 1 ? next.reverse().map((p) => -p) : next, 2), undefined)
    }
    assert.deepEqual(board, before)
  }
  assert.ok(refuted > 0)
})

test('interruption inside the mate proof preserves the previous completed iteration', () => {
  const depth1 = analyze(initial, 1, { depth: 1 })
  const full = analyze(initial, 1, { depth: 2 })
  const plain = analyze(initial, 1, { depth: 2, mateGuard: false })
  assert.equal(plain.guardNodes, 0)
  assert.ok(full.guardNodes > 1)
  const partial = analyze(initial, 1, { depth: 2, maxNodes: plain.nodes + 1 })
  assert.equal(partial.stopReason, 'nodes')
  assert.equal(partial.guardNodes, 1)
  assert.equal(partial.nodes, plain.nodes + 1)
  assert.equal(partial.completedNodes, depth1.nodes)
  assert.equal(partial.depth, 1)
  assert.equal(partial.score, depth1.score)
  assert.deepEqual(partial.move, depth1.move)
  assert.equal(full.completedNodes, full.nodes)
  assert.equal(full.stopReason, null)
})

test('a stable first move can stop before starting an unaffordable layer', (t) => {
  const { board, side } = positions[3]
  const expected = analyze(board, side, { depth: 3 })
  let tick = 0
  // A synthetic clock advancing 1 ms per poll makes the budget check repeatable.
  t.mock.method(performance, 'now', () => tick++)
  const r = analyze(board, side, { depth: 6, timeMs: 33 })
  assert.equal(r.stopReason, 'forecast')
  assert.equal(r.depth, 3)
  assert.equal(r.nodes, r.completedNodes)
  assert.equal(r.score, expected.score)
  assert.deepEqual(r.move, expected.move)
  tick = 0
  const simple = analyze(board, side, { depth: 6, timeMs: 33, timeManagement: false })
  assert.equal(simple.stopReason, 'time')
  assert.ok(simple.completedNodes < simple.nodes)
})

test('three-ply search avoids the four two-move losses exposed by the phase-five matches', () => {
  for (const [source, game, ply] of [
    ['31125ca', 28, 27],
    ['phase5-fairy-validation', 10, 57],
    ['phase5-fairy-validation', 14, 55],
    ['phase5-fairy-validation', 43, 59],
  ] as const) {
    const { board, side } = replay(records(source)[game - 1], ply)
    const a = analyze(board, side, { depth: 3 })
    assert.ok(a.move)
    const after = play(board, a.move)
    assert.equal(solve(side === 1 ? after.reverse().map((p) => -p) : after, 2), undefined)
  }
})
