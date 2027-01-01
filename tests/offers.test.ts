import test from 'node:test'
import assert from 'node:assert/strict'
import { create, defaults, makeMove, finish } from '../src/game.ts'
import { negotiate } from '../src/offers.ts'

const game = makeMove(create({ ...defaults, mode: 'room', minutes: 0 }), { from: 70, to: 67 })
test('only an opponent can accept a current offer, either player can withdraw', () => {
  const start = { game }
  assert.equal(negotiate(start, 1, { offer: 'rematch' }), start)
  const pending = negotiate(start, 1, { offer: 'draw' })
  const accept = { answer: 'accept', offerId: pending.offer!.id }
  assert.equal(negotiate(pending, 1, accept), pending)
  assert.equal(negotiate(pending, -1, { ...accept, offerId: 'old' }), pending)
  for (const side of [1, -1])
    assert.equal(negotiate(pending, side, { ...accept, answer: 'decline' }).offer, undefined)
  const agreed = negotiate(pending, -1, accept)
  assert.equal(agreed.game.result?.winner, 0)
  assert.equal(agreed.offer, undefined)
  assert.equal(game.result, undefined)
})
test('rematch requires consent, swaps sides, retains time control and starts a new archive', () => {
  const end = { game: finish(game, 1, '认输') }
  assert.equal(negotiate(end, 1, { offer: 'draw' }), end)
  const pending = negotiate(end, -1, { offer: 'rematch' })
  const next = negotiate(pending, 1, { answer: 'accept', offerId: pending.offer!.id })
  assert.equal(next.game.side, -game.side)
  assert.notEqual(next.game.id, game.id)
  assert.equal(next.game.minutes, game.minutes)
  assert.equal(next.game.steps.length, 1)
  assert.equal(next.offer, undefined)
})
