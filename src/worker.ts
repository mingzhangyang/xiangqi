import { search, solve, defense } from './search.ts'
import { moves, play, initial, type Board, type Move } from './engine.ts'

// Conventional first moves, indexed from the initial red perspective.
function opening(b: Board, side: number, previous: string[] = []): Move | undefined {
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
self.onmessage = ({ data: { b, side, level, previous, remaining, forecast } }) => {
  if (forecast) {
    const line: Move[] = []
    for (let ply = 0; ply < 3; ply++) {
      if (!moves(b, side).length) break
      const move =
        remaining !== undefined && side === 1
          ? solve(b, remaining--)
          : (opening(b, side, previous) ?? search(b, side, 3, previous, ply ? 245 : 720))
      if (!move) break
      previous.push(b.join())
      line.push(move)
      b = play(b, move)
      side = -side
    }
    self.postMessage({ line })
    return
  }
  if (remaining === undefined)
    self.postMessage({
      move: (level > 0 ? opening(b, side, previous) : undefined) ?? search(b, side, level, previous),
    })
  else {
    const refutation = defense(b, remaining)
    self.postMessage({ move: refutation || moves(b, -1)[0], failed: !!refutation })
  }
}
