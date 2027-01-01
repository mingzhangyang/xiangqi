import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { create, defaults, makeMove, finish } from '../src/game.ts'
import { parseFen, play, initial, iccs, moves, solve, checked } from '../engine/index.ts'
import { lessons, matches, tactics } from '../src/course.ts'
import { validatePosition } from '../src/position.ts'
import {
  emptyJournal,
  dropCard,
  record,
  dashboard,
  today,
  addCard,
  autoCard,
  cardFrom,
  independent,
} from '../src/training.ts'
import { grade, hintFor } from '../src/grading.ts'
import { compareMoves, type Search } from '../src/review.ts'
import { loadEngine } from '../src/wasm.ts'
const wasm = loadEngine(readFileSync('src/yijing.wasm'))
const search: Search = (b, s, d, ms, p) => wasm(b, s, d, ms, false, p)
const base = create(defaults, parseFen('4k4/8R/9/9/9/9/9/9/9/3K5 w'))
const wrong = { from: 17, to: 13 }
const game = finish(makeMove(base, wrong), -1, '认输')
const decision = compareMoves(game, 0, wrong, search)
const personal = cardFrom(game, 0, decision, 7)!

test('each practice board is legal and every lesson demonstrates its stated action', () => {
  const tasks = [...tactics, ...lessons, ...matches]
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length)
  for (const t of tasks) assert.equal(validatePosition(t.board, t.side), '', t.title)
  for (const task of lessons) {
    if (task.kind === 'opening') {
      let b = initial
      for (const [i, m] of task.setup.entries()) {
        assert.ok(moves(b, i % 2 ? -1 : 1, m.from).some((a) => a.to === m.to))
        b = play(b, m)
      }
      assert.deepEqual(task.board, b)
    }
    for (const move of task.answers)
      assert.equal(
        grade({ task, board: task.board, remaining: 1, move }, search).result,
        'pass',
        task.title,
      )
  }
})

test('mate training handles all replies, multi-step solutions, stalemate and wrong lines', () => {
  for (const task of tactics) {
    let board = task.board
    assert.equal(solve(board, task.limit - 1), undefined, task.title)
    for (let remaining = task.limit; remaining > 0; remaining--) {
      const move = hintFor({ task, board, remaining })!
      const result = grade({ task, board, remaining, move }, search)
      assert.equal(result.result, remaining === 1 ? 'pass' : 'continue', task.title)
      if (result.reply) board = play(play(board, move), result.reply)
    }
  }
  const task = tactics[0]
  const miss = grade({ task, board: task.board, remaining: 1, move: wrong }, search)
  assert.equal(miss.result, 'miss')
  assert.deepEqual(miss.reply, { from: 4, to: 13 })
  assert.throws(() =>
    grade({ task, board: task.board, remaining: 1, move: { from: 17, to: 4 } }, search),
  )
})

test('each annotated finish matches the cited game, color, position, final five plies and checkmate', () => {
  const data = JSON.parse(readFileSync('benchmarks/phase10-fairy.json', 'utf8'))
  for (const task of matches) {
    const original = data.games[task.number - 1]
    assert.equal(original.opening, task.title)
    assert.equal(original.color, 1)
    assert.equal(original.reason, '绝杀')
    const codes = original.moves.split(' ')
    assert.deepEqual(task.line.map(iccs), codes.slice(-5))
    let b = initial,
      s = 1
    for (const [i, code] of codes.entries()) {
      if (i === codes.length - 5) assert.deepEqual(b, task.root)
      if (i === codes.length - 1) assert.deepEqual(b, task.board)
      const m = moves(b, s).find((m) => iccs(m) === code)!
      b = play(b, m)
      s = -s
    }
    assert.ok(checked(b, 1))
    assert.equal(moves(b, 1).length, 0)
    assert.equal(
      grade({ task, board: task.board, move: task.line.at(-1), remaining: 1 }, search).result,
      'pass',
    )
  }
})

test('only confirmed own moves in finished AI or room games enter automatically', () => {
  assert.ok(autoCard(game, 0, decision, 5, 1))
  assert.equal(autoCard({ ...game, result: undefined }, 0, decision, 5, 1), undefined)
  assert.equal(autoCard({ ...game, mode: 'local' }, 0, decision, 5, 1), undefined)
  assert.equal(autoCard({ ...game, mode: 'room' }, 0, decision, 5, -1), undefined)
  assert.ok(autoCard({ ...game, mode: 'room' }, 0, decision, 5, 1))
  assert.equal(cardFrom(game, 0, { ...decision, loss: null }, 5), undefined)
  assert.equal(cardFrom(game, 0, { ...decision, checkDepth: 2 }, 5), undefined)
  const j = addCard(emptyJournal(), personal)
  assert.equal(addCard(j, personal), j)
  assert.equal(dashboard(j, 7).due.length, 0)
  assert.equal(dashboard(j, 8).due[0].id, personal.id)
})

test('review grading accepts alternate wins after fresh WASM search, and defers unfinished probes', () => {
  const req = { task: personal, board: personal.board, remaining: 1 }
  assert.equal(grade({ ...req, move: wrong }, search).result, 'miss')
  assert.equal(grade({ ...req, move: hintFor(req) }, search).result, 'pass')
  const other = { from: 17, to: 15 }
  assert.ok(!decision.lines.some((l) => l.move.to === other.to))
  assert.equal(grade({ ...req, move: other }, search).result, 'pass')
  assert.equal(grade({ ...req, move: other }, () => ({ score: null, depth: 0 })).result, 'unknown')
  assert.equal(game.steps.length, 2)
})

test('black-first training compares scores from the side actually moving', () => {
  const black = create(
    { ...defaults, side: -1 },
    {
      board: base.steps[0].board
        .slice()
        .reverse()
        .map((p) => -p),
      side: -1,
    },
  )
  const move = { from: 72, to: 76 }
  const g = finish(makeMove(black, move), 1, '认输')
  const d = compareMoves(g, 0, move, search)
  const task = autoCard(g, 0, d, 0, -1)!
  assert.equal(task.side, -1)
  assert.equal(
    grade({ task, board: task.board, remaining: 1, move: { from: 72, to: 75 } }, search).result,
    'pass',
  )
})

test('same-day retries never erase help or misses, nor accelerate review intervals', () => {
  const t = lessons[0]
  let j = record(emptyJournal(), t, 'wrong', 100)
  j = record(j, t, 'hint', 100)
  j = record(j, t, 'solved', 100)
  assert.equal(j.entries.length, 1)
  assert.equal(independent(j.entries[0]), false)
  assert.equal(j.plan[t.id].due, 101)
  assert.equal(record(j, t, 'solved', 100), j)
  j = record(j, t, 'solved', 101)
  assert.equal(j.plan[t.id].due, 104)
  assert.equal(dashboard(j, 101).tests.filter(independent).length, 1)
  j = record(j, t, 'solved', 102)
  assert.equal(j.plan[t.id].due, 104)
  j = record(j, t, 'solved', 104)
  assert.equal(j.plan[t.id].due, 111)
  j = record(j, t, 'hint', 111)
  assert.equal(j.plan[t.id].due, 112)
  assert.equal(dashboard(j, 150).recent.length, 0)
})

test('daily selection is local, stable within a day, and adjusts only from earlier results', () => {
  assert.equal(today(new Date(2026, 0, 1, 0, 1)) - today(new Date(2025, 11, 31, 23, 59)), 1)
  const j = emptyJournal()
  assert.equal(dashboard(j, 100).daily.limit, 1)
  let progress = j
  for (const task of tactics.slice(0, 5)) progress = record(progress, task, 'solved', 100)
  assert.equal(dashboard(progress, 100).daily.id, dashboard(j, 100).daily.id)
  assert.equal(dashboard(progress, 101).daily.limit, 3)
  assert.equal(dashboard(progress, 101).stats[5].count, 5)
})

test('repeat reviews count once while a recurring theme across games gets priority', () => {
  const one = addCard(emptyJournal(), personal, true)
  const again = addCard(one, personal, true)
  assert.equal(again.observations.length, 1)
  const other = addCard(again, { ...personal, gameId: 'next' }, true)
  assert.equal(other.cards.length, 1)
  assert.equal(other.observations.length, 2)
  assert.deepEqual(dashboard(other, 8).recurring, ['一步取胜', 2])
  assert.equal(dashboard(other, 38).recurring, undefined)
  assert.equal(addCard(other, { ...personal, gameId: 'imported' }).observations.length, 2)
})

test('practice on collection day is not independent, removal keeps records without re-enrolling on reload', () => {
  const j = record(addCard(emptyJournal(), personal, true), personal, 'solved', personal.added)
  assert.equal(independent(j.entries[0]), false)
  const after = dropCard(j, personal.id)
  assert.equal(after.entries.length, 1)
  assert.equal(dashboard(after, personal.added + 1).due.length, 0)
  assert.equal(addCard(after, personal, true).cards.length, 0)
  assert.equal(addCard(after, personal).cards.length, 1)
})
