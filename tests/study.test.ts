import assert from 'node:assert/strict'
import test from 'node:test'
import { initial, moves, play } from '../src/engine.ts'
import { create, makeMove, finish, turn } from '../src/game.ts'
import {
  choices,
  openTree,
  rewind,
  extend,
  startStudy,
  tryMove,
  inspectPosition,
  exposedTargets,
} from '../src/study.ts'

const shot = { from: 70, to: 7 }
const center = { from: 70, to: 67 }
test('a study is an isolated, untimed branch, including when Black moves first', () => {
  const g = makeMove(create(), center, 1000)
  const record = structuredClone(g)
  const root = startStudy(g, 1)
  assert.equal(turn(root), -1)
  const next = tryMove(root, { from: 7, to: 24 })
  assert.equal(next.steps.length, 3)
  assert.equal(next.since, 0)
  assert.deepEqual(g, record)
  assert.equal(tryMove(root, center), root)
  assert.equal(startStudy(g, 0).steps.length, 1)
  assert.equal(startStudy(finish(g, -1, '认输'), 1).result, undefined)
})
test('the opening cannon capture can be recaptured but a central cannon cannot', () => {
  const copy = initial.slice()
  const danger = exposedTargets(copy, moves(copy, 1, 70))
  assert(danger.has(7))
  assert(!danger.has(67))
  const position = inspectPosition(play(copy, shot), -1, shot)
  assert.equal(position.reply?.to, 7)
  assert.equal(position.reply?.from, 8)
  assert.deepEqual(copy, initial)
  assert.equal(inspectPosition(copy, 1).score, 0)
  assert.match(position.fen, / b$/)
})
test('no suggestion or illegal continuation after mate or immobilization', () => {
  const g = create()
  const board = Array(90).fill(0)
  board[4] = -1
  board[84] = 1
  board[12] = 5
  board[17] = 5
  g.steps[0].board = board
  const end = tryMove(startStudy(g, 0), { from: 17, to: 14 })
  assert.equal(end.result?.reason, '困毙')
  assert.equal(inspectPosition(end.steps.at(-1)!.board, -1).reply, undefined)
  assert.equal(tryMove(end, shot), end)
})

test('alternate lines survive backtracking and never bleed into another position', () => {
  const root = openTree(create(), 0)
  const first = extend(root, shot)
  const reply = extend(first, { from: 8, to: 7 })
  const other = extend(rewind(reply, 0), center)
  assert.equal(choices(other).length, 0)
  const atRoot = rewind(other, 0)
  assert.deepEqual(
    choices(atRoot).map((g) => g.steps.at(-1)?.label),
    ['炮二进七', '炮二平五'],
  )
  assert.equal(extend(atRoot, shot).game, first.game)
  assert.equal(choices(extend(atRoot, shot))[0], reply.game)
  assert.equal(extend(root, { from: 70, to: 66 }).game.steps.length, 2)
  assert.equal(choices(root).length, 0)
})
