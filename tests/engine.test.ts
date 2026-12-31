import test from 'node:test'
import assert from 'node:assert/strict'
import { moves, checked, play, initial, notation } from '../src/engine.ts'
function perft(board: number[], side: number, depth: number): number {
  const list = moves(board, side)
  return depth === 1
    ? list.length
    : list.reduce((sum, m) => sum + perft(play(board, m), -side, depth - 1), 0)
}
test('standard opening perft', () => {
  assert.deepEqual(
    [1, 2, 3, 4].map((d) => perft(initial, 1, d)),
    [44, 1920, 79666, 3290240],
  )
  assert.equal(notation(initial, { from: 70, to: 67 }), '炮二平五')
})
test('facing generals, cannon screens, horse leg and elephant eye', () => {
  const b = Array(90).fill(0)
  b[4] = -1
  b[85] = 1
  b[40] = 5
  assert(!moves(b, 1, 40).some((m) => m.to === 39))
  b[58] = -6
  assert(!checked(b, 1))
  b[67] = 7
  assert(checked(b, 1))
  b[58] = 0
  b[66] = -4
  assert(checked(b, 1))
  b[75] = 7
  assert(!checked(b, 1))
  b[66] = b[67] = 0
  b[83] = 3
  assert(!moves(b, 1, 83).some((m) => m.to === 67))
  b[75] = 0
  assert(moves(b, 1, 83).some((m) => m.to === 67))
})
