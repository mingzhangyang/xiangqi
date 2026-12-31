import { moves, initial, type Board, type Move } from './rules.ts'

// Conventional first moves, indexed from the initial red perspective.
export function opening(b: Board, side: number, previous: string[] = []): Move | undefined {
  if (
    previous.length !== (side === 1 ? 0 : 1) ||
    (side === 1 ? b.join() : previous[0]) !== initial.join()
  )
    return
  let choices =
    side === 1
      ? [
          [70, 67],
          [82, 65],
          [60, 51],
          [64, 67],
        ]
      : [
          [7, 24],
          [1, 20],
          [19, 22],
          [25, 22],
        ]
  if (side === -1 && b[67] === 6)
    choices =
      b[70] === 0
        ? [
            [7, 24],
            [7, 24],
            [1, 20],
            [25, 22],
          ]
        : [
            [1, 20],
            [1, 20],
            [7, 24],
            [19, 22],
          ]
  const [from, to] = choices[Math.floor(Math.random() * choices.length)]
  if (moves(b, side, from).some((m) => m.to === to)) return { from, to }
}
