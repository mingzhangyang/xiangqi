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

// Keep the original five search benchmarks stable. Only the arena uses this larger book.
export const matchOpenings = [
  ...openings,
  { name: '列炮', ...line('h2e2 h9g7 h0g2 b7e7 i0h0 b9c7 b0c2 a9b9') },
  { name: '中炮对反宫马', ...line('h2e2 h9g7 h0g2 b7d7 i0h0 b9c7 g3g4 i9h9') },
  { name: '中炮对单提马', ...line('h2e2 b9c7 h0g2 h9i7 i0h0 i9h9 b0c2 c6c5') },
  { name: '中炮过河车', ...line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 h0h6 g6g5 c3c4 h7i7') },
  { name: '中炮巡河车', ...line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 h0h4 c6c5 b0c2') },
  { name: '五七炮', ...line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 b2c2 g6g5 b0a2') },
  { name: '五六炮', ...line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 b2d2 c6c5 b0c2') },
  { name: '顺炮横车', ...line('h2e2 h7e7 h0g2 h9g7 i0i1 i9h9 i1f1 b9c7') },
  { name: '起马对挺卒', ...line('h0g2 g6g5 c3c4 b9c7 b0c2 h9g7 i0h0 i9i8') },
  { name: '起马对中炮', ...line('h0g2 h7e7 c3c4 h9g7 b0c2 i9h9 c0e2 b9c7') },
  { name: '起马对起马', ...line('b0c2 h9g7 g3g4 c6c5 h0g2 b9c7 a0a1 i9i8') },
  { name: '飞相对挺卒', ...line('c0e2 c6c5 b0c2 b9c7 h0g2 h9g7 g3g4') },
  { name: '飞相对飞象', ...line('g0e2 c9e7 h0g2 b9c7 c3c4 g6g5 b0c2') },
  { name: '飞相对过宫炮', ...line('c0e2 h7d7 h0g2 b9c7 c3c4 h9g7 i0h0') },
  { name: '仙人指路对挺卒', ...line('g3g4 c6c5 h0g2 b9c7 b2e2 h9g7 b0c2 i9i8') },
  { name: '仙人指路对中炮', ...line('c3c4 h7e7 b0c2 h9g7 h0g2 i9h9 c0e2') },
  { name: '仙人指路对飞象', ...line('g3g4 g9e7 b2e2 h9g7 h0g2 b9c7 b0c2') },
  { name: '过宫炮对中炮', ...line('h2d2 h7e7 h0g2 h9g7 c3c4 i9h9 b0c2') },
  { name: '士角炮', ...line('b2d2 h9g7 b0c2 g6g5 h0g2 b9c7 i0h0') },
  { name: '仕角开局', ...line('d0e1 h7e7 h0g2 h9g7 g0e2 b9c7 c3c4') },
]

// Reserved for a separate paired match after the palace defense change.
export const validationOpenings = [
  { name: '中炮直车进三兵', ...line('h2e2 h9g7 h0g2 i9h9 i0h0 b9c7 g3g4 c6c5 b0c2 b7b3') },
  { name: '中炮七路马', ...line('h2e2 h9g7 h0g2 i9h9 b0c2 g6g5 i0h0 b9c7 a0a1') },
  { name: '中炮对左象', ...line('h2e2 h9g7 h0g2 c9e7 i0h0 b9c7 g3g4 i9i8 b0c2') },
  { name: '中炮缓开车', ...line('h2e2 h9g7 b0c2 b9c7 c3c4 c6c5 h0g2 g6g5') },
  { name: '中炮对右横车', ...line('h2e2 b9c7 h0g2 a9a8 i0h0 a8f8 b0c2 h9g7') },
  { name: '中炮横车对屏风马', ...line('h2e2 h9g7 h0g2 i9h9 i0i1 b9c7 i1d1 g6g5') },
  { name: '五八炮进七兵', ...line('h2e2 h9g7 h0g2 i9h9 c3c4 b9c7 b2b6 g6g5 b0c2') },
  { name: '顺炮进三兵', ...line('h2e2 h7e7 h0g2 h9g7 i0h0 i9i8 g3g4 b9c7 b0c2') },
  { name: '顺炮双横车', ...line('h2e2 h7e7 h0g2 h9g7 i0i1 i9i8 b0c2 b9c7') },
  { name: '列炮进七兵', ...line('h2e2 h9g7 h0g2 b7e7 c3c4 i9h9 b0c2 b9c7') },
  { name: '飞相对左中炮', ...line('c0e2 b7e7 b0c2 b9c7 a0b0 a9a8 g3g4 h9g7') },
  { name: '飞相对进七卒', ...line('c0e2 g6g5 b0c2 h9g7 c3c4 b9c7 h0g2 i9i8') },
  { name: '飞相对士角炮', ...line('c0e2 b7d7 h0g2 b9c7 c3c4 h9g7 b0c2') },
  { name: '飞相双正马', ...line('c0e2 c9e7 b0c2 b9c7 h0g2 h9g7 i0i1 i9i8') },
  { name: '起马转中炮', ...line('h0g2 c6c5 b2e2 b9c7 a0a1 h9g7 b0c2 i9i8') },
  { name: '起马转飞相', ...line('h0g2 g6g5 c0e2 h9g7 b0c2 b9c7 a0a1 i9i8') },
  { name: '起马对飞象', ...line('b0c2 c9e7 g3g4 h9g7 h0g2 b9c7 a0a1 c6c5') },
  { name: '挺三兵对卒底炮', ...line('g3g4 h7g7 h2e2 g9e7 h0i2 h9f8 i0h0 b9c7') },
  { name: '挺七兵对右马', ...line('c3c4 b9c7 b0c2 g6g5 h2f2 h9g7 h0g2 i9h9') },
  { name: '挺七兵对过宫炮', ...line('c3c4 h7d7 b0c2 h9g7 g3g4 b9c7 h0g2') },
  { name: '过宫炮对飞象', ...line('h2d2 c9e7 h0g2 h9g7 i0h0 b9c7 b0c2') },
  { name: '过宫炮对挺卒', ...line('h2d2 c6c5 h0g2 b9c7 b0c2 h9g7 c0e2') },
  { name: '士角炮对中炮', ...line('b2d2 h7e7 h0g2 h9g7 c3c4 i9h9 b0c2') },
  { name: '边马对中炮', ...line('b0a2 h7e7 c3c4 h9g7 h0g2 i9h9 c0e2 b9c7') },
]
