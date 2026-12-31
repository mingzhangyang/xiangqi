import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  analyze,
  compileEvaluation,
  formatFen,
  iccs,
  initial,
  moves,
  parseFen,
} from '../engine/index.ts'
import { dataset, group, splits } from '../tools/dataset.ts'
import { learn } from '../tools/learn.ts'
import { key } from '../tools/model.ts'
import { selfplay, defaultsForTraining, validate, type Archive } from '../tools/selfplay.ts'
import { defensiveTactics, tactics } from '../tools/tactics.ts'

const archive = (): Archive =>
  JSON.parse(readFileSync(new URL('../benchmarks/phase7-games.json', import.meta.url), 'utf8'))
const stored = JSON.parse(readFileSync(new URL('../benchmarks/phase7.json', import.meta.url), 'utf8'))

test('canonical FEN with turn round-trips both colors and detects damaged boards', () => {
  for (const side of [1, -1])
    assert.deepEqual(parseFen(formatFen(initial, side)), { board: initial, side })
  assert.throws(() => formatFen(initial.slice(1), 1))
  assert.throws(() => formatFen(initial, 0))
  assert.throws(() => formatFen(Array(90).fill(0), 1))
  assert.throws(() => formatFen([8, ...initial.slice(1)], 1))
})

test('seeded self-play reproduces moves, scores and node budgets, honoring cutoffs', () => {
  const data = archive()
  assert.deepEqual(data.config, defaultsForTraining)
  assert.deepEqual(selfplay(data.config, 0), data.games[0])
  const config = { ...data.config, limit: 3, nodes: 1 }
  const short = selfplay(config, 0)
  assert.equal(short.winner, null)
  assert.equal(short.reason, 'limit')
  assert.equal(short.trace.length, 3)
  assert.ok(short.trace.every(([, s, d, n]) => s === null && d === 0 && n === 1))
  assert.notDeepEqual(short.prefix, selfplay({ ...config, seed: 55555 }, 0).prefix)
  for (const patch of [{ seed: 0 }, { nodes: 0 }, { limit: -1 }, { depth: 65 }, { rounds: NaN }])
    assert.throws(() => validate({ ...config, ...patch }), RangeError)
})

test('archive rejects missing games, illegal moves, false outcomes and bad analysis records', () => {
  const data = archive()
  const broken = () => structuredClone(data)
  const missing = broken()
  missing.games.pop()
  assert.throws(() => dataset(missing), /header or length/)
  const first = data.games[0]
  const tampered = broken()
  tampered.games[0].prefix[0] = 'a0a0'
  assert.throws(() => dataset(tampered), /opening or seed/)
  const illegal = broken()
  illegal.games[0].trace[0][0] = 'a0a0'
  assert.throws(() => dataset(illegal), /Illegal move/)
  const falseResult = broken()
  falseResult.games[0].winner = 0
  assert.notEqual(first.winner, 0)
  assert.throws(() => dataset(falseResult), /Outcome mismatch/)
  const invalid = broken()
  invalid.games[0].trace[0][3] = data.config.nodes + 1
  assert.throws(() => dataset(invalid), /Invalid search record/)
  const incorrect = broken()
  incorrect.games[0].trace[0][1] = 1234
  assert.throws(() => dataset(incorrect, true), /Search mismatch/)
})

test('the complete split and outcome training reproduce without game, color or mirror leakage', () => {
  const data = archive()
  const { rows, report } = learn(data)
  assert.deepEqual(report.stats, stored.stats)
  assert.deepEqual(report.weights, stored.weights)
  assert.deepEqual(report.scales, stored.scales)
  assert.equal(report.source, stored.source)
  const openings = new Map<string, string>(),
    seen = new Set<string>()
  let emitted = 0
  for (const split of splits) {
    const metrics = report.results[split]
    assert.equal(metrics.sha256, stored.results[split].sha256)
    assert.ok(Math.abs(metrics.calibratedPrior.mse - stored.results[split].calibratedPrior.mse) < 1e-10)
    assert.ok(
      Math.abs(metrics.calibratedCandidate.mse - stored.results[split].calibratedCandidate.mse) < 1e-10,
    )
    assert.ok(Math.abs(metrics.candidate.mse - stored.results[split].candidate.mse) < 1e-10)
    for (const r of rows[split]) {
      const game = data.games[r.gameId - 1]
      assert.notEqual(game.winner, null)
      assert.equal(r.split, split)
      assert.equal(group(r.gameId - 1), split)
      assert.equal(openings.get(game.opening) ?? split, split)
      openings.set(game.opening, split)
      const { board, side } = parseFen(r.fen)
      assert.equal(r.side, side)
      assert.equal(r.wdl, game.winner! * side || 0)
      assert.equal(r.move, game.trace[r.ply - game.prefix.length][0])
      assert.ok(moves(board, side).some((m) => iccs(m) === r.move))
      const k = key(board, side)
      assert.ok(!seen.has(k))
      seen.add(k)
      emitted++
    }
  }
  const { decisions, unlabeled, incompleteDepth, duplicates } = report.stats
  assert.equal(emitted + unlabeled + incompleteDepth + duplicates, decisions)
  assert.equal(openings.size, 24)
  assert.equal(report.stats.unfinished, 1)
  assert.equal(report.stats.unlabeled, data.config.limit)
})

test('self-trained weights load for tactics and the next generation of games', () => {
  const evaluator = compileEvaluation(stored.weights)
  assert.ok(tactics({ evaluator }).every((r) => r.passed))
  assert.ok(defensiveTactics({ evaluator }).every((r) => r.passed))
  const g = selfplay({ ...defaultsForTraining, limit: 3 }, 0, evaluator)
  const data = archive()
  const { board, side } = parseFen(formatFen(initial, 1))
  assert.ok(analyze(board, side, { depth: 2, evaluator }).move)
  assert.deepEqual(g.prefix, data.games[0].prefix)
  assert.notDeepEqual(g.trace, data.games[0].trace.slice(0, 3))
})
