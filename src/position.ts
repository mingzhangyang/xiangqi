import { K, A, E, P, x, y, checked, hasMove, pieceName, sideName, type Board } from './engine.ts'

export type Position = { board: Board; side: number }

// Normalize to the black home rank before testing reachable squares.
const advisors = [3, 5, 13, 21, 23]
const elephants = [2, 6, 18, 22, 26, 38, 42]
const limits = [0, 1, 2, 2, 2, 2, 2, 5]
export function validatePosition(board: Board, side: number) {
  if (
    board.length !== 90 ||
    ![1, -1].includes(side) ||
    board.some((p) => !Number.isInteger(p) || Math.abs(p) > 7)
  )
    return '棋盘或行棋方有误'
  for (const s of [1, -1]) {
    const counts = Array(8).fill(0)
    const files = new Set<number>()
    for (let i = 0; i < 90; i++) {
      const kind = s * board[i]
      if (kind <= 0) continue
      const name = sideName(s) + pieceName(board[i])
      if (++counts[kind] > limits[kind]) return name + '数量过多'
      const at = s === 1 ? 89 - i : i
      if (kind === K && (Math.abs(x(at) - 4) > 1 || y(at) > 2)) return name + '须在九宫内'
      if (kind === A && !advisors.includes(at)) return name + '须在九宫斜线上'
      if (kind === E && !elephants.includes(at)) return name + '不在可达位置'
      if (kind === P && y(at) < 5) {
        if (y(at) < 3 || x(at) % 2) return name + '未过河时只能在起始路向前走'
        if (files.has(x(at))) return '同一路不能有两枚未过河的' + name
        files.add(x(at))
      }
    }
    if (!counts[K]) return '请放置' + sideName(s) + pieceName(K * s)
  }
  const red = board.indexOf(K),
    black = board.indexOf(-K)
  if (x(red) === x(black)) {
    let i = black + 9
    while (i < red && !board[i]) i += 9
    if (i === red) return '将帅不能照面'
  }
  if (checked(board, -side)) return sideName(-side) + '正被将军，请切换行棋方或调整棋子'
  if (!hasMove(board, side)) return sideName(side) + '已无合法走法，请调整局面'
  return ''
}
