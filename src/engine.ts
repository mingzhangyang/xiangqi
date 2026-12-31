// Row 0 is Black's home rank. Positive pieces are red.
export type Board = number[]
export type Move = { from: number; to: number }
export const K = 1,
  A = 2,
  E = 3,
  H = 4,
  R = 5,
  C = 6,
  P = 7
export const initial: Board = [
  -5, -4, -3, -2, -1, -2, -3, -4, -5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -6, 0, 0, 0, 0, 0, -6, 0, -7, 0, -7,
  0, -7, 0, -7, 0, -7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 7, 0, 7, 0, 7, 0, 7,
  0, 6, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 4, 3, 2, 1, 2, 3, 4, 5,
]
export const x = (i: number) => i % 9,
  y = (i: number) => Math.floor(i / 9)
export const sideName = (side: number) => (side === 1 ? '红方' : '黑方')
export const glyph = (p: number) => (p > 0 ? ' 帅仕相马车炮兵' : ' 将士象马车炮卒')[Math.abs(p)]
export const pieceName = (p: number) => (p > 0 ? ' 帅仕相马车炮兵' : ' 将士象马车炮卒')[Math.abs(p)]
const dirs = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]
const diag = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
]
const horse = [
  [1, 2],
  [-1, 2],
  [1, -2],
  [-1, -2],
  [2, 1],
  [2, -1],
  [-2, 1],
  [-2, -1],
]
const inside = (a: number, b: number) => a >= 0 && a < 9 && b >= 0 && b < 10
const home = (r: number, s: number) => (s > 0 ? r >= 5 : r <= 4)
export function checked(board: Board, s: number) {
  const k = board.indexOf(s * K)
  if (k < 0) return true
  const a = x(k),
    b = y(k)
  for (const [dx, dy] of dirs) {
    let screen = false
    for (let i = a + dx, j = b + dy; inside(i, j); i += dx, j += dy) {
      const p = -s * board[i + j * 9]
      if (!p) continue
      if (screen) {
        if (p === C) return true
        break
      }
      if (p === R || (p === K && !dx)) return true
      screen = true
    }
  }
  if (
    board[k - s * 9] === -s * P ||
    (a > 0 && board[k - 1] === -s * P) ||
    (a < 8 && board[k + 1] === -s * P)
  )
    return true
  for (const [dx, dy] of horse) {
    const i = a + dx,
      j = b + dy,
      t = i + j * 9
    if (inside(i, j) && board[t] === -s * H && !board[t - Math.trunc(dx / 2) - 9 * Math.trunc(dy / 2)])
      return true
  }
  return false
}
export function moves(board: Board, s: number, only = -1, captures = false) {
  const result: Move[] = []
  for (let f = only < 0 ? 0 : only; f < (only < 0 ? 90 : only + 1); f++) {
    const p = board[f] * s
    if (p <= 0) continue
    const a = x(f),
      b = y(f)
    function add(i: number, j: number) {
      if (!inside(i, j)) return
      const t = i + j * 9,
        old = board[t]
      if (old * s > 0 || old === -s * K || (captures && !old)) return
      board[t] = board[f]
      board[f] = 0
      if (!checked(board, s)) result.push({ from: f, to: t })
      board[f] = board[t]
      board[t] = old
    }
    if (p === R || p === C) {
      for (const [dx, dy] of dirs) {
        let screen = false
        for (let i = a + dx, j = b + dy; inside(i, j); i += dx, j += dy) {
          const hit = board[i + j * 9]
          if (!screen && (!hit || p === R)) add(i, j)
          if (!hit) continue
          if (p === R) break
          if (screen) {
            add(i, j)
            break
          }
          screen = true
        }
      }
    } else if (p === H) {
      for (const [dx, dy] of horse)
        if (!board[f + Math.trunc(dx / 2) + 9 * Math.trunc(dy / 2)]) add(a + dx, b + dy)
    } else if (p === E) {
      for (const [dx, dy] of diag)
        if (home(b + dy * 2, s) && !board[f + dx + 9 * dy]) add(a + 2 * dx, b + 2 * dy)
    } else if (p === K || p === A) {
      for (const [dx, dy] of p === K ? dirs : diag)
        if (Math.abs(a + dx - 4) <= 1 && Math.abs(b + dy - (s > 0 ? 8 : 1)) <= 1) add(a + dx, b + dy)
    } else {
      add(a, b - s)
      if (!home(b, s)) {
        add(a + 1, b)
        add(a - 1, b)
      }
    }
  }
  return result
}
export function play(b: Board, { from, to }: Move) {
  const next = b.slice()
  next[to] = b[from]
  next[from] = 0
  return next
}
export function notation(b: Board, { from, to }: Move) {
  const p = b[from],
    s = Math.sign(p)
  const num = (n: number) => (s > 0 ? '〇一二三四五六七八九'[n] : String(n))
  const file = (i: number) => num(s > 0 ? 9 - x(i) : x(i) + 1)
  const same = b
    .map((v, i) => (v === p && x(i) === x(from) ? i : -1))
    .filter((i) => i >= 0)
    .sort((a, b) => s * (a - b))
  const idx = same.indexOf(from)
  const disambiguate = same.length > 1 && [P, R, C, H].includes(Math.abs(p))
  const prefix =
    idx === 0 ? '前' : idx === same.length - 1 ? '后' : same.length === 3 ? '中' : num(idx + 1)
  const name = disambiguate ? prefix + pieceName(p) : pieceName(p) + file(from)
  const delta = (y(from) - y(to)) * s
  return (
    name +
    (delta === 0 ? '平' : delta > 0 ? '进' : '退') +
    (x(from) === x(to) ? num(Math.abs(delta)) : file(to))
  )
}
