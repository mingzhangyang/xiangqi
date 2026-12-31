// Static exchange evaluation (SEE) only considers captures on one square.
// Either side may stop the exchange. Checks outside this model still need search.
import { type Board, type Move, K, checked, captureSources, moves } from './rules.ts'
import { price } from './evaluation.ts'

// Return the best optional gain, cutting off as soon as it reaches beta.
// A reply changes the screens and legs, so recompute attackers at each step.
function gain(board: Board, to: number, side: number, beta: number): number {
  const victim = board[to]
  if (Math.abs(victim) === K) return 0
  const value = price[Math.abs(victim)]
  let best = 0
  for (const from of captureSources(board, to, side)) {
    board[to] = board[from]
    board[from] = 0
    if (!checked(board, side)) {
      // Even losing this entire recapturer can still prove the bound.
      const floor = value - price[Math.abs(board[to])]
      const score = floor >= beta ? floor : value - gain(board, to, -side, value - best)
      if (score > best) best = score
    }
    board[from] = board[to]
    board[to] = victim
    if (best >= beta || best === value) break
  }
  return best
}

// Search passes a known legal capture. A threshold of victim + 1 suffices
// to distinguish a losing exchange from an even one.
export function exchangeScore(board: Board, { from, to }: Move, signOnly: boolean) {
  const victim = board[to]
  const value = price[Math.abs(victim)]
  board[to] = board[from]
  board[from] = 0
  const reply = gain(board, to, -Math.sign(board[to]), signOnly ? value + 1 : Infinity)
  board[from] = board[to]
  board[to] = victim
  return value - reply
}

export function staticExchange(board: Board, move: Move) {
  const { from, to } = move
  const side = Math.sign(board[from])
  if (!side || !board[to] || !moves(board, side, from, true).some((m) => m.to === to))
    throw new RangeError('Expected a legal capture')
  return exchangeScore(board, move, false)
}
