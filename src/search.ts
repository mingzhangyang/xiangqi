import { type Board, type Move, checked, moves, play, x, y, P, H, R, C } from './engine.ts'
const price = [0, 10000, 115, 120, 310, 645, 330, 70]
function evaluate(b: Board, s: number) {
  let score = 0
  for (let i = 0; i < 90; i++) {
    if (!b[i]) continue
    const p = Math.abs(b[i]),
      sign = Math.sign(b[i]),
      advance = sign === 1 ? 9 - y(i) : y(i),
      center = 4 - Math.abs(4 - x(i))
    let value = price[p]
    if (p === P) value += advance < 5 ? advance * 4 : 68 + center * 10 - (advance === 9 ? 40 : 0)
    if (p === H) value += center * 6 + Math.min(5, advance) * 6 - (advance === 0 ? 14 : 0)
    if (p === R) value += center * 3 + Math.min(3, advance) * 6
    if (p === C) value += center * 4
    score += sign * value
  }
  return score * s
}
function ordered(b: Board, list: Move[], best?: Move) {
  const priority = (m: Move) =>
    best && m.from === best.from && m.to === best.to
      ? 99999
      : b[m.to]
        ? price[Math.abs(b[m.to])] * 20 - price[Math.abs(b[m.from])]
        : 0
  return list.sort((a, z) => priority(z) - priority(a))
}
export function search(
  board: Board,
  side: number,
  level: number,
  previous: string[] = [],
  budget?: number,
) {
  const stop = performance.now() + (budget ?? [120, 480, 1550, 950][level])
  const mate = 100000
  let count = 0
  const timeUp = Symbol()
  function negamax(
    b: Board,
    s: number,
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
  ): number {
    if (++count % 256 === 0 && performance.now() > stop) throw timeUp
    const quiet = depth <= 0 && !checked(b, s)
    if (quiet || depth <= -4) {
      const v = evaluate(b, s)
      if (v >= beta || level === 0 || depth <= -4) return v
      alpha = Math.max(alpha, v)
    }
    const list = ordered(b, moves(b, s, -1, quiet))
    if (!quiet && !list.length) return -mate + ply
    for (const m of list) {
      const v = -negamax(play(b, m), -s, depth - 1, -beta, -alpha, ply + 1)
      if (v >= beta) return v
      if (v > alpha) alpha = v
    }
    return alpha
  }
  const root = moves(board, side)
  let best = root[0]
  for (let depth = 1; depth <= [2, 4, 7, 6][level]; depth++) {
    let max = -Infinity,
      candidate = best
    try {
      for (const m of ordered(board, root, best)) {
        const next = play(board, m)
        const noise = level === 0 ? Math.random() * 140 : level === 1 ? Math.random() * 14 : 0
        const penalty = previous.includes(next.join()) ? 85 : 0
        const v =
          -negamax(next, -side, depth - 1, -Infinity, -max + noise - penalty, 1) + noise - penalty
        if (v > max) {
          max = v
          candidate = m
        }
      }
      best = candidate
      if (max > mate - 500) break
    } catch (e) {
      if (e === timeUp) break
      throw e
    }
  }
  return best
}
// A red solution must win against every legal reply, including quiet defenses.
export function defense(b: Board, remaining: number): Move | undefined {
  const replies = moves(b, -1)
  if (remaining <= 0) return replies[0]
  return replies.find((m) => !solve(play(b, m), remaining))
}
export function solve(b: Board, n: number): Move | undefined {
  if (n < 1) return
  const list = moves(b, 1).map((m) => ({ m, next: play(b, m) }))
  list.sort((a, z) => Number(checked(z.next, -1)) - Number(checked(a.next, -1)))
  return list.find(({ next }) => !defense(next, n - 1))?.m
}
