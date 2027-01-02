import { delay, type Broadcast } from './gallery.ts'
import { deadline, retention, type Table } from './table.ts'

// Recompute from absolute timestamps on wake. A room needs just one platform
// alarm, including when spectators are still watching an earlier game.
export function nextAlarm(t: Table, now: number, streams: Set<string>, idleAt = Infinity) {
  let next = Math.min(deadline(t), idleAt)
  for (const b of t.casts ?? []) {
    if (b.ended) next = Math.min(next, b.ended + retention)
    if (!streams.has(b.key)) continue
    const release = b.times.find((at) => at + delay > now)
    if (release !== undefined) next = Math.min(next, release + delay)
    if (b.ended && b.ended + delay > now) next = Math.min(next, b.ended + delay)
  }
  return next
}

export function releaseStamp(b: Broadcast, now: number, count: number) {
  return [
    b.times.findLastIndex((at) => at + delay <= now),
    !!b.ended && b.ended + delay <= now,
    count,
  ].join('/')
}
