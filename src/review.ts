import { probeEndgame } from '../engine/index.ts'
import { type Board, type Move, moves, notation, sideName, pieceName, play, checked } from './engine.ts'
import { type Game, makeMove, sideAt } from './game.ts'

export type Search = (
  board: Board,
  side: number,
  depth: number,
  ms: number,
  previous: string[],
) => { score: number | null; move?: Move; depth: number }
export type Variation = {
  move: Move
  reply?: Move
  red: number | null
  depth: number
  end?: string
  solved?: boolean
}
export type Decision = {
  lines: Variation[]
  loss: number | null
  checkDepth: number
  firstGap: number | null
}
const mate = 100000
export const isMate = (n: number) => Math.abs(n) >= mate - 500
export const signed = (n: number) => (n > 0 ? '+' + n : String(n))
export const formatScore = (score: number | null) =>
  score === null ? '未完成' : isMate(score) ? sideName(Math.sign(score)) + '杀势' : signed(score)
const equal = (a: Move, b: Move) => a.from === b.from && a.to === b.to

// Reuse adjudication (including threefold repetition) without running clocks.
export function compareMoves(game: Game, index: number, actual: Move, search: Search): Decision {
  const base = {
    ...game,
    steps: game.steps.slice(0, index + 1),
    result: undefined,
    minutes: 0,
    since: 0,
  }
  const board = base.steps[index].board
  const side = sideAt(game, index)
  const previous = base.steps.slice(-10).map((s) => s.board.join())
  const all = moves(board, side)
  if (!all.some((m) => equal(m, actual))) throw Error('棋谱中存在非法着法')
  function examine(move: Move, depth: number): Variation {
    const next = makeMove(base, move)
    if (next.result) return { move, red: next.result.winner * mate, end: next.result.reason, depth: 0 }
    const after = next.steps.at(-1)!.board
    const result = search(after, -side, depth, depth === 2 ? 70 : 250, previous)
    // The engine deliberately stops after the first layer on a tablebase hit.
    const solved = !!probeEndgame(after, -side)
    const legal = result.move && moves(after, -side).some((m) => equal(m, result.move!))
    if (
      !legal ||
      result.depth < (solved ? 1 : depth) ||
      result.score === null ||
      !Number.isFinite(result.score)
    )
      return { move, red: null, depth: result.depth }
    return { move, red: -side * result.score || 0, depth: result.depth, reply: result.move, solved }
  }
  function ordered(lines: Variation[]) {
    const value = (v: Variation) => (v.red === null ? -Infinity : side * v.red)
    return lines.sort((a, b) => value(b) - value(a))
  }
  const played = examine(actual, 2)
  const shortlist = ordered(all.filter((m) => !equal(m, actual)).map((m) => examine(m, 2))).slice(0, 2)
  const first = [played, ...shortlist]
  const gap = (a: Variation, b?: Variation) =>
    a.red === null || !b || b.red === null ? null : Math.max(0, (b.red - a.red) * side)
  const firstGap = gap(played, shortlist[0])
  if (!shortlist.length || first.some((l) => l.red === null))
    return { lines: first, loss: null, checkDepth: 2, firstGap }
  const deeper = first.map((l) => (l.end ? l : examine(l.move, 4)))
  if (deeper.some((l) => l.red === null)) return { lines: first, loss: null, checkDepth: 2, firstGap }
  const second = ordered(deeper.slice(1))
  // The same alternative must beat the actual move at both depths.
  const early = gap(
    played,
    shortlist.find((l) => equal(l.move, second[0].move)),
  )
  const diff = gap(deeper[0], second[0])
  const loss = early !== null && early >= 70 && diff !== null && diff >= 70 ? diff : null
  return { lines: [deeper[0], ...second], loss, checkDepth: 4, firstGap: early }
}

// Describe only verifiable consequences of the selected move and its reply.
export function consequence(board: Board, line: Variation) {
  const { move, reply } = line
  if (!reply) return ''
  const next = play(board, move)
  const side = Math.sign(board[move.from])
  const capture = next[reply.to]
  const check = checked(play(next, reply), side)
  if (!capture && !check) return ''
  return (
    notation(next, reply) +
    (capture ? (reply.to === move.to && board[move.to] ? '吃回' : '吃') + pieceName(capture) : '') +
    (check ? '将军' : '') +
    '。'
  )
}

export function describeDecision(d: Decision, board: Board) {
  const [actual, other] = d.lines
  if (!other) return '此时只有一种合法走法。'
  if (other.end === '绝杀' || other.end === '困毙')
    return notation(board, other.move) + '可直接' + other.end + '对方。'
  if (!d.loss) return d.checkDepth === 4 ? '两次搜索未确认明显失分。' : '复算未完成，暂不判断失误。'
  const label = notation(board, other.move)
  if (isMate(other.red!) && Math.sign(other.red!) === Math.sign(board[actual.move.from]))
    return '试试' + label + '，引擎在这条变化里发现了杀势。'
  if (isMate(actual.red!)) return '实战走法让对方出现杀势。试试' + label + '。'
  return (
    '改走' + label + '，' + sideName(Math.sign(board[actual.move.from])) + '评估提高 ' + d.loss + ' 分。'
  )
}
