// Invoke once per backend to isolate peak process RSS. See phase9.md.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import {
  analyze,
  compileNetwork,
  compileEvaluation,
  phase5Weights,
  iccs,
  formatFen,
} from '../engine/index.ts'
import { loadEngine } from '../src/wasm.ts'
import { positions } from './positions.ts'

const [engine, workers = '1', profile = 'classic'] = process.argv.slice(2)
if (!['ts', 'native', 'scalar', 'wasm'].includes(engine)) throw new Error('Unknown backend')
if (!['classic', 'nnue', 'deep'].includes(profile)) throw new Error('Unknown evaluation')
const nnue = profile === 'deep' ? 'deep' : profile === 'nnue'
const base = process.env.YIJING_BASE
if (base && profile !== 'classic') throw new Error('The baseline is classic only')
const wasm =
  engine === 'wasm' ? loadEngine(new Uint8Array(readFileSync((base ?? '.') + '/src/yijing.wasm'))) : null
const evaluator =
  nnue && engine === 'ts'
    ? compileEvaluation(
        phase5Weights,
        compileNetwork(
          JSON.parse(
            readFileSync(profile === 'deep' ? 'engine/phase10.json' : 'engine/phase8.json', 'utf8'),
          ),
        ),
      )
    : undefined
const queries = []
for (const timeMs of [0, 150]) {
  for (let round = -1; round < 5; round++) {
    for (const p of positions) queries.push({ ...p, round, depth: timeMs ? 7 : 4, timeMs })
  }
}
const binary =
  engine === 'scalar'
    ? 'rust/target/scalar/release/examples/measure'
    : (base ?? '.') + '/rust/target/release/examples/measure'
const native =
  engine === 'ts' || wasm
    ? null
    : execFileSync(
        binary,
        queries.map((q) =>
          [workers, nnue === 'deep' ? 2 : +nnue, q.depth, q.timeMs, formatFen(q.board, q.side)].join(
            ' ',
          ),
        ),
        {
          stdio: ['ignore', 'pipe', 'inherit'],
          encoding: 'utf8',
        },
      )
        .trim()
        .split('\n')
const samples = queries.map(({ board, side, name, round, depth, timeMs }, i) => {
  const meta = { name, round, timeMs }
  if (native) {
    const [move, score, done, nodes, ms, peakKiB] = native[i].split(' ')
    return { ...meta, move, score: +score, depth: +done, nodes: +nodes, ms: +ms, peakKiB: +peakKiB }
  }
  const start = performance.now()
  const r = wasm
    ? wasm(board, side, depth, timeMs, nnue)
    : analyze(board, side, { depth, timeMs: timeMs || Infinity, evaluator })
  const ms = performance.now() - start
  return {
    ...meta,
    move: iccs(r.move!),
    score: r.score,
    depth: r.depth,
    nodes: r.nodes,
    ms,
    peakKiB: process.resourceUsage().maxRSS,
    linearBytes: 'memoryBytes' in r ? r.memoryBytes : undefined,
  }
})
function summarize(timeMs: number) {
  const rounds = Array.from({ length: 5 }, (_, i) => {
    const rows = samples.filter((s) => s.timeMs === timeMs && s.round === i)
    const ms = rows.reduce((a, s) => a + s.ms, 0)
    const nodes = rows.reduce((a, s) => a + s.nodes, 0)
    return {
      ms,
      nodes,
      nps: Math.round((nodes * 1000) / ms),
      depth: rows.reduce((a, s) => a + s.depth, 0) / rows.length,
    }
  })
  const median = (key: keyof (typeof rounds)[number]) =>
    rounds.map((r) => r[key]).sort((a, b) => a - b)[2]
  return { ms: median('ms'), nps: median('nps'), depth: median('depth'), nodes: median('nodes'), rounds }
}
console.log(
  JSON.stringify(
    {
      engine,
      baseline: base ? '540eeb8' : undefined,
      workers: +workers,
      profile,
      cpu: cpus()[0].model,
      node: process.version,
      peakKiB: Math.max(...samples.map((r) => r.peakKiB)),
      depth4: summarize(0),
      ms150: summarize(150),
      samples,
    },
    null,
    2,
  ),
)
