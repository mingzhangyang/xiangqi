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
// Precompute the attack geometry once. The horse leg is measured from the attacker.
const attacks = Array.from({ length: 90 }, (_, k) => {
  const a = x(k),
    b = y(k)
  const rays = dirs.map(([dx, dy]) => {
    const ray: number[] = []
    for (let i = a + dx, j = b + dy; inside(i, j); i += dx, j += dy) ray.push(i + j * 9)
    return ray
  })
  // Precompute non-sliding moves including their intervening square, if any.
  const steps = Array.from({ length: 15 }, () => [] as { to: number; block: number }[])
  function step(piece: number, i: number, j: number, block = -1) {
    if (inside(i, j)) steps[piece + 7].push({ to: i + j * 9, block })
  }
  for (const s of [-1, 1]) {
    for (const p of [K, A]) {
      for (const [dx, dy] of p === K ? dirs : diag)
        if (Math.abs(a + dx - 4) <= 1 && Math.abs(b + dy - (s > 0 ? 8 : 1)) <= 1)
          step(s * p, a + dx, b + dy)
    }
    for (const [dx, dy] of diag)
      if (home(b + dy * 2, s)) step(s * E, a + dx * 2, b + dy * 2, k + dx + 9 * dy)
    step(s * P, a, b - s)
    if (!home(b, s)) {
      step(s * P, a + 1, b)
      step(s * P, a - 1, b)
    }
  }
  const knights = []
  for (const [dx, dy] of horse) {
    if (!inside(a + dx, b + dy)) continue
    const from = k + dx + 9 * dy
    const offset = Math.trunc(dx / 2) + 9 * Math.trunc(dy / 2)
    knights.push({ from, leg: from - offset })
    for (const s of [-1, 1]) step(s * H, a + dx, b + dy, k + offset)
  }
  // If the general is safe, vacating a ray or a horse leg, moving
  // the general, or adding a cannon screen can expose it to attack.
  const sensitive = new Uint8Array(90)
  sensitive[k] = 1
  for (const ray of rays) for (const i of ray) sensitive[i] = 1
  for (const { leg } of knights) sensitive[leg] = 1
  return { rays, knights, steps, sensitive }
})

// Invert the same step tables used by move generation for target-only exchanges.
const incoming = Array.from({ length: 90 }, () => [] as { from: number; piece: number; block: number }[])
for (const [from, { steps }] of attacks.entries()) {
  for (const [code, destinations] of steps.entries())
    for (const { to, block } of destinations) incoming[to].push({ from, piece: code - 7, block })
}

// Pseudo-legal attackers for a single occupied square. The caller checks
// the safety of its own general after each capture.
export function captureSources(board: Board, to: number, side: number) {
  const sources: number[] = []
  for (const { from, piece, block } of incoming[to]) {
    if (piece * side > 0 && board[from] === piece && (block < 0 || !board[block])) sources.push(from)
  }
  for (const ray of attacks[to].rays) {
    let screen = false
    for (const from of ray) {
      const p = board[from] * side
      if (!p) continue
      if (p === (screen ? C : R)) sources.push(from)
      if (screen) break
      screen = true
    }
  }
  return sources
}

export function checked(board: Board, s: number) {
  return attacked(board, s, board.indexOf(s * K))
}

function attacked(board: Board, s: number, k: number) {
  if (k < 0) return true
  const { rays, knights } = attacks[k]
  for (let d = 0; d < rays.length; d++) {
    let screen = false
    const ray = rays[d]
    for (let j = 0; j < ray.length; j++) {
      const i = ray[j]
      const p = -s * board[i]
      if (!p) continue
      if (screen) {
        if (p === C) return true
        break
      }
      if (p === R || (p === K && d >= 2)) return true
      screen = true
    }
  }
  if (
    board[k - s * 9] === -s * P ||
    (x(k) > 0 && board[k - 1] === -s * P) ||
    (x(k) < 8 && board[k + 1] === -s * P)
  )
    return true
  for (let j = 0; j < knights.length; j++) {
    const knight = knights[j]
    if (board[knight.from] === -s * H && !board[knight.leg]) return true
  }
  return false
}
export function moves(board: Board, s: number, only = -1, captures = false) {
  return generate(board, s, only, captures, false)
}

// Quiet search must distinguish no captures from no legal moves (a loss).
export function hasMove(board: Board, s: number) {
  return generate(board, s, -1, false, true).length > 0
}

function generate(board: Board, s: number, only: number, captures: boolean, first: boolean) {
  const result: Move[] = []
  const king = board.indexOf(s * K)
  const sensitive = !first && only < 0 && !attacked(board, s, king) ? attacks[king].sensitive : undefined
  function add(from: number, to: number) {
    const old = board[to]
    if (old * s > 0 || old === -s * K || (captures && !old)) return false
    if (sensitive && !sensitive[from] && (old || !sensitive[to])) {
      result.push({ from, to })
      return false
    }
    board[to] = board[from]
    board[from] = 0
    const legal = !attacked(board, s, from === king ? to : king)
    board[from] = board[to]
    board[to] = old
    if (legal) result.push({ from, to })
    return first && legal
  }
  for (let f = only < 0 ? 0 : only; f < (only < 0 ? 90 : only + 1); f++) {
    const p = board[f] * s
    if (!(p > 0)) continue
    if (p === R || p === C) {
      const rays = attacks[f].rays
      for (let d = 0; d < 4; d++) {
        const ray = rays[d]
        let screen = false
        for (let j = 0; j < ray.length; j++) {
          const t = ray[j]
          if (!board[t]) {
            if (!screen && !captures && add(f, t)) return result
          } else if (p === R || screen) {
            if (add(f, t)) return result
            break
          } else screen = true
        }
      }
    } else {
      const steps = attacks[f].steps[board[f] + 7]
      for (let j = 0; j < steps.length; j++) {
        const { to, block } = steps[j]
        if ((!captures || board[to]) && (block < 0 || !board[block]) && add(f, to)) return result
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
