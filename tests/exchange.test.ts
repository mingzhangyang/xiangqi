import assert from 'node:assert/strict'
import test from 'node:test'
import {
  analyze,
  iccs,
  initial,
  moves,
  play,
  parseFen,
  staticExchange,
  type Board,
  type Move,
} from '../engine/index.ts'
import { price } from '../engine/evaluation.ts'
import { exchangeScore } from '../engine/exchange.ts'
import { line } from '../tools/positions.ts'
import { records, replay } from '../tools/corpus.ts'

// Slow reference: generate every legal capture afresh, including all
// alternatives with the same value, then restrict them to the target.
function exact(b: Board, m: Move): number {
  const after = play(b, m)
  let reply = 0
  for (const next of moves(after, -Math.sign(b[m.from]), -1, true)) {
    if (next.to === m.to) reply = Math.max(reply, exact(after, next))
  }
  return price[Math.abs(b[m.to])] - reply
}

test('exchange accounts for pinned defenders and screens vacated by the attacker', () => {
  for (const [fen, token, value] of [
    ['4k4/9/9/9/R2pr4/9/9/9/4R4/3K5 w', 'a5d5', 70],
    ['4k4/4r4/9/9/R3p4/9/9/9/9/3K5 w', 'a5e5', -575],
    ['4k4/9/9/9/c1R1p4/9/9/9/9/3K5 w', 'c5e5', 70],
    ['4k4/9/9/9/cpR1p4/9/9/9/9/3K5 w', 'c5e5', -575],
  ] as const) {
    const { board } = parseFen(fen)
    const m = moves(board, 1).find((m) => iccs(m) === token)
    assert.ok(m)
    assert.equal(staticExchange(board, m), value)
  }
  assert.throws(() => staticExchange(initial, { from: 70, to: 67 }), RangeError)
  assert.throws(() => staticExchange(initial, { from: 70, to: 0 }), RangeError)
})

test('exact and threshold exchanges agree with exhaustive legal replies and restore the board', () => {
  let checked = 0
  for (const game of records('phase3-validation')) {
    let board = initial.slice(),
      side = 1
    for (const next of line(game.join(' ')).history) {
      const before = board.slice()
      for (const m of moves(board, side, -1, true)) {
        const score = exact(board, m)
        assert.equal(staticExchange(board, m), score)
        assert.equal(exchangeScore(board, m, true) < 0, score < 0)
        assert.deepEqual(board, before)
        checked++
      }
      board = play(board, next)
      side = -side
    }
  }
  assert.equal(checked, 8159)
})

test('SEE orders captures without pruning them or reducing improving moves permanently', () => {
  const { board, side } = replay(records('phase3-validation')[10], 37)
  const selective = analyze(board, side, { depth: 5 })
  const full = analyze(board, side, { depth: 5, lmr: false })
  assert.ok(selective.seeProbes >= selective.seeDemotions && selective.seeDemotions > 0)
  assert.ok(selective.reductionResearches > 0)
  assert.equal(selective.score, full.score)
  assert.deepEqual(selective.move, full.move)
  const limits = { depth: 4, nullMove: false, lmr: false }
  const old = analyze(initial, 1, { ...limits, see: false })
  const current = analyze(initial, 1, limits)
  assert.equal(old.seeProbes, 0)
  assert.equal(old.score, current.score)
  assert.deepEqual(old.move, current.move)
})
