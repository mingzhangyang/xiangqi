import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { create, defaults, makeMove } from '../src/game.ts'
import { pairedScore } from '../tools/pairs.ts'
import { line, matchOpenings, openings, validationOpenings } from '../tools/positions.ts'

for (const [file, book, continuations] of [
  ['arena-4198c43', matchOpenings, true],
  ['arena-739e932', matchOpenings, false],
  ['phase3-validation', validationOpenings, false],
  ['arena-d300fab', validationOpenings, false],
  ['phase4-fairy-classic', openings, false],
  ['phase4-fairy-validation', validationOpenings, false],
  ['arena-31125ca', validationOpenings, false],
  ['phase5-fairy-validation', validationOpenings, false],
  ['phase6-fairy-validation', validationOpenings, false],
  ['phase7-fairy-validation', validationOpenings, false],
  ['phase7-vs-44b7a79', validationOpenings, false],
  ['phase8-fairy-validation', validationOpenings, false],
  ['phase8-baseline-fairy', validationOpenings, false],
  ['phase8-vs-3bbe211', validationOpenings, false],
  ['phase9-vs-057d9aa', validationOpenings, false],
  ['phase9-wasm-vs-057d9aa', validationOpenings, false],
  ['phase9-fairy', validationOpenings, false],
  ['phase9-wasm-fairy', validationOpenings, false],
  ['phase9-baseline-fairy', validationOpenings, false],
  ['arena-44b7a79', validationOpenings, false],
] as const) {
  test(file + ' games replay to the reported results, including continuations', () => {
    const report = JSON.parse(
      readFileSync(new URL('../benchmarks/' + file + '.json', import.meta.url), 'utf8'),
    )
    if (file.startsWith('phase8-')) {
      const training = JSON.parse(
        readFileSync(new URL('../benchmarks/phase8-training.json', import.meta.url), 'utf8'),
      )
      const baseline = file === 'phase8-baseline-fairy'
      assert.equal(report.candidateNetwork?.sha256, baseline ? undefined : training.modelSha256)
      assert.equal(report.timeMs, 60)
      assert.equal(report.maxPlies, 600)
      if (baseline) assert.equal(report.candidateWeights, undefined)
    }
    const extension = continuations
      ? JSON.parse(readFileSync(new URL('../benchmarks/continuations.json', import.meta.url), 'utf8'))
      : { ...report, continued: [] }
    assert.equal(report.games.length, 2 * book.length)
    assert.deepEqual(pairedScore(report.games), report.paired)
    assert.equal(extension.continued.length, report.totals.unfinished)
    const totals = { win: 0, loss: 0, draw: 0, unfinished: 0 }
    for (const g of report.games) {
      const opening = book.find((o) => o.name === g.opening)!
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
      const outcome =
        state.result.winner === 0 ? 'draw' : state.result.winner === g.color ? 'win' : 'loss'
      assert.equal(outcome, (extra ?? g).result)
      g.result = outcome
      totals[outcome]++
    }
    assert.deepEqual(totals, extension.totals)
    assert.deepEqual(pairedScore(report.games), extension.paired)
  })
}

test('validation starts from distinct positions even under file reflection', () => {
  const seen = new Set<string>()
  const remember = (b: number[]) => {
    seen.add(b.join())
    seen.add(b.map((_, i) => b[i + 8 - 2 * (i % 9)]).join())
  }
  for (const { board } of matchOpenings) remember(board)
  assert.equal(validationOpenings.length, 24)
  for (const { board } of validationOpenings) {
    assert.ok(!seen.has(board.join()))
    remember(board)
  }
})
