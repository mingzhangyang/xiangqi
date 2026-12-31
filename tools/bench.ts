import { readProfile } from './profile.ts'
import { parseArgs } from 'node:util'
import { analyze, iccs } from '../engine/index.ts'
import { positions } from './positions.ts'
import { defensiveTactics, tactics } from './tactics.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    weights: { type: 'string' },
    'no-mate-guard': { type: 'boolean' },
    'no-see': { type: 'boolean' },
    'no-endgame': { type: 'boolean' },
    'no-strategy': { type: 'boolean' },
    'defense-mode': { type: 'string', default: 'palace' },
    'no-pvs': { type: 'boolean' },
    'no-null-move': { type: 'boolean' },
    'no-lmr': { type: 'boolean' },
    'no-defense-extension': { type: 'boolean' },
  },
})
const defenseMode = values['defense-mode']
if (defenseMode !== 'classic' && defenseMode !== 'checks' && defenseMode !== 'palace')
  throw new Error('Unknown defense mode')
const { evaluator, candidateNetwork } = readProfile(values.weights)
const features = {
  mateGuard: !values['no-mate-guard'],
  see: !values['no-see'],
  endgame: !values['no-endgame'],
  strategy: !values['no-strategy'],
  defenseMode,
  pvs: !values['no-pvs'],
  nullMove: !values['no-null-move'],
  lmr: !values['no-lmr'],
  defenseExtension: !values['no-defense-extension'],
} as const
if (candidateNetwork && !features.strategy) throw new Error('NNUE requires strategy evaluation')
const depth = Number(positionals[0] ?? 4)
const runs = Number(positionals[1] ?? 3)
if (!Number.isSafeInteger(runs) || runs < 1 || runs % 2 === 0)
  throw new Error('Expected positive odd run count')
function measure() {
  const results = positions.map(({ name, board, side }) => {
    const result = analyze(board, side, { depth, ...features, evaluator })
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
const tactical = tactics({ ...features, evaluator })
const defenses = defensiveTactics({ ...features, evaluator })
const defended = defenses.filter((t) => t.passed).length
const passed = tactical.filter((t) => t.passed).length
console.log(
  JSON.stringify(
    {
      node: process.version,
      depth,
      features,
      candidateWeights: evaluator?.weights,
      candidateNetwork,
      runs,
      timesMs: samples.map((s) => s.elapsedMs),
      ...median,
      passed,
      total: tactical.length,
      tactical,
      defended,
      defenseTotal: defenses.length,
      defenses,
    },
    null,
    2,
  ),
)
if (passed !== tactical.length || defended !== defenses.length) process.exitCode = 1
