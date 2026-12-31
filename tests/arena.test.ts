import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { create, defaults, makeMove } from '../src/game.ts'
import { pairedScore } from '../tools/pairs.ts'
import { line, matchOpenings } from '../tools/positions.ts'

test('all recorded games replay to the reported result, including continuations', () => {
  const report = JSON.parse(
    readFileSync(new URL('../benchmarks/arena-4198c43.json', import.meta.url), 'utf8'),
  )
  const extension = JSON.parse(
    readFileSync(new URL('../benchmarks/continuations.json', import.meta.url), 'utf8'),
  )
  assert.equal(report.games.length, 2 * matchOpenings.length)
  assert.deepEqual(pairedScore(report.games), report.paired)
  assert.equal(extension.continued.length, report.totals.unfinished)
  const totals = { win: 0, loss: 0, draw: 0, unfinished: 0 }
  for (const g of report.games) {
    const opening = matchOpenings.find((o) => o.name === g.opening)!
    const prefix = line(g.moves).history
    assert.deepEqual(prefix.slice(0, opening.history.length), opening.history)
    assert.equal(prefix.length - opening.history.length, g.candidateMoves + g.referenceMoves)
    const extra = extension.continued.find(
      (r: typeof g) => r.opening === g.opening && r.color === g.color,
    )
    assert.equal(!!extra, g.result === 'unfinished')
    if (extra) assert.equal(g.candidateMoves + g.referenceMoves, report.maxPlies)
    let state = create({ ...defaults, mode: 'local', minutes: 0 })
    for (const move of extra ? line(g.moves + ' ' + extra.extra).history : prefix) {
      const next = makeMove(state, move)
      assert.notEqual(next, state)
      state = next
    }
    assert.ok(state.result)
    assert.equal(state.result.reason, (extra ?? g).reason)
    const outcome = state.result.winner === 0 ? 'draw' : state.result.winner === g.color ? 'win' : 'loss'
    assert.equal(outcome, (extra ?? g).result)
    g.result = outcome
    totals[outcome]++
  }
  assert.deepEqual(totals, extension.totals)
  assert.deepEqual(pairedScore(report.games), extension.paired)
})
