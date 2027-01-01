// Replay every recorded move independently with the unchanged web referee.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { create, defaults, makeMove } from '../src/game.ts'
import { iccs } from '../engine/index.ts'
import { continuations } from './continuations10.ts'
import { validationOpenings } from './positions.ts'
import { parseUciMove } from './uci.ts'
import { pairedScore } from './pairs.ts'

for (const file of process.argv.slice(2)) {
  const report = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(['validation', 'continuations'].includes(report.suite))
  const book = report.suite === 'continuations' ? continuations() : validationOpenings
  assert.equal(report.games.length, book.length * 2)
  const totals = { win: 0, loss: 0, draw: 0, unfinished: 0 }
  let plies = 0
  for (const g of report.games) {
    const opening = book.find((o) => o.name === g.opening)!
    const tokens: string[] = g.moves.split(' ')
    assert.deepEqual(tokens.slice(0, opening.history.length), opening.history.map(iccs))
    let game = create({ ...defaults, mode: 'local', minutes: 0 })
    for (const token of tokens) {
      const next = makeMove(game, parseUciMove(token, false))
      assert.notEqual(next, game, token)
      game = next
    }
    plies += tokens.length
    assert.equal(g.candidateMoves + g.referenceMoves, tokens.length - opening.history.length)
    assert.ok(tokens.length - opening.history.length <= report.maxPlies)
    const verdict = !game.result
      ? 'unfinished'
      : !game.result.winner
        ? 'draw'
        : game.result.winner === g.color
          ? 'win'
          : 'loss'
    totals[verdict]++
    assert.equal(g.result, verdict)
    assert.equal(g.reason, game.result?.reason ?? '达到测试步数上限')
  }
  assert.deepEqual(totals, report.totals)
  assert.deepEqual(pairedScore(report.games), report.paired)
  assert.equal(report.paired.count, book.length)
  assert.equal(report.scoreRate, report.paired.scoreRate)
  console.log(file, { plies, totals })
}
