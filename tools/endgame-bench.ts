// Compare choices against exact three-piece outcomes. Exclude terminals and
// single legal replies, which cannot distinguish the two searches.
import { analyze, K, H, R, C, P, moves, play, probeEndgame, type Board } from '../engine/index.ts'

const palace = [3, 4, 5, 12, 13, 14, 21, 22, 23]
const metrics = () => ({ preserved: 0, optimal: 0, nodes: 0 })
function measure(piece: number) {
  const result = {
    piece,
    choices: 0,
    winning: 0,
    drawn: 0,
    losing: 0,
    phase3: metrics(),
    candidate: metrics(),
  }
  for (const r of palace)
    for (const k of palace)
      for (let a = 0; a < 90; a++) {
        if (a === r + 63 || a === k) continue
        const b: Board = Array(90).fill(0)
        b[r + 63] = K
        b[k] = -K
        b[a] = piece
        for (const side of [1, -1]) {
          const root = probeEndgame(b, side)
          if (!root || moves(b, side).length < 2) continue
          result.choices++
          if (root.outcome === 'win') result.winning++
          else if (root.outcome === 'loss') result.losing++
          else result.drawn++
          const expected = root.outcome === 'win' ? 'loss' : root.outcome === 'loss' ? 'win' : 'draw'
          for (const profile of ['phase3', 'candidate'] as const) {
            const current = profile === 'candidate'
            const { move, nodes } = analyze(b, side, {
              depth: 3,
              mateGuard: current,
              see: current,
              endgame: current,
            })
            const next = probeEndgame(play(b, move!), -side)!
            const counts = result[profile]
            counts.nodes += nodes
            if (next.outcome !== expected) continue
            counts.preserved++
            if (root.plies === null || next.plies === root.plies - 1) counts.optimal++
          }
        }
      }
  if (result.candidate.optimal !== result.choices)
    throw new Error('Suboptimal table choice for ' + piece)
  return result
}
const results = [R, H, C, P].map(measure)
console.log(JSON.stringify({ node: process.version, depth: 3, results }, null, 2))
