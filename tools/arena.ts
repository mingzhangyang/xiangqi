// Play the current engine against a trusted checkout exposing the search() API.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { search, initial, iccs, type Move } from '../engine/index.ts'
import { create, defaults, makeMove, turn } from '../src/game.ts'
import { openings } from './positions.ts'

const [reference, time = '60', limit = '240'] = process.argv.slice(2)
const timeMs = Number(time),
  maxPlies = Number(limit)
if (!reference || ![timeMs, maxPlies].every((n) => Number.isSafeInteger(n) && n > 0))
  throw new Error(
    'Usage: node tools/arena.ts <reference-module> [ms-per-move] [max-plies-after-opening]',
  )
const baseline: typeof search = (await import(pathToFileURL(resolve(reference)).href)).search
if (typeof baseline !== 'function') throw new Error('Reference must export search()')

function playGame(opening: (typeof openings)[number], color: number) {
  let game = create({ ...defaults, mode: 'local', minutes: 0 })
  function apply(m: Move | undefined) {
    if (!m) throw new Error('Missing move in ' + opening.name)
    const next = makeMove(game, m)
    if (next === game) throw new Error('Illegal move in ' + opening.name + ': ' + JSON.stringify(m))
    game = next
  }
  for (const m of opening.history) apply(m)
  const elapsed = [0, 0],
    counts = [0, 0]
  for (let ply = 0; ply < maxPlies && !game.result; ply++) {
    const side = turn(game)
    const player = side === color ? 0 : 1
    const engine = player === 0 ? search : baseline
    const board = game.steps.at(-1)!.board.slice()
    const previous = game.steps.slice(-11, -1).map((step) => step.board.join())
    const start = performance.now()
    const move = engine(board, side, 2, previous, timeMs)
    elapsed[player] += performance.now() - start
    counts[player]++
    apply(move)
  }
  const result: keyof typeof totals = !game.result
    ? 'unfinished'
    : !game.result.winner
      ? 'draw'
      : game.result.winner === color
        ? 'win'
        : 'loss'
  return {
    opening: opening.name,
    color,
    result,
    reason: game.result?.reason ?? '达到测试步数上限',
    candidateMs: elapsed[0],
    referenceMs: elapsed[1],
    candidateMoves: counts[0],
    referenceMoves: counts[1],
    moves: game.steps
      .slice(1)
      .map((step) => iccs(step.move!))
      .join(' '),
  }
}

for (const engine of [search, baseline]) engine(initial.slice(), 1, 2, [], timeMs)
const totals = { win: 0, draw: 0, loss: 0, unfinished: 0 }
const games = []
for (const [i, opening] of openings.entries()) {
  for (const color of i % 2 ? [-1, 1] : [1, -1]) {
    const game = playGame(opening, color)
    totals[game.result]++
    games.push(game)
    console.error(opening.name, color, game.result, game.reason)
  }
}
const completed = totals.win + totals.loss + totals.draw
const scoreRate = completed ? (totals.win + totals.draw / 2) / completed : null
console.log(
  JSON.stringify(
    { node: process.version, reference, timeMs, maxPlies, totals, scoreRate, games },
    null,
    2,
  ),
)
