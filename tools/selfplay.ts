// Deterministic Yijing self-play. No wall-clock budgets or external engine.
import {
  analyze,
  iccs,
  moves,
  play,
  type Move,
  type Evaluator,
  type Weights,
  type NetworkSpec,
  type DeepNetworkSpec,
} from '../engine/index.ts'
import { create, defaults, makeMove, turn, type Game } from '../src/game.ts'
import { matchOpenings } from './positions.ts'
import { readProfile } from './profile.ts'

export type Config = { seed: number; rounds: number; depth: number; nodes: number; limit: number }
export const defaultsForTraining: Config = { seed: 1701, rounds: 4, depth: 3, nodes: 4000, limit: 360 }
export const schema = 'yijing-selfplay-v1'
export const engine = 'Yijing phase 6 / phase5Weights'
export const neuralEngine = 'Yijing phase 8 / NNUE'
export const deepEngine = 'Yijing phase 10 / deep NNUE'
export const customEngine = 'Yijing phase 6 / custom'
export type Trace = [move: string, score: number | null, depth: number, nodes: number]
export type RecordGame = {
  opening: string
  prefix: string[]
  trace: Trace[]
  winner: number | null
  reason: string
}
export type Archive = {
  schema: string
  engine: string
  weights?: Weights
  network?: NetworkSpec | DeepNetworkSpec
  config: Config
  games: RecordGame[]
}

export function validate(c: Config) {
  for (const k of ['seed', 'rounds', 'depth', 'nodes', 'limit'] as const) {
    const value = c[k]
    if (
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > { seed: 2147483646, rounds: 10000, depth: 64, nodes: 100000000, limit: 2000 }[k]
    )
      throw new RangeError('Invalid self-play ' + k)
  }
}

export function apply(g: Game, m: Move) {
  const next = makeMove(g, m, 0)
  if (g === next) throw new Error('Illegal move or game over: ' + iccs(m))
  return next
}

export const start = () => create({ ...defaults, mode: 'local', minutes: 0 })
// The four exploration plies are setup moves. Never use them as policy labels.
export function prefix(config: Pick<Config, 'seed'>, index: number, book = matchOpenings) {
  const opening = book[index % book.length]
  let g = start()
  for (const m of opening.history) g = apply(g, m)
  let state = (config.seed + 104729 * index) % 2147483647 || 1
  for (let n = 0; n < 4; n++) {
    const board = g.steps.at(-1)!.board,
      side = turn(g)
    const options: { m: Move; score: number }[] = []
    for (const m of moves(board, side)) {
      const reply = analyze(play(board, m), -side, { depth: 1, maxNodes: 800, tableSize: 256 })
      if (reply.move && reply.score !== null) options.push({ m, score: -reply.score })
    }
    if (!options.length) throw new Error('Opening has no scored continuations')
    options.sort((a, b) => b.score - a.score)
    const pool = options.slice(0, 6).filter((o) => o.score >= options[0].score - 45)
    state = (state * 48271) % 2147483647
    g = apply(g, pool[Math.floor((state / 2147483647) * pool.length)].m)
  }
  return { opening: opening.name, g, prefix: g.steps.slice(1).map((s) => iccs(s.move!)) }
}

export function selfplay(config: Config, index: number, evaluator?: Evaluator): RecordGame {
  validate(config)
  const setup = prefix(config, index)
  let g = setup.g
  const trace: Trace[] = []
  while (!g.result && trace.length < config.limit) {
    const previous = g.steps.slice(-11, -1).map((s) => s.board.join())
    const a = analyze(g.steps.at(-1)!.board, turn(g), {
      depth: config.depth,
      maxNodes: config.nodes,
      previous,
      tableSize: 4096,
      evaluator,
    })
    if (!a.move) throw new Error('Missing engine move')
    trace.push([iccs(a.move), a.score, a.depth, a.nodes])
    g = apply(g, a.move)
  }
  return {
    opening: setup.opening,
    prefix: setup.prefix,
    trace,
    winner: g.result?.winner ?? null,
    reason: g.result?.reason ?? 'limit',
  }
}

export function generateArchive(args: string[], onGame?: (n: number, g: RecordGame) => void): Archive {
  const config = { ...defaultsForTraining }
  const keys = Object.keys(config) as (keyof Config)[]
  if (args.length > keys.length + 1)
    throw new Error(
      'Usage: node tools/selfplay.ts [seed] [rounds] [depth] [nodes] [limit] [profile.json]',
    )
  const { evaluator, network } = readProfile(args[keys.length])
  args.slice(0, keys.length).forEach((s, i) => (config[keys[i]] = Number(s)))
  validate(config)
  const games: RecordGame[] = []
  for (let i = 0; i < matchOpenings.length * config.rounds; i++) {
    const g = selfplay(config, i, evaluator)
    games.push(g)
    onGame?.(i + 1, g)
  }
  return {
    schema,
    engine:
      network?.schema === 'yijing-nnue-v2'
        ? deepEngine
        : network
          ? neuralEngine
          : evaluator
            ? customEngine
            : engine,
    network,
    weights: evaluator?.weights,
    config,
    games,
  }
}

if (import.meta.main) {
  const archive = generateArchive(process.argv.slice(2), (n, g) =>
    console.error(n, g.opening, g.trace.length, g.winner, g.reason),
  )
  console.log(JSON.stringify(archive))
}
