import { type Seat, type Table, apply, grace } from './table.ts'
import { project, delay, alias, type Broadcast } from './gallery.ts'
import { turn } from '../src/game.ts'
import { revise } from '../src/shared.ts'
import { availableNotes } from '../src/hall.ts'

export function options(data: Record<string, unknown>) {
  const { minutes, side, increment = 0, visibility = 0 } = data
  if (
    typeof side !== 'number' ||
    typeof minutes !== 'number' ||
    typeof increment !== 'number' ||
    typeof visibility !== 'number' ||
    ![0, 1, 2].includes(visibility) ||
    ![0, 5, 15, 30].includes(minutes) ||
    ![1, -1, 0].includes(side) ||
    !(minutes ? [0, 3] : [0]).includes(increment)
  )
    return
  return { minutes, side, increment, visibility }
}

export function audienceFrame(b: Broadcast, viewers: number, now = Date.now()) {
  return {
    game: project(b, now),
    now,
    side: 0,
    watching: true,
    names: b.names,
    viewers,
    joined: true,
    delay,
  }
}

export function playerFrame(t: Table, s: Seat, viewers: number, together: boolean) {
  const other = t.seats.find((o) => o !== s)
  return {
    game: t.game,
    matched: t.matched,
    visibility: t.visibility,
    watch: t.casts?.[0]?.key,
    viewers,
    praise: t.praise,
    increment: t.increment,
    opponent: other ? alias(other.user) : undefined,
    offer: t.offer,
    rev: t.rev,
    side: s.side,
    shared: t.shared,
    together,
    now: Date.now(),
    joined: !!other,
    online: !!other && other.away === undefined,
    deadline: other?.away ? other.away + grace : undefined,
  }
}

export type Update = {
  persist?: boolean
  publish?: boolean
  refresh?: boolean
  self?: object
  other?: object
  together?: boolean
}
// The transport authenticates the seat before calling this reducer, then commits
// the change before sending either a snapshot or the audience-specific replies.
export function command(room: Table, seat: Seat, data: Record<string, unknown>): Update {
  const game = room.game
  if (typeof data.together === 'boolean') {
    if (!game.result || data.gameId !== game.id) return {}
    return { together: data.together, other: { present: data.together } }
  }
  if (data.study) {
    if (!game.result || data.gameId !== game.id) return {}
    const next = revise(game, room.shared, seat.side, data.study as Parameters<typeof revise>[3])
    if (!next) return { self: { info: '变化已更新或达到 24 手上限' }, refresh: true }
    room.shared = next
    return { persist: true, self: { variation: next }, other: { variation: next } }
  }
  if (data.note) {
    const ply = game.steps.length - 1,
      other = room.seats.find((s) => s !== seat)
    if (
      !other ||
      other.away !== undefined ||
      data.gameId !== game.id ||
      data.rev !== room.rev ||
      typeof data.note !== 'string' ||
      !availableNotes(!!game.result, ply, turn(game) === seat.side).includes(data.note)
    )
      return {}
    const now = Date.now()
    if (seat.lastNote && now - seat.lastNote < 8000) return { self: { info: '稍候再致意' } }
    seat.lastNote = now
    const mark = data.note === '好棋' ? ply : undefined
    if (mark) room.praise = [...new Set([...(room.praise ?? []), ply])]
    return {
      persist: true,
      other: { note: data.note, ply },
      self: { info: '已致意 · ' + data.note, mark },
    }
  }
  const pending = room.offer
  if (!apply(room, seat, data as Parameters<typeof apply>[2]))
    return { self: { info: '操作未生效 · 已同步棋局' }, refresh: true }
  return {
    publish: true,
    other:
      data.answer === 'decline' && pending && pending.from !== seat.side
        ? { info: '对方婉拒了提议' }
        : undefined,
  }
}
