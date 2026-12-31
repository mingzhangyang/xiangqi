import { initial, iccs, moves, play, type Move } from '../engine/index.ts'

export function line(sequence: string) {
  let board = initial,
    side = 1
  const history: Move[] = []
  for (const token of sequence.split(' ')) {
    const move = moves(board, side).find((m) => iccs(m) === token)
    if (!move) throw new Error('Illegal setup move: ' + token + ' in ' + sequence)
    history.push(move)
    board = play(board, move)
    side = -side
  }
  return { board, side, history }
}

export const openings = [
  { name: '中炮对屏风马', ...line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 c3c4 g6g5') },
  { name: '仙人指路', ...line('c3c4 b7c7 b2e2 c9e7 b0a2 b9d8 a0b0') },
  { name: '飞相局', ...line('c0e2 h7e7 b0c2 h9g7 a0b0 i9h9 h0g2 g6g5') },
  { name: '顺炮', ...line('h2e2 h7e7 h0g2 h9g7 i0h0 i9i8 b0c2 i8d8 g3g4') },
]

export const positions = [{ name: '初始局面', board: initial, side: 1 }, ...openings]
