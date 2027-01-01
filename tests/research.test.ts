import test from 'node:test'
import assert from 'node:assert/strict'
import { create, defaults, turn, sideAt, makeMove, clock } from '../src/game.ts'
import { initial, moves, play, parseFen, formatFen } from '../engine/index.ts'
import { validatePosition } from '../src/position.ts'
import { compareMoves, type Search } from '../src/review.ts'
import { loadEngine } from '../src/wasm.ts'
import { readFileSync } from 'node:fs'
import { extend, openTree, rewind } from '../src/study.ts'

const wasm = loadEngine(readFileSync('src/yijing.wasm'))
const search: Search = (b, s, d, ms, previous) => wasm(b, s, d, ms, false, previous)
const shot = { from: 70, to: 7 }
const center = { from: 70, to: 67 }
test('custom black-first games have no synthetic ply and track the right clock', () => {
  const g = create({ ...defaults, mode: 'local' }, { board: initial, side: -1 })
  assert.equal(turn(g), -1)
  assert.equal(sideAt(g, 1), 1)
  const next = makeMove(g, { from: 1, to: 20 }, 1000)
  assert.equal(next.steps[1].label, '马2进3')
  assert.deepEqual(clock(next, 2000), [899000, 900000])
  assert.equal(turn(extend(openTree(g, 0), { from: 1, to: 20 }).game), 1)
})
test('setup checks both generals, piece paths, illegal checks and pawn files', () => {
  assert.equal(validatePosition(initial, 1), '')
  const invalid = [
    '4k4/9/9/9/9/9/9/9/9/4K4 w',
    '4k4/9/9/9/9/9/9/9/9/2K6 w',
    '4k4/9/9/9/9/9/9/9/9/B2K5 w',
    '4k4/9/9/9/9/P8/P8/9/9/3K5 w',
    '4k4/9/9/4R4/9/9/9/9/9/3K5 w',
  ]
  for (const fen of invalid) assert.ok(validatePosition(parseFen(fen).board, 1), fen)
  assert.equal(validatePosition(parseFen(invalid.at(-1)!).board, -1), '')
})
test('analysis uses equal budgets, reverse-checks both colors and skips partial scores', () => {
  const g = create()
  const fake: Search = (b, s, d) => ({ score: b[7] === 6 ? 500 : 0, depth: d, move: moves(b, s)[0] })
  const result = compareMoves(g, 0, shot, fake)
  assert.equal(result.loss, 500)
  assert.equal(result.lines[0].red, -500)
  assert.equal(result.lines.length, 3)
  assert.equal(
    compareMoves(g, 0, shot, (b, s, d) => ({ ...fake(b, s, d, 250, []), depth: d === 4 ? 3 : d })).loss,
    null,
  )
  const black = create(defaults, { board: initial, side: -1 })
  const reversed = compareMoves(black, 0, { from: 19, to: 82 }, (b, s, d) => ({
    score: b[82] === -6 ? 500 : 0,
    depth: d,
    move: moves(b, s)[0],
  }))
  assert.equal(reversed.loss, 500)
  assert.equal(reversed.lines[0].red, 500)
})
test('WASM review finds a missed immediate win and supplies only legal continuations', () => {
  const pos = parseFen('4k4/8R/9/9/9/9/9/9/9/3K5 w')
  const g = create(defaults, pos)
  const snapshot = structuredClone(g)
  const result = compareMoves(g, 0, { from: 17, to: 13 }, search)
  assert.ok(result.loss)
  assert.equal(result.lines[0].red, 0)
  assert.equal(result.lines[0].solved, true)
  assert.equal(result.lines[1].end, '困毙')
  const slowerWin = compareMoves(g, 0, { from: 17, to: 16 }, search)
  assert.equal(slowerWin.loss, null)
  assert.equal(slowerWin.lines[0].red, 99998)
  assert.ok(result.lines.some((line) => line.red! > 99000))
  for (const line of result.lines) {
    if (line.reply)
      assert.ok(
        moves(play(pos.board, line.move), -1).some(
          (m) => m.from === line.reply!.from && m.to === line.reply!.to,
        ),
      )
  }
  assert.deepEqual(snapshot, g)
})

import { encodeBook, decodeBook, snapshot, restore, collectGames } from '../src/books.ts'
import { choices } from '../src/study.ts'
test('portable game format validates the moves, preserves starting side, clocks and separates imports', () => {
  const game = makeMove(create(defaults, { board: initial, side: -1 }), { from: 1, to: 20 })
  const imported = decodeBook(encodeBook(game))
  assert.notEqual(imported.id, game.id)
  assert.equal(turn(imported), 1)
  assert.deepEqual(imported.steps, game.steps)
  assert.throws(() => decodeBook(encodeBook(game).replace('b9c7', 'a0e5')))
  assert.throws(() => decodeBook('{"version":99}'))
})
test('serialized research tree keeps shared prefixes, alternatives and the active path', () => {
  const a = extend(openTree(create(), 0), shot)
  const b = extend(a, { from: 8, to: 7 })
  const c = extend(rewind(b, 0), center)
  const book = snapshot(c, '中炮研究')
  const saved = decodeBook(encodeBook(book))
  const tree = restore(saved)
  assert.equal(saved.name, '中炮研究')
  assert.equal(tree.game.steps.at(-1)?.label, '炮二平五')
  const root = rewind(tree, 0)
  assert.equal(choices(root).length, 2)
  assert.equal(choices(extend(root, shot))[0].steps.at(-1)?.label, '车9平8')
  assert.throws(() => decodeBook(encodeBook(book).replace('h2h9', 'a0a9')))
})
test('favorites survive rolling retention and new moves', () => {
  const game = { ...create(), star: true }
  let list = [game] as import('../src/books.ts').Book[]
  for (let i = 0; i < 30; i++) list = collectGames(list, create())
  assert.equal(list.length, 26)
  assert.equal(collectGames(list, { ...game, star: undefined })[0].star, true)
})

test('a different best choice at each depth does not confirm a mistake', () => {
  const g = create()
  const others = moves(initial, 1).filter((m) => m.from !== shot.from)
  const match = (b: number[], i: number) => b.join() === play(initial, others[i]).join()
  const unstable: Search = (b, s, d) => ({
    score: match(b, d === 2 ? 0 : 1) ? -120 : match(b, d === 2 ? 1 : 0) ? -45 : 0,
    depth: d,
    move: moves(b, s)[0],
  })
  const result = compareMoves(g, 0, shot, unstable)
  assert.equal(result.loss, null)
  assert.equal(result.firstGap, 45)
  assert.deepEqual(result.lines[1].move, others[1])
})

test('import refuses broken study links, duplicate branches and malformed game results', () => {
  const valid = JSON.parse(encodeBook(snapshot(extend(openTree(create(), 0), shot), '研究')))
  for (const invalid of [
    { tree: { nodes: [[1, 'h2h9']], cursor: 0 } },
    {
      tree: {
        nodes: [
          [0, 'h2h9'],
          [0, 'h2h9'],
        ],
        cursor: 1,
      },
    },
    { tree: { nodes: [], cursor: 1 } },
    { clocks: [[0, -1]] },
    { result: { reason: '未能在限定步数内取胜', winner: -1 } },
  ])
    assert.throws(() => decodeBook(JSON.stringify({ ...valid, ...invalid })))
})

test('legacy composed puzzles remain portable even when setup would reject a pawn', () => {
  for (let puzzle = 0; puzzle < 6; puzzle++) {
    const g = create({ ...defaults, mode: 'puzzle', puzzle, minutes: 0 })
    assert.equal(decodeBook(encodeBook(g)).puzzle, puzzle)
    assert.deepEqual(
      restore(decodeBook(encodeBook(snapshot(openTree(g, 0), '历史题目')))).game.steps,
      g.steps,
    )
  }
})

test('the bundled example replays to a draw and its first alternative wins by stalemate', () => {
  const book = decodeBook(readFileSync('examples/one-rook.json', 'utf8'))
  assert.equal(book.result?.winner, 0)
  const decision = compareMoves(book, 0, book.steps[1].move!, search)
  assert.equal(decision.lines[1].end, '困毙')
  assert.deepEqual(decision.lines[1].move, { from: 17, to: 14 })
  assert.deepEqual(decision.lines[0].reply, book.steps[2].move)
  assert.ok(decision.loss)
})
