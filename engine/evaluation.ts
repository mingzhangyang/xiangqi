import { type Board, type Move, H, R, C, P, x, y } from './rules.ts'
import { LineEvaluation, positionalTerms, lineTables } from './strategy.ts'
import { boardHash, changeHash } from './table.ts'
import { neuralScore, type Network } from './nnue.ts'
import { phase5Weights, type Weights } from './weights.ts'

export const price = [0, 10000, 115, 120, 310, 645, 330, 70]

const phaseBonus = (balance: number, pieces: number) => balance * Math.max(0, 20 - pieces)

// Tables are indexed from Red's perspective. Rotate Black through 180 degrees.
function squareTables(w: Weights) {
  return [0, price[1], w.advisor, w.elephant, w.horse, w.rook, w.cannon, w.pawn].map((base, p) =>
    Int16Array.from({ length: 90 }, (_, i) => {
      const advance = 9 - y(i),
        center = 4 - Math.abs(4 - x(i))
      if (p === P)
        return (
          base +
          (advance < 5 ? advance * 4 : w.crossing + center * w.pawnCenter - (advance === 9 ? 40 : 0))
        )
      if (p === H)
        return (
          base +
          center * w.horseCenter +
          Math.min(5, advance) * w.horseAdvance -
          (advance === 0 ? 14 : 0)
        )
      if (p === R) return base + center * w.rookCenter + Math.min(3, advance) * w.rookAdvance
      if (p === C) return base + center * w.cannonCenter
      return base
    }),
  )
}

// Compile once per profile. Never mutate a shared global during a search.
export function compileEvaluation(weights: Weights, network?: Network) {
  const w = Object.freeze({ ...weights })
  for (const k of Object.keys(phase5Weights) as (keyof Weights)[]) {
    if (
      !Number.isSafeInteger(w[k]) ||
      w[k] < 0 ||
      w[k] > (['advisor', 'elephant', 'horse', 'rook', 'cannon', 'pawn'].includes(k) ? 1000 : 100)
    )
      throw new RangeError('Invalid evaluation weight: ' + k)
  }
  return { weights: w, tables: squareTables(w), lines: lineTables(w), network }
}
export type Evaluator = ReturnType<typeof compileEvaluation>
export const standard = compileEvaluation(phase5Weights)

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
function baseScore(board: Board, side: number, { tables, weights: { legCost, pawnPair } }: Evaluator) {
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
export function explainEvaluation(board: Board, side: number, evaluator = standard) {
  const base = baseScore(board, side, evaluator)
  const terms = positionalTerms(board, evaluator.weights)
  const safety = side * terms.safety || 0,
    coordination = side * terms.coordination || 0
  const threats = side * terms.threats || 0,
    mobility = side * terms.mobility || 0
  const neural = evaluator.network ? neuralScore(board, side, evaluator.network) : 0
  return {
    base,
    safety,
    coordination,
    threats,
    mobility,
    neural,
    total: base + safety + coordination + threats + mobility + neural,
  }
}

export function evaluate(board: Board, side: number, strategy = true, evaluator = standard) {
  return strategy ? explainEvaluation(board, side, evaluator).total : baseScore(board, side, evaluator)
}

// For each occupied square, find every horse whose leg it would block.
const blocked = Array.from({ length: 90 }, () => [] as { horse: number; weight: number }[])
legs.forEach((list, horse) => {
  for (const { square, weight } of list) blocked[square].push({ horse, weight })
})

function horsePenalty(board: Board, square: number, legCost: number) {
  let penalty = 0
  for (const { horse, weight } of blocked[square]) {
    const p = board[horse]
    if (p === H) penalty += legCost * weight
    if (p === -H) penalty -= legCost * weight
  }
  return penalty
}

// A change to either end of a connected pair affects the pair's bonus.
function contribution(
  board: Board,
  i: number,
  piece: number,
  { tables, weights: { legCost, pawnPair } }: Evaluator,
) {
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
  private readonly neural?: ReturnType<Network['createAccumulator']>

  private readonly evaluator: Evaluator
  constructor(board: Board, strategy = true, evaluator = standard) {
    this.evaluator = evaluator
    if (strategy) {
      this.strategy = new LineEvaluation(board, evaluator.lines)
      this.neural = evaluator.network?.createAccumulator(board)
    }
    this.board = board.slice()
    this.hash = boardHash(board)
    for (const piece of board) if (piece) this.material(piece, 1)
    this.base = baseScore(board, 1, evaluator) - phaseBonus(this.balance, this.pieces)
  }

  private material(piece: number, delta: number) {
    this.pieces += delta
    if (Math.abs(piece) === H) this.balance += Math.sign(piece) * delta
    if (Math.abs(piece) === C) this.balance -= Math.sign(piece) * delta
  }

  score(side: number) {
    const classic = this.base + phaseBonus(this.balance, this.pieces) + (this.strategy?.score ?? 0)
    return side * classic + (this.neural?.score(side) ?? 0) || 0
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
    this.base -= contribution(b, from, piece, this.evaluator)
    this.base += horsePenalty(b, from, this.evaluator.weights.legCost)
    b[from] = 0
    if (captured) {
      this.base -= contribution(b, to, captured, this.evaluator)
      this.material(captured, -1)
    } else {
      this.base -= horsePenalty(b, to, this.evaluator.weights.legCost)
    }
    b[to] = piece
    this.base += contribution(b, to, piece, this.evaluator)
    this.strategy?.update(b, move, captured)
    this.neural?.make(move, piece, captured)
    return captured
  }

  undo(move: Move, captured: number) {
    const { from, to } = move
    this.hash = changeHash(this.hash, this.board[to], from, to, captured)
    this.strategy?.undo(move)
    this.neural?.undo()
    this.board[from] = this.board[to]
    this.board[to] = captured
    if (captured) this.material(captured, 1)
    this.base = this.saved.pop()!
  }
}
