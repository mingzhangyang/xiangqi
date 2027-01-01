import { randomBytes } from 'node:crypto'
import type { Game } from '../src/game.ts'
import type { Table } from './table.ts'

export const delay = 15000
export type Broadcast = {
  key: string
  names: string[]
  times: number[]
  game: Game
  ended?: number
  finalClock?: number[]
}
export function alias(user: string) {
  return (
    '松竹梅兰溪云湖江'[parseInt(user[0], 16) % 8] +
    '风雨雪月舟山石泉'[parseInt(user[1], 16) % 8] +
    user.slice(2, 4).toUpperCase()
  )
}
// Freeze pre-result clocks separately. finish() rewrites the last clock even without a move.
export function record(t: Table) {
  if (!t.visibility || t.seats.length !== 2) return
  t.casts ??= []
  let b = t.casts[0]
  const g = t.game
  if (!b || b.game.id !== g.id) {
    b = {
      key: randomBytes(20).toString('hex'),
      names: [1, -1].map((side) => alias(t.seats.find((s) => s.side === side)!.user)),
      game: g,
      times: [g.since],
    }
    t.casts.unshift(b)
  }
  if (b.ended) return
  if (g.steps.length > b.times.length) b.times.push(g.since || t.updated)
  if (g.result) {
    b.ended = t.updated
    b.finalClock = b.game.steps.at(-1)!.clock
  }
  b.game = g
  return b
}
export function project(b: Broadcast, now: number) {
  const at = now - delay
  const g = b.game
  if (b.ended && b.ended <= at) return g
  const ply = Math.max(
    0,
    b.times.findLastIndex((t) => t <= at),
  )
  const steps = g.steps.slice(0, ply + 1)
  if (b.finalClock && steps.length === g.steps.length)
    steps[ply] = { ...steps[ply], clock: b.finalClock }
  return { ...g, steps, since: b.times[ply], result: undefined }
}
