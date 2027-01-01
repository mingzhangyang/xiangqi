import { randomUUID } from 'node:crypto'

export type Rules = { minutes: number; increment: number }
export type Ticket = Rules & { user: string; send: (data: object) => void; ready?: string; pair?: Pair }
type Pair = { id: string; players: Ticket[]; until: number }
function compatible(a: Ticket, b: Ticket) {
  return a.minutes === b.minutes && a.increment === b.increment
}
// Pending pairs remain in FIFO order until both sockets confirm the same nonce.
export function matchmaking(commit: (a: Ticket, b: Ticket) => void) {
  const waiting = new Map<string, Ticket>()
  function pair() {
    for (const a of waiting.values()) {
      if (a.pair) continue
      const b = [...waiting.values()].find((b) => b !== a && !b.pair && compatible(a, b))
      if (!b) continue
      const p = { id: randomUUID(), players: [a, b], until: Date.now() + 5000 }
      for (const player of p.players) {
        player.pair = p
        player.send({ check: p.id })
      }
    }
  }
  function leave(t: Ticket) {
    if (waiting.get(t.user) !== t) return
    waiting.delete(t.user)
    for (const player of t.pair?.players ?? []) {
      player.ready = undefined
      player.pair = undefined
    }
    pair()
  }
  function join(t: Ticket) {
    if (waiting.has(t.user) || waiting.size >= 500) return false
    waiting.set(t.user, t)
    t.send({ waiting: true })
    pair()
    return true
  }
  function ready(t: Ticket, id: string) {
    const p = t.pair
    if (!p || p.id !== id || Date.now() >= p.until) return
    t.ready = id
    if (!p.players.every((item) => item.ready === id)) return
    for (const item of p.players) {
      waiting.delete(item.user)
      item.pair = undefined
    }
    commit(p.players[0], p.players[1])
  }
  function tick(now: number) {
    for (const t of [...waiting.values()]) {
      if (t.pair && t.pair.until <= now && !t.ready) {
        leave(t)
        t.send({ error: '等待确认超时，请重新匹配。' })
      }
    }
  }
  return { join, leave, ready, tick, has: (user: string) => waiting.has(user) }
}
