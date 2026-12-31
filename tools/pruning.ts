// Reproduce the selective-search comparison without loading executable code
// from another checkout. Compare each profile with its own non-selective search.
import { analyze, iccs, type Limits } from '../engine/index.ts'
import { records, replay, type Archive } from './corpus.ts'
import { defensiveTactics, tactics } from './tactics.ts'

// Freeze the evaluation and horizon policy from the pruning experiments.
const legacy = {
  mateGuard: false,
  see: false,
  endgame: false,
  strategy: false,
  defenseMode: 'classic' as const,
}
const profiles: Record<string, Limits> = {
  phase2: { nullMargin: 0, lmrMargin: 70, defenseExtension: false },
  extension: { nullMargin: 0, lmrMargin: 70, defenseExtension: true },
  small: { nullMargin: 15, lmrMargin: 105, defenseExtension: true },
  medium: { nullMargin: 35, lmrMargin: 105, defenseExtension: true },
  candidate: { defenseExtension: true },
}
const suites: [Archive, number, number][] = [
  ['7688e76', 4, 3],
  ['d9172c5', 4, 3],
  ['7688e76', 5, 10],
]
function sample(source: Archive, depth: number, stride: number) {
  const cases = records(source).flatMap((tokens, i) => {
    const selected = []
    for (let ply = 11; ply < tokens.length - 2; ply++) {
      if (ply % stride !== i % stride) continue
      const { board, side } = replay(tokens, ply)
      selected.push({ board, side, game: i + 1, ply })
    }
    return selected
  })
  function search(limits: Limits) {
    return cases.map(({ board, side }) => {
      const { move, score, nodes } = analyze(board, side, { depth, ...legacy, ...limits })
      return { move: iccs(move!), score, nodes }
    })
  }
  const references = [false, true].map((defenseExtension) =>
    search({ defenseExtension, nullMove: false, lmr: false }),
  )
  const results = Object.entries(profiles).map(([profile, limits]) => {
    const reference = references[Number(limits.defenseExtension)]
    const rows = search(limits)
    const differences = rows.flatMap(({ move, score }, i) => {
      const expected = reference[i]
      if (move === expected.move && score === expected.score) return []
      const { game, ply } = cases[i]
      return [{ game, ply, move, score, expectedMove: expected.move, expectedScore: expected.score }]
    })
    const nodes = rows.reduce((n, row) => n + row.nodes, 0)
    const referenceNodes = reference.reduce((n, row) => n + row.nodes, 0)
    console.error(source, depth, profile, differences.length, '/', cases.length, nodes)
    return { profile, nodes, referenceNodes, differences }
  })
  return { source, depth, stride, count: cases.length, results }
}
const reports = suites.map(([source, depth, stride]) => sample(source, depth, stride))
const summary = Object.entries(profiles).map(([profile, limits]) => {
  const rows = reports.map((r) => r.results.find((s) => s.profile === profile)!)
  const attacks = tactics({ ...legacy, ...limits }),
    defenses = defensiveTactics({ ...legacy, ...limits })
  return {
    profile,
    limits,
    nodes: rows.reduce((n, r) => n + r.nodes, 0),
    differences: rows.reduce((n, r) => n + r.differences.length, 0),
    attacks: attacks.filter((t) => t.passed).length,
    defenses: defenses.filter((t) => t.passed).length,
  }
})
console.log(JSON.stringify({ node: process.version, summary, reports }, null, 2))
