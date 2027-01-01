import {
  analyze,
  defense,
  iccs,
  parseFen,
  play,
  solve,
  type Board,
  type Limits,
} from '../engine/index.ts'
import { records, replay } from './corpus.ts'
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

type Analyze = (
  board: Board,
  side: number,
  limits: Limits,
) => Pick<ReturnType<typeof analyze>, 'move' | 'score' | 'depth' | 'nodes'> & {
  defenseExtensions?: number
}

// The search must find a move. Only the independent puzzle solver judges it.
export function tactics(features: SearchFeatures = {}, run: Analyze = analyze) {
  return cases.flatMap(({ title, board, limit }) =>
    [1, -1].map((side) => {
      const start = side === 1 ? board : rotate(board)
      const { move, depth, score, nodes } = run(start, side, { depth: 2 * limit - 1, ...features })
      const next = move && play(start, move)
      const passed = !!next && !defense(side === 1 ? next : rotate(next), limit - 1)
      return { title, side, limit, move: move && iccs(move), depth, score, nodes, passed }
    }),
  )
}

type SearchFeatures = Pick<
  Limits,
  | 'evaluator'
  | 'mateGuard'
  | 'see'
  | 'endgame'
  | 'strategy'
  | 'defenseMode'
  | 'pvs'
  | 'nullMove'
  | 'lmr'
  | 'defenseExtension'
  | 'nullMargin'
  | 'lmrMargin'
>

// Historical positions with both losing and surviving defenses. Game numbers
// start at one and ply counts the moves already played, including the opening.
const defenses = [
  ['7688e76', 2, 67],
  ['7688e76', 2, 71],
  ['7688e76', 3, 58],
  ['7688e76', 4, 69],
  ['7688e76', 5, 67],
  ['7688e76', 6, 158],
  ['7688e76', 7, 24],
  ['7688e76', 8, 32],
  ['d9172c5', 5, 57],
  ['d9172c5', 7, 51],
  ['d9172c5', 7, 53],
  ['d9172c5', 8, 36],
] as const

export function defensiveTactics(features: SearchFeatures = {}, run: Analyze = analyze) {
  const history = { '7688e76': records('7688e76'), d9172c5: records('d9172c5') }
  return defenses.flatMap(([source, game, ply]) => {
    const position = replay(history[source][game - 1], ply)
    return [false, true].map((rotated) => {
      const board = rotated ? rotate(position.board) : position.board
      const side = rotated ? -position.side : position.side
      const { move, nodes, score, defenseExtensions } = run(board, side, { depth: 3, ...features })
      if (!move) throw new Error('Expected a legal defense')
      // After our move, normalize the attacker to Red for the exhaustive solver.
      const next = play(board, move)
      const refutation = solve(side === 1 ? rotate(next) : next, 2)
      return {
        source,
        game,
        ply,
        side,
        move: iccs(move),
        nodes,
        score,
        defenseExtensions,
        passed: !refutation,
      }
    })
  })
}
