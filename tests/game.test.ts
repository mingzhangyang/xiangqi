import test from 'node:test'
import assert from 'node:assert/strict'
import { puzzles } from '../src/puzzles.ts'
import { solve, search } from '../src/search.ts'
import { moves, initial, play, checked, notation } from '../src/engine.ts'
import { create, clock, timeout, makeMove, formatTime } from '../src/game.ts'

for (const p of puzzles)
  test('forced win · ' + p.title, () => {
    assert.equal(checked(p.board, 1), false)
    assert.equal(checked(p.board, -1), false)
    for (let n = 1; n < p.limit; n++) assert.equal(solve(p.board, n), undefined)
    assert.ok(solve(p.board, p.limit))
  })
test('the clock starts with a legal red move and flags before accepting a late reply', () => {
  const g = create()
  assert.equal(makeMove(g, { from: 3, to: 13 }), g)
  const a = makeMove(g, { from: 70, to: 67 }, 1000)
  assert.deepEqual(clock(a, 3010), [900000, 897990])
  assert.equal(formatTime(59999), '01:00')
  const b = makeMove(a, { from: 7, to: 24 }, 5030)
  assert.deepEqual(clock(b, 8030), [897000, 895970])
  assert.equal(timeout(b, 905030).result?.winner, -1)
  const late = makeMove(b, { from: 82, to: 65 }, 905030)
  assert.equal(late.steps.length, 3)
  assert.equal(late.result?.reason, '超时')
})
test('threefold repetition counts the opening position', () => {
  let g = create()
  for (let n = 0; n < 2; n++) {
    for (const [from, to] of [
      [82, 65],
      [7, 24],
      [65, 82],
      [24, 7],
    ])
      g = makeMove(g, { from, to })
  }
  assert.equal(g.result?.winner, 0)
  assert.equal(g.result?.reason, '三次重复')
})
test('stalemate loses in xiangqi', () => {
  const b = Array(90).fill(0)
  b[4] = -1
  b[84] = 1
  b[12] = 5
  b[14] = 5
  assert(!checked(b, -1))
  assert.equal(moves(b, -1).length, 0)
})
test('cannon screen capture and notation', () => {
  const m = { from: 70, to: 7 }
  assert(moves(initial, 1).some((t) => t.from === m.from && t.to === m.to))
  assert.equal(notation(initial, m), '炮二进七')
  assert.equal(play(initial, m)[7], 6)
})
test('AI returns a legal move without mutating the position', () => {
  const b = initial.slice()
  const best = search(b, 1, 1, [], 90)
  assert.ok(best)
  assert.deepEqual(b, initial)
  assert(moves(b, 1).some((m) => m.to === best.to && m.from === best.from))
})
