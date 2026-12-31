// Values in this module are from Red's perspective. A line includes either
// an entire rank (0..9) or file (10..18), so both directions see the same screens.
import { type Board, type Move, A, E, K, H, R, C, P, x, y } from './rules.ts'

import type { Weights } from './weights.ts'

export type PositionalTerms = {
  safety: number
  coordination: number
  threats: number
  mobility: number
}

function terms(): PositionalTerms {
  return { safety: 0, coordination: 0, threats: 0, mobility: 0 }
}

// Exposure, a central palace guard, and advanced pieces closing in on the
// enemy palace. Use the same coordinates for both sides.
function palace(piece: number, square: number) {
  const kind = Math.abs(piece),
    sign = Math.sign(piece)
  const rank = sign > 0 ? y(square) : 9 - y(square)
  const flank = Math.abs(x(square) - 4)
  if (kind === K) return -sign * ((9 - rank) * 12 + flank * 4)
  if (kind === A && rank === 8 && !flank) return sign * 5
  if (kind === E && rank === 7 && !flank) return sign * 4
  if (kind === H && rank <= 3 && flank <= 3)
    return sign * Math.max(0, 16 - 3 * (flank + Math.abs(rank - 1)))
  if (kind === P && rank <= 2 && flank <= 2) return sign * (rank === 1 ? 14 : 6)
  return 0
}

// Score one direction. An allied target counts as protected if the attacker
// could recapture on its square. Pinned defenders are a geometric approximation.
function relation(piece: number, target: number, screens: number, out: PositionalTerms, w: Weights) {
  const kind = Math.abs(piece),
    sign = Math.sign(piece)
  if (kind !== R && kind !== C) return
  const victim = Math.abs(target)
  if (victim === K && piece * target < 0) {
    // A rook behind one blocker or cannon behind two can pin the cover.
    // A cannon on an empty line also threatens to acquire a screen.
    out.safety += sign * (kind === R ? [28, 10, 0][screens] : [14, 26, 8][screens])
    return
  }
  if (screens !== (kind === R ? 0 : 1)) return
  if (piece * target > 0) {
    if (victim === R || victim === C || victim === H) out.coordination += sign * w.support
  } else {
    out.threats +=
      sign * (victim === R ? w.attackRook : victim === C || victim === H ? w.attackMinor : 2)
  }
}

function total(t: PositionalTerms) {
  return t.safety + t.coordination + t.threats + t.mobility
}

// Reference path for diagnostics and incremental cross-checks. Trace rays
// from each rook/cannon independently of the search's cached line totals.
export function positionalTerms(board: Board, w: Weights): PositionalTerms {
  const out = terms()
  for (let i = 0; i < 90; i++) {
    const p = board[i]
    if (!p) continue
    out.safety += palace(p, i)
    if (Math.abs(p) !== R && Math.abs(p) !== C) continue
    for (const step of [-1, 1, -9, 9]) {
      let screens = 0
      for (let j = i + step; j >= 0 && j < 90 && (Math.abs(step) === 9 || y(j) === y(i)); j += step) {
        if (!board[j]) {
          if (!screens)
            out.mobility += (Math.abs(p) === R ? w.rookMobility : w.cannonMobility) * Math.sign(p)
          continue
        }
        relation(p, board[j], screens, out, w)
        if (++screens === 3) break
      }
    }
  }
  return out
}

// Pair values indexed by signed piece codes shifted by 7, zero for empty squares.
function pairs(screens: number, w: Weights) {
  const values = new Int16Array(15 * 15)
  for (let p = -7; p <= 7; p++)
    for (let q = -7; q <= 7; q++) {
      if (!p || !q) continue
      const out = terms()
      relation(p, q, screens, out, w)
      relation(q, p, screens, out, w)
      values[(p + 7) * 15 + q + 7] = total(out)
    }
  return values
}
export function lineTables(w: Weights) {
  const reach = Int16Array.from({ length: 15 }, (_, i) => {
    const piece = i - 7
    return (
      Math.sign(piece) *
      (Math.abs(piece) === R ? w.rookMobility : Math.abs(piece) === C ? w.cannonMobility : 0)
    )
  })
  return { direct: pairs(0, w), screened: pairs(1, w), doubleScreen: pairs(2, w), reach }
}
type LineTables = ReturnType<typeof lineTables>
function lineScore(board: Board, axis: number, { direct, screened, doubleScreen, reach }: LineTables) {
  const rank = axis < 10
  const start = rank ? axis * 9 : axis - 10,
    step = rank ? 1 : 9,
    end = rank ? start + 9 : 90
  let a = 7,
    b = 7,
    c = 7,
    gap = 0,
    score = 0
  for (let i = start; i < end; i += step) {
    if (!board[i]) {
      gap++
      continue
    }
    const id = board[i] + 7
    score +=
      gap * (reach[a] + reach[id]) +
      direct[a * 15 + id] +
      screened[b * 15 + id] +
      doubleScreen[c * 15 + id]
    gap = 0
    c = b
    b = a
    a = id
  }
  return score + gap * reach[a]
}
const palaceValues = Int16Array.from({ length: 15 * 90 }, (_, i) =>
  palace(Math.floor(i / 90) - 7, i % 90),
)

export class LineEvaluation {
  private lines = new Int16Array(19)
  private saved: number[] = []
  score = 0

  private tables: LineTables
  constructor(board: Board, tables: LineTables) {
    this.tables = tables
    for (let i = 0; i < 90; i++) if (board[i]) this.score += palace(board[i], i)
    for (let i = 0; i < 19; i++) {
      this.lines[i] = lineScore(board, i, this.tables)
      this.score += this.lines[i]
    }
  }

  private refresh(board: Board, axis: number) {
    const old = this.lines[axis]
    this.saved.push(old)
    const value = lineScore(board, axis, this.tables)
    this.score += value - old
    this.lines[axis] = value
  }

  // Only the ranks and files of the endpoints can change. Save each once.
  update(board: Board, { from, to }: Move, captured: number) {
    this.saved.push(this.score)
    const offset = (board[to] + 7) * 90
    this.score +=
      palaceValues[offset + to] - palaceValues[offset + from] - palaceValues[(captured + 7) * 90 + to]
    this.refresh(board, y(from))
    this.refresh(board, 10 + x(from))
    if (y(to) !== y(from)) this.refresh(board, y(to))
    if (x(to) !== x(from)) this.refresh(board, 10 + x(to))
  }

  undo({ from, to }: Move) {
    if (x(to) !== x(from)) this.lines[10 + x(to)] = this.saved.pop()!
    if (y(to) !== y(from)) this.lines[y(to)] = this.saved.pop()!
    this.lines[10 + x(from)] = this.saved.pop()!
    this.lines[y(from)] = this.saved.pop()!
    this.score = this.saved.pop()!
  }
}
