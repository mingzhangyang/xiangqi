import { K, A, H, R, C, P, E } from './engine.ts'
function puzzle(title: string, limit: number, red: number[][], black: number[][]) {
  const board = Array(90).fill(0)
  for (const [p, x, y] of red) board[x + y * 9] = p
  for (const [p, x, y] of black) board[x + y * 9] = -p
  return { title, limit, board }
}
export const puzzles = [
  puzzle(
    '双车错',
    1,
    [
      [K, 3, 9],
      [R, 0, 1],
      [R, 8, 3],
    ],
    [
      [K, 4, 0],
      [E, 2, 0],
      [P, 3, 6],
      [H, 6, 4],
    ],
  ),
  puzzle(
    '重炮叠影',
    1,
    [
      [K, 4, 9],
      [C, 4, 6],
      [C, 1, 8],
      [A, 3, 9],
    ],
    [
      [K, 4, 0],
      [A, 3, 0],
      [A, 5, 0],
      [H, 5, 2],
      [R, 0, 2],
    ],
  ),
  puzzle(
    '马后炮',
    1,
    [
      [K, 4, 9],
      [H, 4, 2],
      [C, 7, 5],
      [P, 0, 4],
    ],
    [
      [K, 4, 0],
      [P, 3, 3],
      [R, 1, 6],
      [E, 6, 0],
    ],
  ),
  puzzle(
    '铁门栓',
    2,
    [
      [K, 4, 9],
      [R, 0, 3],
      [C, 4, 5],
      [H, 6, 4],
      [H, 3, 4],
    ],
    [
      [K, 4, 0],
      [A, 5, 0],
      [A, 3, 0],
      [E, 6, 0],
      [H, 1, 2],
    ],
  ),
  puzzle(
    '长驱直入',
    2,
    [
      [K, 3, 9],
      [R, 0, 4],
      [R, 8, 5],
      [P, 6, 5],
      [H, 7, 3],
    ],
    [
      [K, 4, 0],
      [E, 2, 0],
      [P, 3, 6],
      [E, 6, 0],
    ],
  ),
  puzzle(
    '卧槽惊雷',
    3,
    [
      [K, 4, 9],
      [H, 8, 2],
      [R, 1, 3],
      [P, 4, 4],
    ],
    [
      [K, 4, 0],
      [A, 3, 0],
      [A, 4, 1],
      [E, 2, 0],
      [C, 7, 4],
    ],
  ),
]
