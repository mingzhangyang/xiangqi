import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, hasMove, initial, moves, play } from '../engine/index.ts'
import { SearchPosition } from '../engine/evaluation.ts'
import { boardHash, turnHash, TranspositionTable } from '../engine/table.ts'
import { records } from '../tools/corpus.ts'
import { line } from '../tools/positions.ts'

test('incremental keys survive captures, null turns and undo across timed games', () => {
  const position = new SearchPosition(initial)
  for (const game of records('phase4-fairy-validation')) {
    const stack = []
    for (const m of line(game.join(' ')).history) {
      const captured = position.make(m)
      stack.push({ m, captured })
      assert.equal(position.hash, boardHash(position.board))
      assert.notEqual(turnHash(position.hash, 1), turnHash(position.hash, -1))
    }
    for (const { m, captured } of stack.reverse()) {
      position.undo(m, captured)
      assert.equal(position.hash, boardHash(position.board))
    }
    assert.deepEqual(position.board, initial)
  }
})

test('identical table keys still require the complete board and turn', () => {
  const t = new TranspositionTable(4)
  const a = initial.slice(),
    m = moves(a, 1)[0],
    b = play(a, m)
  t.store(0, a, 1, 3, 11, 'exact', m)
  assert.equal(t.probe(0, b, 1), undefined)
  assert.equal(t.probe(0, a, -1), undefined)
  t.store(0, b, 1, 2, 22, 'upper', m)
  t.store(0, a, -1, 3, 33, 'lower', m)
  t.store(0, a, 1, 1, 99, 'exact', m)
  a.fill(0)
  assert.equal(t.probe(0, initial, 1)?.score, 11)
  assert.equal(t.probe(0, initial, -1)?.score, 33)
  assert.equal(t.probe(0, b, 1)?.score, 22)
  assert.equal(t.size, 3)
})

test('capacity, snapshot pages and depth-preferred replacement hold for odd table sizes', () => {
  const t = new TranspositionTable(257)
  const m = moves(initial, 1)[0]
  // Fill 64 four-way buckets, then the single slot in bucket 64.
  const keys = [...Array.from({ length: 256 }, (_, i) => i + Math.floor(i / 64)), 64]
  for (const i of keys) t.store(i, initial, 1, 3, i, 'exact', m)
  assert.equal(t.size, 257)
  for (const i of keys) assert.equal(t.probe(i, initial, 1)?.score, i)
  t.store(64 + 65, initial, 1, 1, 44, 'upper', m)
  assert.equal(t.replacements, 0)
  t.store(64 + 65, initial, 1, 5, 55, 'lower', m)
  assert.equal(t.replacements, 1)
  assert.equal(t.probe(64, initial, 1), undefined)
  assert.equal(t.probe(64 + 65, initial, 1)?.score, 55)
  assert.equal(t.size, 257)
  const limits = { depth: 4, nullMove: false, lmr: false }
  const base = analyze(initial, 1, { ...limits, tableSize: 0 })
  for (const tableSize of [1, 13, 513]) {
    const r = analyze(initial, 1, { ...limits, tableSize })
    assert.ok(r.ttEntries <= tableSize && r.ttReplacements > 0)
    assert.deepEqual(r.move, base.move)
    assert.equal(r.score, base.score)
  }
})

test('fast legality and captures agree with testing each individual piece', () => {
  for (const game of records('d300fab')) {
    let board = initial,
      side = 1
    for (const [ply, move] of line(game.join(' ')).history.entries()) {
      if (ply % 5 === 0) {
        const expected = board.flatMap((piece, i) => (piece * side > 0 ? moves(board, side, i) : []))
        assert.deepEqual(moves(board, side), expected)
        assert.deepEqual(
          moves(board, side, -1, true),
          expected.filter((m) => board[m.to]),
        )
        assert.equal(hasMove(board, side), !!expected.length)
      }
      board = play(board, move)
      side = -side
    }
  }
})
