// Play the current engine against a trusted checkout exposing the search() API.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { search, initial, iccs, type Move } from '../engine/index.ts'
import { create, defaults, makeMove, turn } from '../src/game.ts'
import { openings, matchOpenings, validationOpenings } from './positions.ts'
import { pairedScore } from './pairs.ts'

const [reference, time = '60', limit = '240', suite = 'classic', jobs = '1'] = process.argv.slice(2)
const book =
  suite === 'validation' ? validationOpenings : suite === 'extended' ? matchOpenings : openings
const workers = Number(jobs)
const timeMs = Number(time),
  maxPlies = Number(limit)
if (
  !reference ||
  !['classic', 'extended', 'validation'].includes(suite) ||
  workers > book.length ||
  ![timeMs, maxPlies, workers].every((n) => Number.isSafeInteger(n) && n > 0)
)
  throw new Error(
    'Usage: node tools/arena.ts <reference-module> [ms-per-move] [max-plies-after-opening] [classic|extended|validation] [workers]',
  )
const totals = { win: 0, draw: 0, loss: 0, unfinished: 0 }
type GameRecord = ReturnType<typeof playGame>

function playGame(baseline: typeof search, opening: (typeof openings)[number], color: number) {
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

// Both colors for each opening stay on the same worker, alternating which
// engine plays Red first. Sorting by opening index keeps the report stable.
async function playPairs(worker: number) {
  const baseline: typeof search = (await import(pathToFileURL(resolve(reference)).href)).search
  if (typeof baseline !== 'function') throw new Error('Reference must export search()')
  for (const engine of [search, baseline]) engine(initial.slice(), 1, 2, [], timeMs)
  const games: GameRecord[] = []
  for (let i = worker; i < book.length; i += workers) {
    for (const color of i % 2 ? [-1, 1] : [1, -1]) {
      const game = playGame(baseline, book[i], color)
      games.push(game)
      console.error(game.opening, color, game.result, game.reason)
    }
  }
  return games
}

function startWorker(index: number) {
  return new Promise<GameRecord[]>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: index,
      argv: process.argv.slice(2),
    })
    let records: GameRecord[] | undefined
    worker.on('message', (games) => {
      records = games
    })
    worker.on('error', reject)
    worker.on('exit', (code) => {
      if (code === 0 && records) resolve(records)
      else reject(new Error('Missing games from worker ' + index))
    })
  })
}

if (!isMainThread) {
  parentPort!.postMessage(await playPairs(workerData))
} else {
  const games =
    workers === 1
      ? await playPairs(0)
      : (await Promise.all(Array.from({ length: workers }, (_, i) => startWorker(i)))).flat()
  const order = new Map(book.map(({ name }, i) => [name, i]))
  games.sort((a, b) => order.get(a.opening)! - order.get(b.opening)!)
  for (const g of games) totals[g.result]++
  const completed = totals.win + totals.loss + totals.draw
  const scoreRate = completed ? (totals.win + totals.draw / 2) / completed : null
  console.log(
    JSON.stringify(
      {
        node: process.version,
        reference,
        timeMs,
        maxPlies,
        suite,
        workers,
        totals,
        scoreRate,
        paired: pairedScore(games),
        games,
      },
      null,
      2,
    ),
  )
}
