import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyze,
  checked,
  evaluate,
  hasMove,
  iccs,
  initial,
  moves,
  opening,
  parseFen,
  play,
  search,
  H,
  K,
  P,
} from '../engine/index.ts'
import { positions } from '../tools/positions.ts'
import { tactics } from '../tools/tactics.ts'

test('FEN board orientation, piece aliases and ICCS', () => {
  const fen = 'rheakaehr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR b - - 0 1'
  assert.deepEqual(parseFen(fen), { board: initial, side: -1 })
  assert.equal(iccs({ from: 70, to: 67 }), 'h2e2')
  for (const invalid of [
    '9 w',
    fen.replace(' b ', ' x '),
    fen.replace('9', '8'),
    fen.replace('k', 'x'),
    fen.replace('k', '1'),
  ])
    assert.throws(() => parseFen(invalid))
})

test('opening uses only positions before the current one', () => {
  const first = opening(initial, 1, [])
  assert.ok(first)
  assert.ok(opening(play(initial, first), -1, [initial.join()]))
  assert.equal(opening(initial, 1, [initial.join()]), undefined)
})

test('static evaluation respects color rotation, perspective and blocked horse legs', () => {
  for (const { board, side } of positions) {
    const score = evaluate(board, side)
    assert.equal(score + evaluate(board, -side), 0)
    assert.equal(
      score,
      evaluate(
        board
          .slice()
          .reverse()
          .map((p) => -p),
        -side,
      ),
    )
    assert.equal(hasMove(board, side), moves(board, side).length > 0)
    assert.deepEqual(
      moves(board, side, -1, true),
      moves(board, side).filter((m) => board[m.to]),
    )
  }
  const b = Array(90).fill(0)
  b[4] = -K
  b[84] = K
  b[39] = H
  b[38] = P
  const blocked = evaluate(b, 1)
  b[38] = 0
  b[42] = P // Symmetric pawn square, clear of the horse.
  assert.ok(evaluate(b, 1) > blocked)
})

test('a single ply sees stalemate and terminal positions have no move', () => {
  const { board } = parseFen('4k4/8R/9/9/9/9/9/9/9/3K5 w')
  const a = analyze(board, 1, { depth: 1 })
  assert.ok(a.move)
  assert.equal(a.score, 99999)
  const terminal = play(board, a.move)
  assert.equal(checked(terminal, -1), false)
  assert.equal(hasMove(terminal, -1), false)
  assert.equal(analyze(terminal, -1).score, -100000)
  assert.equal(search(terminal, -1, 2), undefined)
  const mate = parseFen('4k3R/R8/9/9/9/9/9/9/9/3K5 b').board
  assert.equal(checked(mate, -1), true)
  assert.equal(analyze(mate, -1).move, undefined)
})

test('interrupted search publishes only the last completed iteration', () => {
  const b = initial.slice()
  const full = analyze(b, 1, { depth: 2 })
  const limited = analyze(b, 1, { depth: 6, maxNodes: full.nodes + 30 })
  assert.equal(limited.stopped, true)
  assert.equal(limited.nodes, full.nodes + 30)
  assert.equal(limited.depth, 2)
  assert.deepEqual(limited.move, full.move)
  assert.equal(limited.score, full.score)
  for (const limits of [{ timeMs: 0 }, { maxNodes: 0 }]) {
    const fallback = analyze(b, 1, limits)
    assert.equal(fallback.nodes, 0)
    assert.equal(fallback.depth, 0)
    assert.equal(fallback.score, null)
    assert.ok(moves(initial, 1).some((m) => m.from === fallback.move?.from && m.to === fallback.move.to))
  }
  assert.deepEqual(b, initial)
  for (const bad of [{ depth: 0 }, { depth: 1.2 }, { maxNodes: -1 }, { timeMs: NaN }, { tableSize: -1 }])
    assert.throws(() => analyze(b, 1, bad), RangeError)
})

test('transpositions preserve the score and reduce work from the initial position', () => {
  const cold = analyze(initial, 1, { depth: 4, tableSize: 0 })
  const cached = analyze(initial, 1, { depth: 4 })
  assert.equal(cold.ttHits, 0)
  assert.ok(cached.ttHits > 0 && cached.nodes < cold.nodes)
  assert.deepEqual(cached.move, cold.move)
  assert.equal(cached.score, cold.score)
  assert.equal(analyze(initial, 1, { depth: 4 }).nodes, cached.nodes)
})

test('normal search finds forced wins for both colors against all replies', () => {
  const results = tactics()
  assert.equal(results.length, 18)
  for (const r of results) {
    assert.ok(r.passed, r.title + ' ' + r.side)
    assert.equal(r.score, 100000 - (2 * r.limit - 1))
  }
})
