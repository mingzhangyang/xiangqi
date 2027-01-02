import type { Shared } from '../src/shared.ts'
import type { Broadcast } from './gallery.ts'
import { randomBytes, randomInt } from 'node:crypto'
import { create, finish, makeMove, turn, type Game } from '../src/game.ts'
import { negotiate, type Offer } from '../src/offers.ts'

export const grace = 90_000
export type Seat = { user: string; side: number; away?: number; lastNote?: number; lastOffer?: number }
export type Table = {
  visibility?: number
  casts?: Broadcast[]
  shared?: Shared
  praise?: number[]
  matched?: boolean
  increment: number
  id: string
  game: Game
  rev: number
  seats: Seat[]
  offer?: Offer
  updated: number
}
export function table(user: string, minutes: number, side: number, now = Date.now()): Table {
  const game = create({ mode: 'room', minutes, side: side || (randomInt(2) ? 1 : -1), level: 1 })
  return {
    increment: 0,
    id: randomBytes(6).toString('hex').toUpperCase(),
    game,
    seats: [{ user, side: game.side, away: now }],
    rev: 0,
    updated: now,
  }
}
export function touch(t: Table, now = Date.now()) {
  t.rev++
  t.updated = now
}
export function sit(t: Table, user: string, now = Date.now()) {
  if (t.seats.length !== 1 || t.seats[0].user === user) return
  const seat: Seat = { user, side: -t.seats[0].side }
  t.seats.push(seat)
  t.game.since = now
  touch(t, now)
  return seat
}
export const retention = 86400000
export const inviteLifetime = 3600000
function flagAt(g: Game) {
  return g.minutes ? g.since + g.steps.at(-1)!.clock[turn(g) === 1 ? 0 : 1] : Infinity
}
export function deadline(t: Table) {
  const g = t.game
  if (g.result) return t.updated + retention
  if (t.seats.length < 2) return t.updated + inviteLifetime
  return Math.min(flagAt(g), ...t.seats.map((s) => (s.away ?? Infinity) + grace))
}
// Resolve the earliest elapsed deadline, even on a late tick or a cold restart.
export function settle(t: Table, now = Date.now()) {
  const g = t.game
  if (g.result || t.seats.length !== 2) return false
  const end = deadline(t)
  if (now < end) return false
  const side = turn(g)
  const first = t.seats.slice().sort((a, b) => (a.away ?? Infinity) - (b.away ?? Infinity))[0]
  const lost = (first.away ?? Infinity) + grace
  const both = t.seats.every((s) => s.away !== undefined && s.away <= end)
  t.game =
    flagAt(g) <= lost
      ? finish(g, -side, '超时', end)
      : finish(g, both ? 0 : -first.side, both ? '双方离线' : '断线超时', end)
  t.offer = undefined
  touch(t, end)
  return true
}
export function expired(t: Table, now: number) {
  return (!!t.game.result || t.seats.length === 1) && now >= deadline(t)
}
export type Command = {
  gameId: string
  rev: number
  move?: { from: number; to: number }
  resign?: boolean
  offer?: string
  answer?: string
  offerId?: string
}
export function apply(t: Table, seat: Seat, c: Command, now = Date.now()) {
  if (settle(t, now)) return true
  if (
    t.seats.length !== 2 ||
    !t.seats.includes(seat) ||
    seat.away !== undefined ||
    c.gameId !== t.game.id ||
    c.rev !== t.rev
  )
    return false
  const g = t.game
  if (c.offer || c.answer) {
    if (t.seats.some((s) => s.away !== undefined)) return false
    if (c.offer && seat.lastOffer && now - seat.lastOffer < 500) return false
    const next = negotiate(t, seat.side, c)
    if (next === t) return false
    if (c.offer) seat.lastOffer = now
    if (next.game.id !== g.id) {
      for (const s of t.seats) s.side = -s.side
      t.shared = undefined
      t.praise = []
      for (const s of t.seats) s.lastOffer = s.lastNote = undefined
      next.game.since = now
    }
    t.game = next.game
    t.offer = next.offer
  } else {
    if (g.result) return false
    if (c.resign === true) t.game = finish(g, -seat.side, '认输', now)
    else if (c.move && turn(g) === seat.side) {
      const { from, to } = c.move
      t.game = makeMove(g, { from, to }, now)
    }
    if (t.game === g) return false
    if (t.increment && t.game.steps.length > g.steps.length && !t.game.result)
      t.game.steps.at(-1)!.clock[seat.side === 1 ? 0 : 1] += 1000 * t.increment
    t.offer = undefined
  }
  touch(t, now)
  return true
}
