import { Scan, Undo2 } from 'lucide-react'
import { useTimes } from './useTimes.ts'
import { type Game, formatTime, turn } from './game.ts'
import { sideName } from './engine.ts'
export function FocusTools({
  game,
  offset,
  flip,
  exit,
  undo,
}: {
  game: Game
  offset?: number
  flip: boolean
  exit: () => void
  undo?: () => void
}) {
  const times = useTimes(game, offset)
  function player(side: number) {
    const active = turn(game) === side && !game.result
    const t = times[side === 1 ? 0 : 1]
    return (
      <span className={active ? 'active' : ''}>
        <i className={side === 1 ? 'red' : 'black'} />
        {sideName(side)}
        <strong className={game.minutes && t <= 30000 ? 'low' : ''}>{formatTime(t)}</strong>
      </span>
    )
  }
  return (
    <div className="focus-tools panel">
      {player(flip ? 1 : -1)}
      {player(flip ? -1 : 1)}
      {undo && (
        <button onClick={undo} title="悔棋" aria-label="悔棋">
          <Undo2 />
        </button>
      )}
      <button autoFocus onClick={exit} title="退出专注" aria-label="退出专注">
        <Scan />
        <span>退出专注</span>
      </button>
    </div>
  )
}
