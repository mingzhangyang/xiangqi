import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { formatFen } from '../engine/index.ts'
import { line, validationOpenings } from '../tools/positions.ts'
import { continuations } from '../tools/continuations10.ts'

const read = (file: string) => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'))

test('the loss review covers each defeat, with legal PVs from the exact recorded position', () => {
  const { archives, config } = read('benchmarks/phase10-review.json')
  assert.deepEqual(
    archives.map((a: { file: string }) => a.file),
    ['benchmarks/phase9-fairy.json', 'benchmarks/phase10-fairy.json'],
  )
  for (const { file, found, losses } of archives) {
    const { games } = read(file)
    const ids = games.flatMap((g: { result: string }, i: number) => (g.result === 'loss' ? [i + 1] : []))
    assert.deepEqual(
      losses.map((r: { game: number }) => r.game),
      ids,
    )
    let count = 0
    for (const r of losses) {
      const game = games[r.game - 1]
      const tokens = game.moves.split(' ')
      assert.equal(r.opening, game.opening)
      assert.equal(r.color, game.color)
      assert.ok(r.inspected > 0 && r.inspected <= config.maxDecisions)
      if (!r.ply) continue
      count++
      const history = tokens.slice(0, r.ply - 1)
      const { board, side } = line(history.join(' '))
      assert.equal(side, game.color)
      assert.equal(formatFen(board, side), r.fen)
      assert.equal(r.original.pv.split(' ')[0], tokens[r.ply - 1])
      assert.notEqual(r.alternative.pv.split(' ')[0], tokens[r.ply - 1])
      assert.ok(r.alternative.score - r.original.score >= config.threshold)
      for (const branch of [r.original, r.alternative]) {
        assert.ok(branch.depth === config.verify || Math.abs(branch.score) === 10000)
        line([...history, branch.pv].join(' '))
      }
    }
    assert.equal(count, found)
  }
})

test('the longer rematch starts at 24 distinct continuations outside the original book', () => {
  const variants = continuations()
  const previous = new Set(validationOpenings.map((p) => formatFen(p.board, p.side)))
  const fresh = variants.map((p) => formatFen(p.board, p.side))
  assert.equal(new Set(fresh).size, 24)
  assert.ok(fresh.every((fen) => !previous.has(fen)))
  variants.forEach(({ history }, i) => {
    const original = validationOpenings[i].history
    assert.deepEqual(history.slice(0, -4), original)
  })
})
