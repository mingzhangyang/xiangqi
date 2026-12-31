import { type Board, type Move, checked, moves, play } from './rules.ts'

// A red solution must win against every legal reply, including quiet defenses.
export function defense(b: Board, remaining: number): Move | undefined {
  const replies = moves(b, -1)
  if (remaining <= 0) return replies[0]
  return replies.find((m) => !solve(play(b, m), remaining))
}
export function solve(b: Board, n: number): Move | undefined {
  if (n < 1) return
  const list = moves(b, 1).map((m) => ({ m, next: play(b, m) }))
  list.sort((a, z) => Number(checked(z.next, -1)) - Number(checked(a.next, -1)))
  return list.find(({ next }) => !defense(next, n - 1))?.m
}
