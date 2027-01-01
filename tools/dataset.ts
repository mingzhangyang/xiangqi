import { isDeepStrictEqual } from 'node:util'
import { compileEvaluation, compileNetwork, formatFen, iccs, moves } from '../engine/index.ts'
import { turn } from '../src/game.ts'
import { matchOpenings } from './positions.ts'
import { config10, source10 } from './selfplay10.ts'
import { key } from './model.ts'
import {
  apply,
  customEngine,
  deepEngine,
  engine,
  neuralEngine,
  prefix,
  schema,
  selfplay,
  validate,
  type Archive,
} from './selfplay.ts'

export const splits = ['train', 'validation', 'test'] as const
export type Split = (typeof splits)[number]
export type Sample = {
  split: Split
  gameId: number
  ply: number
  fen: string
  side: number
  move: string
  score: number
  depth: number
  nodes: number
  wdl: number
}

// Partition by book entry, never by individual rows or colors. Each group
// of six contains four training, one validation and one test opening.
export function group(gameIndex: number): Split {
  const n = (gameIndex % matchOpenings.length) % 6
  return n === 5 ? 'test' : n === 4 ? 'validation' : 'train'
}

export function dataset(data: Archive, replaySearch = false) {
  validate(data.config)
  const native = data.engine === source10
  const modelEngine = data.network?.schema === 'yijing-nnue-v2' ? deepEngine : neuralEngine
  if (native && replaySearch) throw new Error('Reproduce native search with tools/selfplay10.ts')
  if (
    data.schema !== schema ||
    (native
      ? data.network || data.weights || !isDeepStrictEqual(data.config, config10)
      : data.engine !== (data.network ? modelEngine : data.weights ? customEngine : engine)) ||
    (data.network && !data.weights) ||
    data.games.length !== data.config.rounds * matchOpenings.length
  )
    throw new Error('Incorrect archive header or length')
  const network = data.network ? compileNetwork(data.network) : undefined
  const evaluator = data.weights ? compileEvaluation(data.weights, network) : undefined
  const seen = new Set<string>()
  const rows: Record<Split, Sample[]> = { train: [], validation: [], test: [] }
  const stats = {
    red: 0,
    black: 0,
    draw: 0,
    unfinished: 0,
    decisions: 0,
    unlabeled: 0,
    incompleteDepth: 0,
    duplicates: 0,
  }
  // Earlier splits own transpositions. No held-out label can affect training.
  for (const split of splits) {
    for (const [i, game] of data.games.entries()) {
      if (group(i) !== split) continue
      const setup = prefix(data.config, i)
      if (game.opening !== setup.opening || !isDeepStrictEqual(game.prefix, setup.prefix))
        throw new Error('Wrong opening or seed in game ' + (i + 1))
      let g = setup.g
      if (!Array.isArray(game.trace) || game.trace.length > data.config.limit)
        throw new Error('Invalid trace')
      for (const step of game.trace) {
        const [move, score, depth, nodes] = step
        if (
          step.length !== 4 ||
          typeof move !== 'string' ||
          !Number.isSafeInteger(depth) ||
          depth < 0 ||
          depth > data.config.depth ||
          !Number.isSafeInteger(nodes) ||
          nodes < 1 ||
          nodes > data.config.nodes ||
          (depth === 0
            ? score !== null
            : score === null || !Number.isSafeInteger(score) || Math.abs(score) > 100100)
        )
          throw new Error('Invalid search record')
        const board = g.steps.at(-1)!.board,
          side = turn(g),
          ply = g.steps.length - 1
        const m = moves(board, side).find((a) => iccs(a) === move)
        if (!m) throw new Error('Illegal move in game ' + (i + 1))
        g = apply(g, m)
        stats.decisions++
        if (game.winner === null) {
          stats.unlabeled++
          continue
        }
        if (score === null) {
          stats.incompleteDepth++
          continue
        }
        const identity = key(board, side)
        if (seen.has(identity)) {
          stats.duplicates++
          continue
        }
        seen.add(identity)
        rows[split].push({
          split,
          gameId: i + 1,
          ply,
          fen: formatFen(board, side),
          side,
          move,
          score,
          depth,
          nodes,
          wdl: game.winner * side || 0,
        })
      }
      if (
        (g.result?.winner ?? null) !== game.winner ||
        (g.result?.reason ?? 'limit') !== game.reason ||
        (!g.result && game.trace.length !== data.config.limit)
      )
        throw new Error('Outcome mismatch in game ' + (i + 1))
      stats[
        game.winner === null
          ? 'unfinished'
          : game.winner === 1
            ? 'red'
            : game.winner === -1
              ? 'black'
              : 'draw'
      ]++
      if (replaySearch && !isDeepStrictEqual(game, selfplay(data.config, i, evaluator)))
        throw new Error('Search mismatch in game ' + (i + 1))
    }
  }
  return { stats, rows }
}
