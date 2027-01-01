import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, initial, parseFen } from '../engine/index.ts'
import { defensiveTactics } from '../tools/tactics.ts'
import { matchOpenings } from '../tools/positions.ts'
import { pairedScore } from '../tools/pairs.ts'

test('three-ply search avoids two-move forced losses in both orientations', () => {
  const outcomes = defensiveTactics()
  assert.equal(outcomes.length, 24)
  for (const r of outcomes) assert.ok(r.passed, JSON.stringify(r))
  assert.ok(outcomes.some((r) => (r.defenseExtensions ?? 0) > 0))
})

test('pruning margins preserve the full-depth choice in historical disagreements', () => {
  const cases = [
    { fen: 'r1bakab2/9/9/4C4/p3c1p2/4p3P/P2c2P2/4B4/4AN3/R1B1KA3 b', depth: 4 },
    { fen: 'r2akab2/1R1n4r/2c1b1n2/p1p1p1p1p/9/2P6/P3P1PcP/N3C1NC1/9/2BAKAB1R w', depth: 5 },
  ]
  for (const { fen, depth } of cases) {
    const { board, side } = parseFen(fen)
    const ref = analyze(board, side, { depth, nullMove: false, lmr: false })
    const result = analyze(board, side, { depth })
    assert.deepEqual(result.move, ref.move)
    assert.equal(result.score, ref.score)
  }
  for (const invalid of [{ nullMargin: -1 }, { lmrMargin: 1.5 }, { lmrMargin: NaN }])
    assert.throws(() => analyze(initial, 1, invalid), RangeError)
})

test('extended match book has distinct positions and pair accounting excludes incomplete openings', () => {
  assert.equal(matchOpenings.length, 24)
  assert.equal(new Set(matchOpenings.map((o) => o.name)).size, 24)
  assert.equal(new Set(matchOpenings.map((o) => o.side + ':' + o.board.join())).size, 24)
  const games = [
    { opening: 'A', color: 1, result: 'win' },
    { opening: 'B', color: -1, result: 'loss' },
    { opening: 'A', color: -1, result: 'draw' },
    { opening: 'B', color: 1, result: 'draw' },
    { opening: 'C', color: -1, result: 'unfinished' },
    { opening: 'C', color: 1, result: 'win' },
  ] as const
  assert.deepEqual(pairedScore([...games]), {
    count: 2,
    excluded: 1,
    scoreRate: 0.5,
    interval95: [0.25, 0.75],
  })
  assert.throws(() => pairedScore([games[0], games[0]]))
  assert.equal(pairedScore([games[1]]).scoreRate, null)
})
