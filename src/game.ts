import { initial, type Board, type Move, play, moves, checked, notation } from './engine.ts'
import type { Position } from './position.ts'
import { puzzles } from './puzzles.ts'
export const levels = ['初级', '中级', '高级']
export const modes = { ai: '人机对弈', local: '同屏对弈', room: '好友对弈', puzzle: '残局挑战' }
export type Options = {
  mode: keyof typeof modes
  minutes: number
  level: number
  side: number
  puzzle?: number
}
export type Step = { board: Board; move?: Move; label?: string; clock: number[] }
export type Game = Options & {
  id: string
  startSide?: number
  custom?: boolean
  steps: Step[]
  since: number
  result?: { winner: number; reason: string }
}
export const defaults: Options = { mode: 'ai', minutes: 15, level: 1, side: 1 }
export function create(o: Options = defaults, position?: Position): Game {
  const board = position?.board.slice() ?? (o.mode === 'puzzle' ? puzzles[o.puzzle!].board : initial)
  return {
    ...o,
    ...(position ? { startSide: position.side, custom: true } : {}),
    id:
      crypto.randomUUID?.() ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
        v.toString(16).padStart(2, '0'),
      ).join(''),
    steps: [{ board, clock: [o.minutes * 60000, o.minutes * 60000] }],
    since: 0,
  }
}
export const sideAt = (g: Game, index: number) => (g.startSide ?? 1) * (index % 2 ? -1 : 1)
export const turn = (g: Game) => sideAt(g, g.steps.length - 1)
export function clock(g: Game, now = Date.now()) {
  const times = g.steps.at(-1)!.clock.slice()
  const i = turn(g) === 1 ? 0 : 1
  if (g.since && !g.result)
    times[i] = Math.max(0, times[i] + Math.max(0, now - g.since) * (g.minutes ? -1 : 1))
  return times
}
export function finish(g: Game, winner: number, reason: string, now = Date.now()): Game {
  const steps = g.steps.slice()
  steps[steps.length - 1] = { ...steps.at(-1)!, clock: clock(g, now) }
  return { ...g, steps, since: 0, result: { winner, reason } }
}
export function timeout(g: Game, now = Date.now()) {
  return !g.result && g.minutes && clock(g, now).includes(0) ? finish(g, -turn(g), '超时', now) : g
}
export function makeMove(g: Game, m: Move, now = Date.now()): Game {
  const b = g.steps.at(-1)!.board,
    s = turn(g)
  if (g.result || !moves(b, s).some((a) => a.from === m.from && a.to === m.to)) return g
  const t = timeout(g, now)
  if (t !== g) return t
  const board = play(b, m)
  const steps = [...g.steps, { board, move: m, label: notation(b, m), clock: clock(g, now) }]
  const next = { ...g, steps, since: now }
  if (!moves(board, -s).length) return finish(next, s, checked(board, -s) ? '绝杀' : '困毙', now)
  const key = board.join()
  if (
    steps.filter(({ board }, i) => i % 2 === (steps.length - 1) % 2 && board.join() === key).length >= 3
  )
    return finish(next, 0, '三次重复', now)
  if (
    steps.length > 120 &&
    steps
      .slice(-120)
      .every(
        (step) => step.board.filter(Boolean).length === steps.at(-121)!.board.filter(Boolean).length,
      )
  )
    return finish(next, 0, '六十回合未吃子', now)
  return next
}
export const formatTime = (ms: number) =>
  [Math.floor(Math.ceil(ms / 1000) / 60), Math.ceil(ms / 1000) % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':')
export function title(g: Options) {
  return g.mode === 'puzzle'
    ? puzzles[g.puzzle!].title
    : modes[g.mode] + (g.mode === 'ai' ? ' · ' + levels[g.level] : '')
}
