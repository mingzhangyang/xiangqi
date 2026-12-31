import { type Board, type Move, H, R, C, P, x, y } from './rules.ts'
import { LineEvaluation, positionalTerms } from './strategy.ts'
import { boardHash, changeHash } from './table.ts'

export const price = [0, 10000, 115, 120, 310, 645, 330, 70]

const pawnPair = 14,
  legCost = 5
const phaseBonus = (balance: number, pieces: number) => balance * Math.max(0, 20 - pieces)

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
function baseScore(board: Board, side: number) {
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
      for (const leg of legs[i]) if (board[leg.square]) value -= legCost * leg.weight
      balance += sign
    } else if (kind === C) {
      balance -= sign
    } else if (kind === P && square < 45 && x(i) < 8 && board[i + 1] === piece) {
      value += pawnPair // Count each adjacent pair of crossed pawns once.
    }
    score += sign * value
  }
  // Fewer screens and more open legs gradually favor horses over cannons.
  return side * (score + phaseBonus(balance, pieces)) || 0
}

/** Each component and the total are positive when favorable to side. */
export function explainEvaluation(board: Board, side: number) {
  const base = baseScore(board, side)
  const terms = positionalTerms(board)
  const safety = side * terms.safety || 0,
    coordination = side * terms.coordination || 0
  const threats = side * terms.threats || 0,
    mobility = side * terms.mobility || 0
  return {
    base,
    safety,
    coordination,
    threats,
    mobility,
    total: base + safety + coordination + threats + mobility,
  }
}

export function evaluate(board: Board, side: number, strategy = true) {
  return strategy ? explainEvaluation(board, side).total : baseScore(board, side)
}

// For each occupied square, find every horse whose leg it would block.
const blocked = Array.from({ length: 90 }, () => [] as { horse: number; weight: number }[])
legs.forEach((list, horse) => {
  for (const { square, weight } of list) blocked[square].push({ horse, weight })
})

function horsePenalty(board: Board, square: number) {
  let penalty = 0
  for (const { horse, weight } of blocked[square]) {
    const p = board[horse]
    if (p === H) penalty += legCost * weight
    if (p === -H) penalty -= legCost * weight
  }
  return penalty
}

// A change to either end of a connected pair affects the pair's bonus.
function contribution(board: Board, i: number, piece: number) {
  const kind = Math.abs(piece),
    sign = Math.sign(piece),
    square = sign > 0 ? i : 89 - i
  let value = tables[kind][square]
  if (kind === H) {
    for (const leg of legs[i]) if (board[leg.square]) value -= legCost * leg.weight
  } else if (kind === P && square < 45) {
    if (x(i) > 0 && board[i - 1] === piece) value += pawnPair
    if (x(i) < 8 && board[i + 1] === piece) value += pawnPair
  }
  return sign * value
}

/** Search-local board. Only legal moves generated from this board may be played. */
export class SearchPosition {
  readonly board: Board
  hash: number
  private base: number
  private pieces = 0
  private balance = 0
  private saved: number[] = []

  private readonly strategy?: LineEvaluation

  constructor(board: Board, strategy = true) {
    if (strategy) this.strategy = new LineEvaluation(board)
    this.board = board.slice()
    this.hash = boardHash(board)
    for (const piece of board) if (piece) this.material(piece, 1)
    this.base = baseScore(board, 1) - phaseBonus(this.balance, this.pieces)
  }

  private material(piece: number, delta: number) {
    this.pieces += delta
    if (Math.abs(piece) === H) this.balance += Math.sign(piece) * delta
    if (Math.abs(piece) === C) this.balance -= Math.sign(piece) * delta
  }

  score(side: number) {
    return side * (this.base + phaseBonus(this.balance, this.pieces) + (this.strategy?.score ?? 0)) || 0
  }

  get pieceCount() {
    return this.pieces
  }

  // Keep null moves out of sparse positions and pawn-only defenses.
  hasNullMoveMaterial(side: number) {
    return this.pieces >= 16 && this.board.includes(side * R)
  }

  make(move: Move) {
    const { from, to } = move
    const b = this.board,
      piece = b[from],
      captured = b[to]
    this.hash = changeHash(this.hash, piece, from, to, captured)
    this.saved.push(this.base)
    // Vacating the source unblocks adjacent horses. The destination changes
    // occupancy only on a non-capture. Remove the old piece before adding its replacement.
    this.base -= contribution(b, from, piece)
    this.base += horsePenalty(b, from)
    b[from] = 0
    if (captured) {
      this.base -= contribution(b, to, captured)
      this.material(captured, -1)
    } else {
      this.base -= horsePenalty(b, to)
    }
    b[to] = piece
    this.base += contribution(b, to, piece)
    this.strategy?.update(b, move, captured)
    return captured
  }

  undo(move: Move, captured: number) {
    const { from, to } = move
    this.hash = changeHash(this.hash, this.board[to], from, to, captured)
    this.strategy?.undo(move)
    this.board[from] = this.board[to]
    this.board[to] = captured
    if (captured) this.material(captured, 1)
    this.base = this.saved.pop()!
  }
}
