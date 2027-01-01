import { useEffect, useReducer } from 'react'
import { clock, type Game } from './game.ts'

// Clock ticks should only repaint the clock surface, never the 90 squares.
export function useTimes(game: Game, offset = 0) {
  const [, refresh] = useReducer((n) => n + 1, 0)
  const running = !!game.since && !game.result
  useEffect(() => {
    if (!running) return
    const timer = setInterval(refresh, 250)
    return () => clearInterval(timer)
  }, [running])
  return clock(game, Date.now() + offset)
}
