import test from 'node:test'
import assert from 'node:assert/strict'
import {
  C,
  H,
  K,
  P,
  R,
  analyze,
  checked,
  initial,
  moves,
  parseFen,
  play,
  probeEndgame,
  type Board,
  type Endgame,
} from '../engine/index.ts'

// Verify the table by looking forward through every legal successor. This uses
// neither the generator's state ids nor its predecessor lists.
function forward(board: Board, side: number): Endgame {
  let win = Infinity,
    loss = 0,
    draw = false
  for (const m of moves(board, side)) {
    const child = probeEndgame(play(board, m), -side)
    assert.ok(child)
    if (child.plies === null) draw = true
    else if (child.outcome === 'loss') win = Math.min(win, 1 + child.plies)
    else loss = Math.max(loss, 1 + child.plies)
  }
  if (win < Infinity) return { outcome: 'win', plies: win }
  if (draw) return { outcome: 'draw', plies: null }
  return { outcome: 'loss', plies: loss }
}

test('all three-piece entries agree with legal successors, including color reversal', () => {
  const palace = [3, 4, 5, 12, 13, 14, 21, 22, 23]
  let valid = 0
  for (const piece of [R, H, C, P])
    for (const r of palace)
      for (const k of palace) {
        for (let a = 0; a < 90; a++) {
          if (a === r + 63 || a === k) continue
          const b: Board = Array(90).fill(0)
          b[r + 63] = K
          b[k] = -K
          b[a] = piece
          for (const side of [1, -1]) {
            const hit = probeEndgame(b, side)
            const impossiblePawn = piece === P && (a >= 63 || (a >= 45 && (a % 9) % 2 === 1))
            if (impossiblePawn || checked(b, -side)) {
              assert.equal(hit, undefined)
              continue
            }
            assert.deepEqual(hit, forward(b, side))
            assert.deepEqual(
              hit,
              probeEndgame(
                b
                  .slice()
                  .reverse()
                  .map((p) => -p),
                -side,
              ),
            )
            valid++
          }
        }
      }
  assert.equal(valid, 33921)
})

test('table wins and draws take effect at one ply and respect budgets', () => {
  const { board } = parseFen('4k4/9/9/9/9/9/P8/9/9/3K5 w')
  const solved = analyze(board, 1, { depth: 1 })
  assert.equal(solved.score, 99981)
  assert.ok(solved.move && solved.endgameHits > 0)
  assert.deepEqual(probeEndgame(play(board, solved.move), -1), { outcome: 'loss', plies: 18 })
  assert.equal(analyze(board, 1, { depth: 1, endgame: false }).endgameHits, 0)
  const limited = analyze(board, 1, { maxNodes: 1 })
  assert.equal(limited.score, null)
  assert.ok(limited.stopped)
  const draw = parseFen('4k4/9/9/9/9/9/C8/9/9/3K5 w')
  assert.equal(analyze(draw.board, 1).score, 0)
  assert.deepEqual(probeEndgame(parseFen('4k4/9/9/9/9/9/9/9/9/3K5 w').board, 1), {
    outcome: 'draw',
    plies: null,
  })
  assert.equal(probeEndgame(initial, 1), undefined)
  assert.equal(probeEndgame(parseFen('4k4/9/9/9/9/9/9/9/9/3KA4 w').board, 1), undefined)
})

test('a capture into the solved class can expose a long forced win', () => {
  const { board } = parseFen('4k4/9/9/9/p8/P8/9/9/9/3K5 w')
  const result = analyze(board, 1, { depth: 1 })
  assert.ok(result.move && result.endgameHits > 0)
  assert.deepEqual(result.move, { from: 45, to: 36 })
  const next = probeEndgame(play(board, result.move), -1)
  assert.ok(next && next.outcome === 'loss' && next.plies !== null)
  assert.equal(result.score, 99999 - next.plies)
})
