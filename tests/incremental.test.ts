import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluate, initial, moves, parseFen, play } from '../engine/index.ts'
import { SearchPosition } from '../engine/evaluation.ts'

test('incremental evaluation matches a full rescan through captures and undo', () => {
  let seed = 317
  const starts = [initial, parseFen('3k5/9/2p6/2PP1n3/2N1P4/4p4/1C2c4/9/9/4K4 w').board]
  for (const start of starts) {
    for (let game = 0; game < 10; game++) {
      const position = new SearchPosition(start)
      const path = []
      let side = 1
      for (let ply = 0; ply < 120; ply++) {
        const list = moves(position.board, side)
        if (!list.length) break
        seed = (seed * 16807) % 2147483647
        const m = list[seed % list.length]
        const before = position.board.slice()
        const captured = position.make(m)
        path.push({ m, before, captured })
        assert.deepEqual(position.board, play(before, m))
        side = -side
        assert.equal(position.score(side), evaluate(position.board, side))
      }
      for (const { m, before, captured } of path.reverse()) {
        position.undo(m, captured)
        side = -side
        assert.deepEqual(position.board, before)
        assert.equal(position.score(side), evaluate(before, side))
      }
      assert.deepEqual(position.board, start)
    }
  }
})
