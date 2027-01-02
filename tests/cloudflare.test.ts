import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apply, table, sit, settle, grace, retention, inviteLifetime } from '../service/table.ts'
import { record, delay } from '../service/gallery.ts'
import { nextAlarm, releaseStamp } from '../service/alarms.ts'
import { audienceFrame, playerFrame, options, command } from '../service/protocol.ts'

function seated(minutes = 5) {
  const t = table('abcdef', minutes, 1, 100)
  t.visibility = 1
  t.seats[0].away = undefined
  sit(t, '012345', 300)
  record(t)
  return t
}

test('one alarm covers empty, untimed, half-open, away and finished tables', () => {
  const none = new Set<string>()
  assert.equal(nextAlarm(table('a', 0, 1, 25), 30, none), inviteLifetime + 25)
  const t = seated(0)
  assert.equal(nextAlarm(t, 500, none), Infinity)
  assert.equal(nextAlarm(t, 500, none, 90000), 90000)
  t.seats[1].away = 600
  assert.equal(nextAlarm(t, 800, none), grace + 600)
  assert.ok(settle(t, 150000))
  assert.equal(nextAlarm(t, 150000, none), grace + 600 + retention)
  assert.deepEqual(t.game.result, { winner: 1, reason: '断线超时' })
})

test('a clock and a disconnection tied at the deadline settle once in favour of the clock', () => {
  const t = seated()
  const end = 300300
  t.seats[1].away = end - grace
  assert.equal(nextAlarm(t, 299000, new Set()), end)
  assert.equal(settle(t, end - 1), false)
  assert.equal(settle(t, end + 300), true)
  assert.equal(settle(t, end + 400), false)
  assert.equal(t.updated, end)
  assert.deepEqual(t.game.result, { winner: -1, reason: '超时' })
})

test('spectator releases wake only subscribed rooms, including old games after a rematch', () => {
  const t = seated()
  const play = (i: number, c: object, now: number) => {
    assert.ok(apply(t, t.seats[i], { gameId: t.game.id, rev: t.rev, ...c }, now))
    record(t)
  }
  const b = t.casts![0]
  const watching = new Set([b.key])
  play(0, { move: { from: 70, to: 67 } }, 1000)
  play(1, { resign: true }, 1900)
  play(0, { offer: 'rematch' }, 2100)
  play(1, { answer: 'accept', offerId: t.offer!.id }, 2200)
  assert.equal(nextAlarm(t, delay + 300, watching), delay + 1000)
  assert.equal(nextAlarm(t, delay + 1000, watching), delay + 1900)
  assert.equal(nextAlarm(t, delay + 1900, watching), 302200)
  assert.equal(nextAlarm(t, delay + 300, new Set()), 302200)
  assert.notEqual(releaseStamp(b, delay + 999, 1), releaseStamp(b, delay + 1000, 1))
  assert.notEqual(releaseStamp(b, delay + 1899, 1), releaseStamp(b, delay + 1900, 1))
  assert.notEqual(releaseStamp(b, delay + 1900, 1), releaseStamp(b, delay + 1900, 2))
})

test('both transports restrict configuration and separate snapshots by role', () => {
  assert.deepEqual(options({ side: 1, minutes: 0 }), {
    side: 1,
    minutes: 0,
    increment: 0,
    visibility: 0,
  })
  for (const config of [
    { minutes: '5' },
    { minutes: 0, increment: 3 },
    { side: 2 },
    { visibility: 3 },
    { increment: 1 },
  ])
    assert.equal(options({ side: 1, minutes: 5, ...config }), undefined)
  const t = seated(0)
  const b = t.casts![0]
  const action = { gameId: t.game.id, rev: t.rev }
  assert.deepEqual(command(t, t.seats[0], { ...action, study: { seq: 0, root: 0 } }), {})
  assert.ok(command(t, t.seats[0], { ...action, offer: 'draw' }).publish)
  const p = playerFrame(t, t.seats[0], 1, false)
  assert.equal(p.offer?.type, 'draw')
  assert.equal(p.watch, b.key)
  const view = audienceFrame(b, 1)
  assert.equal(view.side, 0)
  for (const key of ['watch', 'rev', 'offer', 'shared', 'praise', 'deadline', 'seats', 'together'])
    assert.ok(!(key in view))
  for (const id of ['abcdef', '012345']) assert.ok(!JSON.stringify([view, p]).includes('"' + id + '"'))
})

test('objects never hold a standard socket, which would stop them from hibernating', () => {
  for (const name of ['hall', 'room']) {
    const source = readFileSync(new URL(`../cloudflare/${name}.ts`, import.meta.url), 'utf8')
    assert.match(source, /ctx\.acceptWebSocket\(/)
    assert.doesNotMatch(source, /\brefused\b|\.accept\(|\bset(Timeout|Interval)\(/)
  }
})
