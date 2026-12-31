import { type Board, H, R, C, P, x, y } from './rules.ts'

export const price = [0, 10000, 115, 120, 310, 645, 330, 70]

// Tables are indexed from Red's perspective. Rotate Black through 180 degrees.
const tables = price.map((base, p) =>
  Int16Array.from({ length: 90 }, (_, i) => {
    const advance = 9 - y(i),
      center = 4 - Math.abs(4 - x(i))
    if (p === P) return base + (advance < 5 ? advance * 4 : 68 + center * 10 - (advance === 9 ? 40 : 0))
    if (p === H) return base + center * 6 + Math.min(5, advance) * 6 - (advance === 0 ? 14 : 0)
    if (p === R) return base + center * 3 + Math.min(3, advance) * 6
    if (p === C) return base + center * 4
    return base
  }),
)

// A blocked leg can deny one or two destinations, depending on the board edge.
const legs = Array.from({ length: 90 }, (_, i) => {
  const a = x(i),
    b = y(i)
  const vertical = Number(a > 0) + Number(a < 8)
  const horizontal = Number(b > 0) + Number(b < 9)
  const list = []
  if (a >= 2) list.push({ square: i - 1, weight: horizontal })
  if (a <= 6) list.push({ square: i + 1, weight: horizontal })
  if (b >= 2) list.push({ square: i - 9, weight: vertical })
  if (b <= 7) list.push({ square: i + 9, weight: vertical })
  return list
})

/** Static score for side to move. Positive favors that side. */
export function evaluate(board: Board, side: number) {
  let score = 0,
    pieces = 0,
    balance = 0
  for (let i = 0; i < 90; i++) {
    const piece = board[i]
    if (!piece) continue
    const kind = Math.abs(piece),
      sign = Math.sign(piece)
    const square = sign > 0 ? i : 89 - i
    let value = tables[kind][square]
    pieces++
    if (kind === H) {
      for (const leg of legs[i]) if (board[leg.square]) value -= 5 * leg.weight
      balance += sign
    } else if (kind === C) {
      balance -= sign
    } else if (kind === P && square < 45 && x(i) < 8 && board[i + 1] === piece) {
      value += 14 // Count each adjacent pair of crossed pawns once.
    }
    score += sign * value
  }
  // Fewer screens and more open legs gradually favor horses over cannons.
  return side * (score + balance * Math.max(0, 20 - pieces)) || 0
}
