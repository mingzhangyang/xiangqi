import { analyze, iccs } from '../engine/index.ts'
import { positions } from './positions.ts'
import { tactics } from './tactics.ts'

const depth = Number(process.argv[2] ?? 4)
const runs = Number(process.argv[3] ?? 3)
if (!Number.isSafeInteger(runs) || runs < 1 || runs % 2 === 0)
  throw new Error('Expected positive odd run count')
function measure() {
  const results = positions.map(({ name, board, side }) => {
    const result = analyze(board, side, { depth })
    return { name, side, ...result, move: iccs(result.move!) }
  })
  const nodes = results.reduce((sum, r) => sum + r.nodes, 0)
  const elapsedMs = results.reduce((sum, r) => sum + r.elapsedMs, 0)
  return { nodes, elapsedMs, nps: Math.round((nodes * 1000) / elapsedMs), results }
}
measure() // warm up the VM, never share a transposition table between positions
const samples = Array.from({ length: runs }, measure)
const sorted = samples.slice().sort((a, b) => a.elapsedMs - b.elapsedMs)
const median = sorted[Math.floor(runs / 2)]
const tactical = tactics()
const passed = tactical.filter((t) => t.passed).length
console.log(
  JSON.stringify(
    {
      node: process.version,
      depth,
      runs,
      timesMs: samples.map((s) => s.elapsedMs),
      ...median,
      passed,
      total: tactical.length,
      tactical,
    },
    null,
    2,
  ),
)
if (passed !== tactical.length) process.exitCode = 1
