import { type Board, K, x, y } from './rules.ts'
import { alphabet, endings } from './endgame-data.ts'

export type Endgame = { outcome: 'win' | 'draw' | 'loss'; plies: number | null }

// Normalize the side with the extra piece to Red. The two palace squares
// identify a row, the attacker's square and turn identify a column.
export function probeEndgame(board: Board, side: number): Endgame | undefined {
  if (board.length !== 90 || Math.abs(side) !== 1) return
  let red = -1,
    black = -1,
    attacker = -1
  for (let i = 0; i < 90; i++) {
    const p = board[i]
    if (!p) continue
    if (p === K && red < 0) red = i
    else if (p === -K && black < 0) black = i
    else if (attacker < 0 && endings[Math.abs(p)]) attacker = i
    else return
  }
  if (
    red < 0 ||
    black < 0 ||
    y(red) < 7 ||
    y(black) > 2 ||
    Math.abs(x(red) - 4) > 1 ||
    Math.abs(x(black) - 4) > 1
  )
    return
  if (attacker < 0) return x(red) === x(black) ? undefined : { outcome: 'draw', plies: null }
  const piece = board[attacker]
  if (piece < 0) {
    const oldRed = red
    red = 89 - black
    black = 89 - oldRed
    attacker = 89 - attacker
    side = -side
  }
  const row = ((y(red) - 7) * 3 + x(red) - 3) * 9 + y(black) * 3 + x(black) - 3
  const symbol = endings[Math.abs(piece)][row][2 * attacker + Number(side === -1)]
  const code = alphabet.indexOf(symbol)
  if (code <= 0) return
  if (code === 1) return { outcome: 'draw', plies: null }
  return { outcome: code % 2 ? 'win' : 'loss', plies: code - 2 }
}
