// Alternate which engine runs first. Use the reference checkout itself,
// since feature switches do not reconstruct another version's table policy.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { analyze, iccs, play, solve, type Board } from '../engine/index.ts'
import { positions, validationOpenings } from './positions.ts'
import { records, replay, phase4Defenses } from './corpus.ts'

const [file, ms = '60', repeat = '6'] = process.argv.slice(2)
const timeMs = Number(ms),
  runs = Number(repeat)
if (
  !file ||
  !Number.isSafeInteger(timeMs) ||
  timeMs < 1 ||
  !Number.isSafeInteger(runs) ||
  runs < 2 ||
  runs % 2
)
  throw new Error('Usage: node tools/compare.ts <trusted-reference-module> [ms] [even-runs]')
const reference: typeof analyze = (await import(pathToFileURL(resolve(file)).href)).analyze
if (typeof reference !== 'function') throw new Error('Expected reference analyze()')
const engines = { reference, candidate: analyze }
const names = ['reference', 'candidate'] as const
type Name = (typeof names)[number]
const risks = phase4Defenses.map(([source, game, ply]) => ({
  source,
  game,
  ply,
  ...replay(records(source)[game - 1], ply),
}))
function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  return (sorted[(sorted.length >> 1) - 1] + sorted[sorted.length >> 1]) / 2
}
function fixed(name: Name) {
  const rows = positions.map(({ name: position, board, side }) => {
    const a = engines[name](board, side, { depth: 5 })
    return {
      position,
      move: iccs(a.move!),
      score: a.score,
      nodes: a.nodes,
      qNodes: a.qNodes,
      ttHits: a.ttHits,
      guardNodes: a.guardNodes ?? 0,
      ttReplacements: a.ttReplacements,
      elapsedMs: a.elapsedMs,
    }
  })
  return { rows, elapsedMs: rows.reduce((s, r) => s + r.elapsedMs, 0) }
}
function timed(name: Name, board: Board, side: number) {
  const a = engines[name](board, side, { depth: 7, timeMs })
  return {
    move: a.move!,
    depth: a.depth,
    ms: a.elapsedMs,
    forecast: a.stopReason === 'forecast',
    guard: a.guardRefutations ?? 0,
  }
}
function summaries() {
  return {
    fixed: [] as ReturnType<typeof fixed>[],
    depth: [] as number[][],
    duration: [] as number[],
    forecastStops: 0,
    refutations: 0,
    defense: risks.map(({ source, game, ply }) => ({
      source,
      game,
      ply,
      misses: 0,
      moves: [] as string[],
      depths: [] as number[],
    })),
  }
}
const data = { reference: summaries(), candidate: summaries() }
for (const name of names) fixed(name)
for (let run = 0; run < runs; run++) {
  const order = run % 2 ? [...names].reverse() : names
  for (const name of order) {
    data[name].fixed.push(fixed(name))
    data[name].depth.push([])
  }
  for (const [i, { board, side }] of validationOpenings.entries()) {
    for (const name of i % 2 ? [...order].reverse() : order) {
      const a = timed(name, board, side)
      const d = data[name]
      d.depth[run].push(a.depth)
      d.duration.push(a.ms)
      d.forecastStops += Number(a.forecast)
      d.refutations += a.guard
    }
  }
  for (const [i, { board, side }] of risks.entries()) {
    for (const name of i % 2 ? [...order].reverse() : order) {
      const a = timed(name, board, side)
      const row = data[name].defense[i]
      row.moves.push(iccs(a.move))
      row.depths.push(a.depth)
      const next = play(board, a.move)
      if (solve(side === 1 ? next.reverse().map((p) => -p) : next, 2)) row.misses++
    }
  }
}
function report(name: Name) {
  const d = data[name],
    depth = d.depth.flat()
  const timesMs = d.fixed.map((r) => r.elapsedMs)
  const rows = d.fixed[0].rows.map(({ elapsedMs, ...r }, i) => ({
    ...r,
    medianMs: median(d.fixed.map((v) => v.rows[i].elapsedMs)),
  }))
  return {
    fixed: { rows, timesMs, medianMs: median(timesMs), nodes: rows.reduce((s, r) => s + r.nodes, 0) },
    openings: {
      depth: d.depth,
      count: depth.length,
      meanDepth: depth.reduce((a, b) => a + b, 0) / depth.length,
      atLeastFour: depth.filter((v) => v >= 4).length,
      meanMs: d.duration.reduce((a, b) => a + b, 0) / depth.length,
      maxMs: Math.max(...d.duration),
      forecastStops: d.forecastStops,
      refutations: d.refutations,
    },
    defense: d.defense,
  }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      timeMs,
      runs,
      reference: report('reference'),
      candidate: report('candidate'),
    },
    null,
    2,
  ),
)
