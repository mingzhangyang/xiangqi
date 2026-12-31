import { analyze, defense, iccs, parseFen, play, type Board, type Limits } from '../engine/index.ts'
import { puzzles } from '../src/puzzles.ts'

const rotate = (b: Board) =>
  b
    .slice()
    .reverse()
    .map((p) => -p)
const cases = [
  ...puzzles,
  { title: '单车困毙', ...parseFen('4k4/8R/9/9/9/9/9/9/9/3K5 w'), limit: 1 },
  // Five plies before mate in both losses to d9172c5. Normalize the attacker to Red.
  { title: '顺炮 · 双车', ...parseFen('rn1akab1C/4n4/4R4/9/p8/8P/2R6/9/4N4/r2AKAB2 w'), limit: 3 },
  {
    title: '顺炮 · 应将反杀',
    ...parseFen('2bakacC1/4n4/9/4R4/2b6/3p4P/P1n1P1r2/2N2R3/4r4/2BAKAB2 w'),
    limit: 3,
  },
]

// The search must find a move. Only the independent puzzle solver judges it.
export function tactics(features: Pick<Limits, 'pvs' | 'lmr' | 'nullMove'> = {}) {
  return cases.flatMap(({ title, board, limit }) =>
    [1, -1].map((side) => {
      const start = side === 1 ? board : rotate(board)
      const { move, depth, score, nodes } = analyze(start, side, { depth: 2 * limit - 1, ...features })
      const next = move && play(start, move)
      const passed = !!next && !defense(side === 1 ? next : rotate(next), limit - 1)
      return { title, side, limit, move: move && iccs(move), depth, score, nodes, passed }
    }),
  )
}
