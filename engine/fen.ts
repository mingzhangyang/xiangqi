import { type Board, type Move, K, x, y } from './rules.ts'

const pieces = ' kabnrcp'

// Accept both N/B and H/E common in Xiangqi FEN. Ignore optional move clocks.
export function parseFen(fen: string) {
  const [placement, turn] = fen.trim().split(/\s+/)
  const rows = placement.split('/')
  if (rows.length !== 10 || !['w', 'r', 'b'].includes(turn))
    throw new Error('Expected ten FEN ranks and side w/r/b')
  const board: Board = []
  for (const row of rows) {
    const start = board.length
    for (const c of row) {
      if (/[1-9]/.test(c)) board.push(...Array(Number(c)).fill(0))
      else {
        const kind = pieces.indexOf(c.toLowerCase().replace('h', 'n').replace('e', 'b'))
        if (kind < 1) throw new Error('Unknown FEN piece: ' + c)
        board.push(c === c.toUpperCase() ? kind : -kind)
      }
    }
    if (board.length - start !== 9) throw new Error('Expected nine files in rank: ' + row)
  }
  for (const king of [K, -K]) {
    if (board.filter((p) => p === king).length !== 1) throw new Error('Expected one general per side')
  }
  return { board, side: turn === 'b' ? -1 : 1 }
}

// ICCS files run from Red's left to right, rank 0 is Red's home rank.
export function iccs(m: Move) {
  const square = (i: number) => 'abcdefghi'[x(i)] + (9 - y(i))
  return square(m.from) + square(m.to)
}

// Canonical two-field FEN, omitting move clocks and repetition history.
export function formatFen(board: Board, side: number) {
  if (board.length !== 90 || Math.abs(side) !== 1) throw new Error('Invalid position')
  let placement = ''
  for (let i = 0; i < 90; i += 9) {
    if (i) placement += '/'
    let empty = 0
    for (let j = i; j < i + 9; j++) {
      const p = board[j]
      if (!Number.isInteger(p) || Math.abs(p) > 7) throw new Error('Unknown piece')
      if (!p) {
        empty++
        continue
      }
      if (empty) placement += empty
      empty = 0
      const c = pieces[Math.abs(p)]
      placement += p > 0 ? c.toUpperCase() : c
    }
    if (empty) placement += empty
  }
  for (const king of [K, -K])
    if (board.filter((p) => p === king).length !== 1) throw new Error('Expected one general per side')
  return placement + (side === 1 ? ' w' : ' b')
}
