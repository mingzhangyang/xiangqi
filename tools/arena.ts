import { createHash } from 'node:crypto'
import { continuations } from './continuations10.ts'
import { readFileSync } from 'node:fs'
import { loadEngine } from '../src/wasm.ts'
import { readProfile } from './profile.ts'
// Compare with a trusted local search() module or a UCI Xiangqi executable.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { search, initial, iccs, type Move } from '../engine/index.ts'
import { create, defaults, makeMove, turn } from '../src/game.ts'
import { openings, matchOpenings, validationOpenings } from './positions.ts'
import { UciOpponent } from './uci.ts'
import { pairedScore } from './pairs.ts'

const [reference, time = '60', limit = '240', suite = 'classic', jobs = '1', weightsFile] =
  process.argv.slice(2)
const { evaluator, candidateNetwork } = readProfile(weightsFile)
// Optional native candidate. Keep the historical TS-only CLI unchanged.
const native = process.env.YIJING_NATIVE
const web = process.env.YIJING_WASM
if ((native && web) || ((native || web) && weightsFile))
  throw new Error('Select one Rust backend with the compiled default evaluator')
const external = reference?.startsWith('uci:')
const wasmReference = reference?.startsWith('wasm:')
const profile = process.env.YIJING_EVAL
const opponentProfile = process.env.YIJING_REFERENCE_EVAL
if ((profile !== undefined && !native) || (opponentProfile !== undefined && !external))
  throw new Error('Eval options require a native UCI player')
const book =
  suite === 'continuations'
    ? continuations()
    : suite === 'validation'
      ? validationOpenings
      : suite === 'extended'
        ? matchOpenings
        : openings
const workers = Number(jobs)
const timeMs = Number(time),
  maxPlies = Number(limit)
if (
  !reference ||
  reference === 'uci:' ||
  !['classic', 'extended', 'validation', 'continuations'].includes(suite) ||
  workers > book.length ||
  ![timeMs, maxPlies, workers].every((n) => Number.isSafeInteger(n) && n > 0)
)
  throw new Error(
    'Usage: node tools/arena.ts <reference-module|uci:executable|wasm:binary> [ms-per-move] [max-plies-after-opening] [classic|extended|validation|continuations] [workers] [candidate-profile.json]',
  )
const totals = { win: 0, draw: 0, loss: 0, unfinished: 0 }
type GameRecord = Awaited<ReturnType<typeof playGame>>

async function playGame(
  candidate: typeof search | UciOpponent,
  baseline: typeof search | UciOpponent,
  opening: (typeof openings)[number],
  color: number,
) {
  let game = create({ ...defaults, mode: 'local', minutes: 0 })
  function apply(m: Move | undefined) {
    if (!m) throw new Error('Missing move in ' + opening.name)
    const next = makeMove(game, m)
    if (next === game) throw new Error('Illegal move in ' + opening.name + ': ' + JSON.stringify(m))
    game = next
  }
  if (candidate instanceof UciOpponent) await candidate.newGame()
  if (baseline instanceof UciOpponent) await baseline.newGame()
  for (const m of opening.history) apply(m)
  const elapsed = [0, 0],
    counts = [0, 0]
  for (let ply = 0; ply < maxPlies && !game.result; ply++) {
    const side = turn(game)
    const player = side === color ? 0 : 1
    const engine = player === 0 ? candidate : baseline
    const board = game.steps.at(-1)!.board.slice()
    const previous = game.steps.slice(-11, -1).map((step) => step.board.join())
    const start = performance.now()
    const move =
      engine instanceof UciOpponent
        ? await engine.choose(
            game.steps.slice(1).map((step) => step.move!),
            timeMs,
          )
        : engine(board, side, 2, previous, timeMs, player === 0 ? evaluator : undefined)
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
  const bytes = wasmReference ? readFileSync(reference.slice(5)) : undefined
  const oldWasm = bytes ? loadEngine(new Uint8Array(bytes)) : undefined
  const baseline: typeof search | UciOpponent = external
    ? new UciOpponent(resolve(reference.slice(4)))
    : oldWasm
      ? (board, side, _level, previous, budget) => oldWasm(board, side, 7, budget, false, previous).move
      : (await import(pathToFileURL(resolve(reference)).href)).search
  const wasm = web ? loadEngine(new Uint8Array(readFileSync(web))) : undefined
  const candidate: typeof search | UciOpponent = native
    ? new UciOpponent(resolve(native))
    : wasm
      ? (board, side, _level, previous, budget) => wasm(board, side, 7, budget, false, previous).move
      : search
  try {
    const name =
      candidate instanceof UciOpponent
        ? await candidate.initialize(profile)
        : wasm
          ? 'Yijing 1.0 WASM'
          : undefined
    let id = bytes ? 'wasm:sha256:' + createHash('sha256').update(bytes).digest('hex') : reference
    if (baseline instanceof UciOpponent) id = 'uci:' + (await baseline.initialize(opponentProfile))
    else {
      if (typeof baseline !== 'function') throw new Error('Reference must export search()')
      baseline(initial.slice(), 1, 2, [], timeMs)
    }
    if (!(candidate instanceof UciOpponent)) candidate(initial.slice(), 1, 2, [], timeMs, evaluator)
    const games: GameRecord[] = []
    for (let i = worker; i < book.length; i += workers) {
      for (const color of i % 2 ? [-1, 1] : [1, -1]) {
        const game = await playGame(candidate, baseline, book[i], color)
        games.push(game)
        console.error(game.opening, color, game.result, game.reason)
      }
    }
    return { games, id, name, model: candidateNetwork?.sha256 }
  } finally {
    if (candidate instanceof UciOpponent) candidate.close()
    if (baseline instanceof UciOpponent) baseline.close()
  }
}

function startWorker(index: number) {
  type PairResult = Awaited<ReturnType<typeof playPairs>>
  return new Promise<PairResult>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: index,
      argv: process.argv.slice(2),
    })
    let records: PairResult | undefined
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
  const groups =
    workers === 1
      ? [await playPairs(0)]
      : await Promise.all(Array.from({ length: workers }, (_, i) => startWorker(i)))
  if (groups.some((g) => g.model !== candidateNetwork?.sha256))
    throw new Error('Inconsistent candidate models')
  if (groups.some((g) => g.id !== groups[0].id)) throw new Error('Inconsistent reference engines')
  const games = groups.flatMap((g) => g.games)
  const order = new Map(book.map(({ name }, i) => [name, i]))
  games.sort((a, b) => order.get(a.opening)! - order.get(b.opening)!)
  for (const g of games) totals[g.result]++
  const completed = totals.win + totals.loss + totals.draw
  const scoreRate = completed ? (totals.win + totals.draw / 2) / completed : null
  console.log(
    JSON.stringify(
      {
        node: process.version,
        candidate: groups[0].name,
        reference: groups[0].id,
        profile,
        opponentProfile,
        candidateWeights: evaluator?.weights,
        candidateNetwork,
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
