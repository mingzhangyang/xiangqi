import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, iccs, moves, play, solve, type Move } from '../engine/index.ts'
import { records, replay, phase4Defenses } from '../tools/corpus.ts'

test('four plies prevent the two-move losses found in timed phase-four games', () => {
  for (const [source, game, ply] of phase4Defenses) {
    const tokens = records(source)[game - 1]
    const { board, side } = replay(tokens, ply)
    function refute(move: Move) {
      const next = play(board, move)
      return solve(side === 1 ? next.reverse().map((p) => -p) : next, 2)
    }
    const played = moves(board, side).find((m) => iccs(m) === tokens[ply])
    assert.ok(played && refute(played))
    const defense = analyze(board, side, { depth: 4, mateGuard: false }).move
    assert.ok(defense)
    assert.equal(refute(defense), undefined)
  }
})
