import { search, solve, defense, opening, moves, play, type Move } from '../engine/index.ts'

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
