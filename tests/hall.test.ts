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
