import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { analyzeArgs } from '../engine/cli.ts'
import {
  analyze,
  moves,
  play,
  explainEvaluation,
  formatFen,
  iccs,
  phase5Weights,
} from '../engine/index.ts'
import { dataset } from '../tools/dataset.ts'
import { matchOpenings } from '../tools/positions.ts'
import { loadProfile, readProfile } from '../tools/profile.ts'
import { neuralEngine, generateArchive, type Archive } from '../tools/selfplay.ts'

const path = (file: string) => fileURLToPath(new URL('../' + file, import.meta.url))
const model = path('engine/phase8.json')
const profile = readProfile(model)

test('command-line search uses the same opt-in model for diagnostics and search', () => {
  const { evaluator } = profile
  assert.ok(evaluator?.network)
  assert.deepEqual(evaluator.weights, phase5Weights)
  assert.equal(loadProfile(), undefined)
  assert.equal(loadProfile(path('benchmarks/phase7.json'))?.network, undefined)
  const { board, side } = matchOpenings.find(
    (p) => explainEvaluation(p.board, p.side, evaluator).neural !== 0,
  )!
  const fen = formatFen(board, side)
  const plain = analyzeArgs(['2', fen])
  assert.throws(() => analyzeArgs(['--nnue', '--network', model]), /Usage/)
  assert.equal(plain.nnue, false)
  assert.deepEqual(plain.staticEvaluation, explainEvaluation(board, side))
  const expected = analyze(board, side, { depth: 2, evaluator })
  for (const flag of [['--nnue'], ['--network', model]]) {
    const r = analyzeArgs([...flag, '2', fen])
    assert.equal(r.nnue, true)
    assert.deepEqual(r.staticEvaluation, explainEvaluation(board, side, evaluator))
    assert.equal(r.bestmove, iccs(expected.move!))
    assert.equal(r.score, expected.score)
    assert.equal(r.nodes, expected.nodes)
  }
})

test('neural self-play archives contain the exact model for standalone replay', () => {
  const args = ['99', '1', '1', '800', '2', model]
  const archive: Archive = JSON.parse(JSON.stringify(generateArchive(args)))
  assert.equal(archive.engine, neuralEngine)
  assert.deepEqual(archive.network, profile.network)
  assert.deepEqual(archive.weights, phase5Weights)
  const { stats, rows } = dataset(archive, true)
  assert.equal(stats.unfinished, 24)
  assert.equal(stats.unlabeled, 48)
  assert.equal(rows.train.length, 0)
  assert.throws(() => dataset({ ...archive, network: undefined }), /archive header/)
  assert.throws(() => dataset({ ...archive, weights: undefined }), /archive header/)
  assert.throws(() => dataset({ ...archive, network: { ...archive.network!, bias: [] } }), /NNUE/)
})

test('an interrupted NNUE iteration retains only the last completed score', () => {
  const { board, side } = matchOpenings[2]
  const { evaluator } = profile
  const complete = analyze(board, side, { depth: 3, evaluator })
  const budget = analyze(board, side, { depth: 3, evaluator, maxNodes: complete.nodes - 1 })
  const previous = analyze(board, side, { depth: 2, evaluator })
  assert.equal(budget.stopReason, 'nodes')
  assert.equal(budget.depth, 2)
  assert.equal(budget.score, previous.score)
  assert.deepEqual(budget.move, previous.move)
  assert.equal(budget.completedNodes, previous.nodes)
})

test('the v2 CLI and incremental TS search agree with full evaluation after captures and undo', () => {
  const file = path('engine/phase10.json')
  const { evaluator, candidateNetwork } = readProfile(file)
  assert.ok(evaluator?.network)
  assert.equal(candidateNetwork?.schema, 'yijing-nnue-v2')
  const { board, side } = matchOpenings[0]
  const result = analyzeArgs(['--network', file, '2', formatFen(board, side)])
  assert.equal(result.nnue, true)
  assert.deepEqual(result.staticEvaluation, explainEvaluation(board, side, evaluator))
  const frame = evaluator.network.createAccumulator(board)
  for (const m of moves(board, side)) {
    frame.make(m, board[m.from], board[m.to])
    assert.equal(frame.score(-side), explainEvaluation(play(board, m), -side, evaluator).neural)
    frame.undo()
    assert.equal(frame.score(side), result.staticEvaluation.neural)
  }
})
