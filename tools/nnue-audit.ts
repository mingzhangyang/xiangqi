// Independent scalar oracle for the serialized model. Rotate the actual board
// for Black and sum uncompressed rows, without the engine's feature tables.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  analyze,
  compileEvaluation,
  compileNetwork,
  evaluate,
  explainEvaluation,
  iccs,
  initial,
  neuralScore,
  phase5Weights,
  play,
  type Board,
  type NetworkSpec,
} from '../engine/index.ts'
import { SearchPosition } from '../engine/evaluation.ts'
import { line, positions } from './positions.ts'
import type { Archive } from './selfplay.ts'

function reference(board: Board, { bias, hidden, input, output }: NetworkSpec) {
  function project(view: Board) {
    const sums = bias.slice()
    for (let i = 0; i < view.length; i++) {
      const p = view[i]
      if (!p) continue
      const plane = p > 0 ? p - 1 : 6 - p
      const file = 4 - Math.abs((i % 9) - 4)
      const row = (plane * 10 + Math.floor(i / 9)) * 5 + file
      for (let j = 0; j < hidden; j++) sums[j] += input[row * hidden + j]
    }
    return sums.reduce((s, v, j) => s + output[j] * Math.max(0, Math.min(256, v)), 0)
  }
  const red = project(board)
  const black = project(
    board
      .slice()
      .reverse()
      .map((p) => -p),
  )
  const magnitude = Math.min(96, Math.round(Math.abs(red - black) / 4096))
  return (red < black ? -magnitude : magnitude) || 0
}

function load() {
  const bytes = readFileSync(new URL('../engine/phase8.json', import.meta.url))
  const spec: NetworkSpec = JSON.parse(bytes.toString('utf8'))
  const network = compileNetwork(spec)
  const evaluator = compileEvaluation(phase5Weights, network)
  const archive: Archive = JSON.parse(
    readFileSync(new URL('../benchmarks/phase7-games.json', import.meta.url), 'utf8'),
  )
  const paths = archive.games.map(({ prefix, trace }) => {
    const { history } = line([...prefix, ...trace.map(([move]) => move)].join(' '))
    const boards = [initial]
    for (const move of history) boards.push(play(boards.at(-1)!, move))
    return { boards, history }
  })
  return { spec, network, evaluator, paths, sha256: createHash('sha256').update(bytes).digest('hex') }
}

type Fixture = ReturnType<typeof load>

export function audit({ spec, network, evaluator, paths, sha256 }: Fixture = load()) {
  let plies = 0,
    captures = 0,
    longest = 0,
    nonzero = 0,
    maxAbs = 0
  for (const { boards, history } of paths) {
    const p = new SearchPosition(initial, true, evaluator)
    const expected = boards.map((board) => {
      const residual = reference(board, spec)
      const total = evaluate(board, 1) + residual
      const terms = explainEvaluation(board, 1, evaluator)
      assert.equal(terms.neural, residual)
      assert.equal(terms.total, total)
      assert.equal(neuralScore(board, -1, network), -residual || 0)
      if (residual) nonzero++
      maxAbs = Math.max(maxAbs, Math.abs(residual))
      return total
    })
    function check(i: number) {
      assert.deepEqual(p.board, boards[i])
      assert.equal(p.score(1), expected[i])
      assert.equal(p.score(-1), -expected[i] || 0)
    }
    check(0)
    longest = Math.max(longest, history.length)
    for (const [i, move] of history.entries()) {
      const captured = p.make(move)
      assert.equal(captured, boards[i][move.to])
      if (captured) captures++
      check(i + 1)
      plies++
    }
    for (let i = history.length - 1; i >= 0; i--) {
      const move = history[i]
      p.undo(move, boards[i][move.to])
      check(i)
    }
  }
  return {
    sha256,
    hidden: spec.hidden,
    games: paths.length,
    plies,
    captures,
    undos: plies,
    longest,
    nonzero,
    maxAbs,
  }
}

// Time pure NNUE residuals on identical forward and reverse visits. Prebuilt
// boards keep move generation and classical evaluation out of both timings.
function residualPass({ paths, network }: Fixture, incremental: boolean) {
  let checksum = 0
  const start = performance.now()
  for (const { history, boards } of paths) {
    const acc = incremental ? network.createAccumulator(initial) : undefined
    for (let i = 0; i < history.length; i++) {
      const m = history[i]
      acc?.make(m, boards[i][m.from], boards[i][m.to])
      checksum += acc ? acc.score(1) : neuralScore(boards[i + 1], 1, network)
    }
    for (let i = history.length - 1; i >= 0; i--) {
      acc?.undo()
      checksum += acc ? acc.score(1) : neuralScore(boards[i], 1, network)
    }
  }
  return { elapsedMs: performance.now() - start, checksum }
}

function searchPass({ evaluator }: Fixture, enabled: boolean) {
  const rows = positions.map(({ name, board, side }) => {
    const a = analyze(board, side, { depth: 4, evaluator: enabled ? evaluator : undefined })
    assert.equal(a.depth, 4)
    return { name, move: iccs(a.move!), score: a.score, nodes: a.nodes, elapsedMs: a.elapsedMs }
  })
  return { rows, elapsedMs: rows.reduce((s, r) => s + r.elapsedMs, 0) }
}

// Warm up both variants before collecting interleaved pairs. Keep the
// order balanced so neither method consistently runs first.
const warmups = 3,
  rounds = 8
function alternate<T>(run: (enabled: boolean) => T) {
  for (let i = 0; i < warmups; i++) {
    run(false)
    run(true)
  }
  const samples: [T[], T[]] = [[], []]
  for (let round = 0; round < rounds; round++)
    for (const i of round % 2 ? [1, 0] : [0, 1]) samples[i].push(run(i === 1))
  return samples
}

function timings(samples: { elapsedMs: number }[]) {
  const timesMs = samples.map((r) => r.elapsedMs)
  const sorted = timesMs.slice().sort((a, b) => a - b)
  const mid = sorted.length / 2
  return { timesMs, medianMs: (sorted[mid - 1] + sorted[mid]) / 2 }
}

function searchStats(samples: ReturnType<typeof searchPass>[]) {
  const rows = samples[0].rows.map(({ elapsedMs, ...row }, i) => {
    for (const sample of samples) {
      const { elapsedMs: _, ...other } = sample.rows[i]
      assert.deepEqual(other, row)
    }
    return { ...row, medianMs: timings(samples.map((r) => r.rows[i])).medianMs }
  })
  return { ...timings(samples), nodes: rows.reduce((s, r) => s + r.nodes, 0), rows }
}

if (import.meta.main) {
  const fixture = load()
  const checks = audit(fixture)
  const [fresh, updates] = alternate((enabled) => residualPass(fixture, enabled))
  for (const pass of [...fresh, ...updates]) assert.equal(pass.checksum, fresh[0].checksum)
  const [baseline, candidate] = alternate((enabled) => searchPass(fixture, enabled))
  console.log(
    JSON.stringify(
      {
        node: process.version,
        warmups,
        rounds,
        checks,
        residuals: {
          visits: checks.plies * 2,
          checksum: fresh[0].checksum,
          rebuild: timings(fresh),
          incremental: timings(updates),
        },
        search: { depth: 4, default: searchStats(baseline), nnue: searchStats(candidate) },
      },
      null,
      2,
    ),
  )
}
