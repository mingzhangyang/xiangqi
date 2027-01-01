import binary from './yijing.wasm?url&inline'
import { loadEngine } from './wasm.ts'
import { search as baseline, solve, defense, opening, moves, play, type Move } from '../engine/index.ts'

self.onmessage = async ({ data: { b, side, level, previous, remaining, forecast, engine } }) => {
  let wasm: ReturnType<typeof loadEngine> | undefined
  let backend = 'ts'
  const useWasm = () => engine === 'wasm' || engine === 'nnue' || engine === 'deep'
  const search: typeof baseline = (board, turn, difficulty, history, budget) => {
    if (useWasm() && difficulty >= 2) {
      try {
        wasm ??= loadEngine(Uint8Array.from(atob(binary.split(',')[1]), (c) => c.charCodeAt(0)))
        const { move } = wasm(
          board,
          turn,
          difficulty === 2 ? 7 : 6,
          budget ?? (difficulty === 2 ? 1550 : 950),
          engine === 'deep' ? 'deep' : engine === 'nnue',
          history,
        )
        if (move && moves(board, turn).some((m) => m.from === move.from && m.to === move.to)) {
          backend = engine
          return move
        }
      } catch (error) {
        console.warn('Yijing WASM unavailable', error)
        engine = 'ts'
      }
    }
    return baseline(board, turn, difficulty, history, budget)
  }
  if (import.meta.env.DEV && !binary.startsWith('data:') && useWasm()) {
    try {
      wasm = loadEngine(new Uint8Array(await (await fetch(binary)).arrayBuffer()))
    } catch (error) {
      console.warn('Yijing WASM unavailable', error)
      engine = 'ts'
    }
  }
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
    self.postMessage({ line, backend })
    return
  }
  if (remaining === undefined)
    self.postMessage({
      move: (level > 0 ? opening(b, side, previous) : undefined) ?? search(b, side, level, previous),
      backend,
    })
  else {
    const refutation = defense(b, remaining)
    self.postMessage({ move: refutation || moves(b, -1)[0], failed: !!refutation })
  }
}
