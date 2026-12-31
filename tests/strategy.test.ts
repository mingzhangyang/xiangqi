import assert from 'node:assert/strict'
import test from 'node:test'
import {
  C,
  H,
  K,
  P,
  R,
  A,
  analyze,
  evaluate,
  explainEvaluation,
  initial,
  parseFen,
  play,
  solve,
} from '../engine/index.ts'
import { SearchPosition } from '../engine/evaluation.ts'
import { line, matchOpenings, openings } from '../tools/positions.ts'
import { records, replay } from '../tools/corpus.ts'

test('breakdown is additive, antisymmetric and invariant under rotation or file reflection', () => {
  for (const { board, side } of matchOpenings) {
    const terms = explainEvaluation(board, side)
    assert.equal(
      terms.total,
      terms.base + terms.safety + terms.coordination + terms.mobility + terms.threats,
    )
    assert.equal(terms.total, evaluate(board, side))
    assert.equal(terms.base, evaluate(board, side, false))
    const rotated = board
      .slice()
      .reverse()
      .map((p) => -p)
    const mirrored = board.map((_, i) => board[i + 8 - 2 * (i % 9)])
    assert.deepEqual(terms, explainEvaluation(rotated, -side))
    assert.deepEqual(terms, explainEvaluation(mirrored, side))
    const opposite = explainEvaluation(board, -side)
    for (const key of Object.keys(terms) as (keyof typeof terms)[])
      assert.equal(terms[key] + opposite[key], 0)
  }
  assert.equal(evaluate(initial, 1), 0)
})

test('palace safety accounts for the general, central cover and cannon screens', () => {
  const { board: b } = parseFen('4k4/9/9/9/9/9/9/9/9/3K5 w')
  const safety = () => explainEvaluation(b, 1).safety
  const home = safety()
  b[84] = 0
  b[75] = K
  assert.ok(safety() < home)
  b[75] = 0
  b[84] = K
  b[76] = A
  assert.ok(safety() > home)
  b[76] = 0
  b[58] = C
  const empty = safety()
  b[49] = P
  const one = safety()
  b[40] = P
  const two = safety()
  assert.ok(one > empty && empty > two && two > home)
  b[31] = -P
  assert.equal(safety(), home)
})

test('rook movement, mutual support and cannon attacks follow real lines of sight', () => {
  const { board: b } = parseFen('4k4/9/9/9/9/9/9/9/9/3K5 w')
  const terms = () => explainEvaluation(b, 1)
  b[45] = R
  b[53] = R
  const connected = terms()
  assert.ok(connected.coordination > 0)
  b[48] = P
  assert.equal(terms().coordination, 0)
  assert.ok(terms().mobility < connected.mobility)
  b[45] = C
  b[53] = H
  assert.ok(terms().coordination > 0)
  b[53] = -H
  assert.ok(terms().threats > 0)
  b[50] = P
  assert.equal(terms().threats, 0)
  b[48] = b[50] = 0
  assert.equal(terms().threats, 0)
})

test('incremental rank/file changes and captures restore all terms on undo', () => {
  const { board, history } = line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 h0h6 g6g5 h6e6')
  const position = new SearchPosition(initial)
  const stack = []
  for (const m of history) {
    const captured = position.make(m)
    stack.push({ m, captured })
    assert.equal(position.score(1), explainEvaluation(position.board, 1).total)
  }
  assert.deepEqual(position.board, board)
  for (const { m, captured } of stack.reverse()) {
    position.undo(m, captured)
    assert.equal(position.score(-1), explainEvaluation(position.board, -1).total)
  }
  assert.deepEqual(position.board, initial)
})

test('strategic search still exercises null cutoffs and retries reduced moves at full depth', () => {
  const { board, side } = openings[2]
  const result = analyze(board, side, { depth: 5 })
  const ref = analyze(board, side, { depth: 5, lmr: false, nullMove: false })
  assert.ok(result.nullCutoffs > 0 && result.nullProbes >= result.nullCutoffs)
  assert.ok(result.nodes < ref.nodes)
  assert.deepEqual(result.move, ref.move)
  assert.equal(result.score, ref.score)
  const mid = line(
    'h2e2 h9g7 h0g2 b7d7 i0h0 b9c7 g3g4 i9h9 h0h6 d7d6 b0c2 g6g5 h6h4 g5g4 h4g4 g7f5 g4f4 f5h6 c2e1 a9b9',
  )
  // The original midgame's retry depends on the phase-three capture order.
  const reduced = analyze(mid.board, mid.side, { depth: 5, see: false })
  const full = analyze(mid.board, mid.side, { depth: 5, see: false, lmr: false })
  assert.ok(reduced.reductionResearches > 0)
  assert.deepEqual(reduced.move, full.move)
  assert.equal(reduced.score, full.score)
})

test('two-reply checks at the horizon do not hide the follow-up mate', () => {
  const games = records('4198c43')
  for (const [game, ply] of [
    [20, 118],
    [27, 128],
    [45, 132],
  ]) {
    const { board, side } = replay(games[game - 1], ply)
    assert.equal(side, 1)
    const a = analyze(board, side, { depth: 3 })
    assert.ok(a.move)
    const next = play(board, a.move)
      .reverse()
      .map((p) => -p)
    assert.equal(solve(next, 2), undefined)
    const limited = analyze(board, side, { depth: 3, maxNodes: a.nodes - 1 })
    assert.ok(limited.stopped)
    assert.equal(limited.depth, 2)
  }
})

test('an exposed general with few options needs an extra ply even against quiet threats', () => {
  const games = records('739e932')
  for (const [game, ply] of [
    [21, 107],
    [28, 163],
  ]) {
    const { board, side } = replay(games[game - 1], ply)
    assert.equal(side, -1)
    const first = analyze(board, side, { depth: 3, defenseMode: 'checks', mateGuard: false })
    const revised = analyze(board, side, { depth: 3, mateGuard: false })
    assert.ok(first.move && revised.move)
    assert.ok(solve(play(board, first.move), 2))
    assert.equal(solve(play(board, revised.move), 2), undefined)
  }
})

test('four plies suffice to prevent both short mates missed at three in validation', () => {
  const games = records('phase3-validation')
  for (const [game, ply] of [
    [3, 67],
    [7, 32],
  ]) {
    const { board, side } = replay(games[game - 1], ply)
    const { move } = analyze(board, side, { depth: 4 })
    assert.ok(move)
    const next = play(board, move)
    assert.equal(solve(side === 1 ? next.reverse().map((p) => -p) : next, 2), undefined)
  }
})
