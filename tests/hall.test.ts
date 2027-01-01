import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { table, apply, sit, settle, grace, expired } from '../service/table.ts'
import { openStore } from '../service/store.ts'

function start() {
  const t = table('a', 5, 1, 100)
  t.seats[0].away = undefined
  sit(t, 'b', 200)
  return t
}
test('only current seats, game and revision can play', () => {
  const t = start()
  const c = { gameId: t.game.id, rev: t.rev, move: { from: 70, to: 67 } }
  const [a, b] = t.seats
  for (const s of [b, { ...a }]) assert.equal(apply(t, s, c, 300), false)
  assert.equal(apply(t, a, { ...c, move: { from: 0, to: 1 } }, 300), false)
  assert.ok(apply(t, a, c, 300))
  assert.equal(apply(t, a, c, 301), false)
  assert.equal(apply(t, b, { ...c, resign: true }, 302), false)
  assert.equal(apply(t, b, { gameId: 'old', rev: t.rev, resign: true }, 303), false)
  assert.equal(t.game.steps.length, 2)
})
test('first deadline wins, including time before first move and both disconnected', () => {
  for (const [away, winner, reason] of [
    [1000, -1, '断线超时'],
    [250000, -1, '超时'],
  ] as const) {
    const t = start()
    t.seats[0].away = away
    assert.equal(settle(t, away + 1), false)
    assert.ok(settle(t, 400000))
    assert.deepEqual(t.game.result, { winner, reason })
  }
  const t = start()
  t.seats.forEach((s) => (s.away = 500))
  assert.ok(settle(t, 500 + grace))
  assert.equal(t.game.result?.winner, 0)
  assert.ok(expired(t, 90000000))
})
test('SQLite restores moves and seats, invalidates old offers and marks absent sockets', () => {
  const path = mkdtempSync(tmpdir() + '/hall-') + '/test.db'
  const db = openStore(path)
  const t = start()
  apply(t, t.seats[0], { gameId: t.game.id, rev: t.rev, move: { from: 70, to: 67 } }, 400)
  apply(t, t.seats[0], { gameId: t.game.id, rev: t.rev, offer: 'draw' }, 500)
  db.save(t)
  db.close()
  const restored = openStore(path, 900)
  const r = restored.rooms.get(t.id)!
  assert.deepEqual(r.game, t.game)
  assert.ok(r.seats.every((s) => s.away === 900))
  assert.equal(r.offer, undefined)
  assert.ok(r.rev > t.rev)
  restored.close()
})

import { matchmaking, type Ticket } from '../service/queue.ts'
test('queue checks both sockets, partitions rules and ignores stale ready / close', () => {
  const found: string[] = []
  const queue = matchmaking((a, b) => found.push(a.user + b.user))
  function ticket(user: string, minutes = 5, increment = 0): Ticket {
    return { user, minutes, increment, send() {} }
  }
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((u) => ticket(u))
  assert.ok(queue.join(a))
  assert.ok(!queue.join(ticket('a')))
  queue.join(ticket('x', 15))
  queue.join(ticket('y', 5, 3))
  assert.equal(a.pair, undefined)
  queue.join(b)
  const stale = b.pair!.id
  queue.ready(a, stale)
  queue.leave(b)
  queue.join(c)
  queue.ready(b, stale)
  queue.ready(c, stale)
  queue.ready(a, c.pair!.id)
  assert.deepEqual(found, [])
  queue.ready(c, c.pair!.id)
  assert.deepEqual(found, ['ac'])
  queue.join(b)
  queue.join(d)
  queue.leave(d)
  queue.leave(b)
  queue.join(ticket('e'))
  assert.deepEqual(found, ['ac'])
})

import { project, record, delay } from '../service/gallery.ts'
test('delay gates moves, clocks, result and rematches independently', () => {
  const t = start()
  assert.equal(record(t), undefined)
  t.visibility = 1
  const b = record(t)!
  const [a, other] = t.seats
  function act(s: typeof a, cmd: object, now: number) {
    assert.ok(apply(t, s, { gameId: t.game.id, rev: t.rev, ...cmd }, now))
    record(t)
  }
  act(a, { move: { from: 70, to: 67 } }, 500)
  act(other, { resign: true }, 1000)
  assert.deepEqual(project(b, 499 + delay).steps.length, 1)
  assert.equal(project(b, 500 + delay).steps.length, 2)
  assert.equal(project(b, 999 + delay).result, undefined)
  assert.equal(project(b, 999 + delay).steps[1].clock[1], 300000)
  assert.equal(project(b, 1000 + delay).steps[1].clock[1], 299500)
  act(a, { offer: 'rematch' }, 1100)
  act(other, { answer: 'accept', offerId: t.offer!.id }, 1200)
  assert.notEqual(b.key, t.casts![0].key)
  assert.equal(project(b, 1000 + delay).result?.reason, '认输')
})

import { revise, reconstruct } from '../src/shared.ts'
test('shared analysis has a separate cursor and never changes the game', () => {
  const t = start()
  const a = t.seats[0]
  const move = { from: 70, to: 67 }
  assert.equal(revise(t.game, undefined, 1, { seq: 0, root: 0 }), undefined)
  apply(t, a, { gameId: t.game.id, rev: t.rev, resign: true }, 300)
  const snapshot = JSON.stringify(t.game)
  const base = revise(t.game, undefined, 1, { seq: 0, root: 0 })!
  assert.equal(revise(t.game, base, 1, { seq: 0, move }), undefined)
  assert.equal(revise(t.game, base, 1, { seq: 1, move: { from: 2, to: 4 } }), undefined)
  const next = revise(t.game, base, -1, { seq: 1, move })!
  assert.deepEqual(reconstruct(t.game, next).game.steps[1].move, move)
  assert.deepEqual(revise(t.game, next, 1, { seq: 2, depth: 0 })!.line, [])
  assert.equal(JSON.stringify(t.game), snapshot)
})

test('concurrent queue pairs commit once despite crossed cancellation, timeouts and retries', () => {
  const matched: string[] = []
  const queue = matchmaking((a, b) => matched.push(a.user + b.user))
  const players: Ticket[] = Array.from('abcdefgh', (user) => ({
    user,
    minutes: 15,
    increment: 3,
    send() {},
  }))
  for (const p of players) assert.ok(queue.join(p))
  const [a, b, c, d, e, f, g, h] = players
  const ids = players.map((p) => p.pair!.id)
  queue.ready(a, ids[0])
  queue.ready(c, ids[2])
  queue.ready(f, ids[5])
  queue.leave(a)
  queue.leave(b)
  queue.ready(b, ids[1])
  queue.ready(d, ids[3])
  queue.ready(d, ids[3])
  queue.ready(h, ids[7])
  queue.ready(g, ids[6])
  queue.tick(Date.now() + 6000)
  assert.deepEqual(matched, ['cd', 'gh'])
  assert.ok(!queue.has(e.user))
  assert.ok(queue.has(f.user))
  assert.ok(queue.join(e))
  queue.ready(e, ids[4])
  queue.ready(f, f.pair!.id)
  assert.equal(matched.length, 2)
  queue.ready(e, e.pair!.id)
  assert.deepEqual(matched, ['cd', 'gh', 'fe'])
})

test('increment only rewards accepted moves and a return before grace prevents forfeiture', () => {
  const t = start()
  t.increment = 3
  const [red, black] = t.seats
  black.away = 400
  const c = { gameId: t.game.id, rev: t.rev, move: { from: 70, to: 67 } }
  assert.ok(apply(t, red, c, 1200))
  assert.equal(apply(t, red, c, 1201), false)
  assert.deepEqual(t.game.steps[1].clock, [302000, 300000])
  assert.equal(settle(t, 400 + grace - 1), false)
  black.away = undefined
  assert.equal(settle(t, 400 + grace), false)
})

test('private tables have no audience stream and expire without taking another seat', () => {
  const t = table('host', 0, -1, 500)
  assert.equal(sit(t, 'host'), undefined)
  assert.equal(expired(t, 3600499), false)
  assert.equal(expired(t, 3600500), true)
  assert.equal(record(start()), undefined)
})
