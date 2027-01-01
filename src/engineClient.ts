import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { type Game, makeMove, turn, sideAt, finish } from './game.ts'
import type { Move } from './engine.ts'
import { puzzles } from './puzzles.ts'
export const createEngineWorker = () =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
const searchEngine = new URLSearchParams(location.search).get('engine') ?? 'wasm'

export function useOpponent(local: Game, setLocal: Dispatch<SetStateAction<Game>>, online: boolean) {
  const thinking =
    !online && !local.result && ['ai', 'puzzle'].includes(local.mode) && turn(local) !== local.side
  useEffect(() => {
    if (!thinking) return
    const w = createEngineWorker()
    const start = Date.now()
    let handle: number
    w.onmessage = ({ data }) => {
      handle = window.setTimeout(
        () => {
          setLocal((old) => {
            if (old !== local) return old
            const next = makeMove(old, data.move)
            return data.failed ? finish(next, -1, '未能在限定步数内取胜') : next
          })
        },
        Math.max(40, 650 - (Date.now() - start)),
      )
    }
    w.postMessage({
      engine: searchEngine,
      b: local.steps.at(-1)!.board,
      side: turn(local),
      level: local.level,
      previous: local.steps.slice(-11, -1).map((v) => v.board.join()),
      remaining:
        local.mode === 'puzzle'
          ? puzzles[local.puzzle!].limit - Math.floor(local.steps.length / 2)
          : undefined,
    })
    return () => {
      clearTimeout(handle)
      w.terminate()
    }
  }, [thinking, local])
  return thinking
}

export function useForecast({
  busy,
  game,
  index,
  study,
  setBusy,
  suggest,
  say,
}: {
  busy: boolean
  game: Game
  index: number
  study?: Game
  setBusy: (busy: boolean) => void
  suggest: (line: Move[]) => void
  say: (message: string) => void
}) {
  const g = study ?? game
  const board = g.steps[index].board
  const side = sideAt(g, index)
  const puzzle = !study && g.mode === 'puzzle'

  useEffect(() => {
    if (!busy) return
    const w = createEngineWorker()
    w.onerror = () => {
      setBusy(false)
      say('分析未完成，请重试')
    }
    w.onmessage = ({ data }) => {
      suggest(data.line)
      setBusy(false)
      if (!data.line.length) say('当前局面无解，请悔棋重试')
    }
    w.postMessage({
      engine: searchEngine,
      b: board,
      side,
      level: 3,
      forecast: true,
      previous: g.steps
        .slice(0, index)
        .slice(-10)
        .map((step) => step.board.join()),
      remaining: puzzle && side === 1 ? puzzles[g.puzzle!].limit - index / 2 : undefined,
    })
    return () => w.terminate()
  }, [busy, board])
}
