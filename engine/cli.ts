import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  analyze,
  compileEvaluation,
  compileNetwork,
  explainEvaluation,
  iccs,
  initial,
  notation,
  parseFen,
  phase5Weights,
  probeEndgame,
} from './index.ts'

export function analyzeArgs(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { nnue: { type: 'boolean' }, network: { type: 'string' } },
  })
  if (positionals.length > 2 || (values.nnue && values.network !== undefined))
    throw new Error('Usage: node engine/cli.ts [depth] [fen] [--nnue | --network file.json]')
  const [depth = '4', fen] = positionals
  const model = values.nnue ? new URL('./phase8.json', import.meta.url) : values.network
  const evaluator =
    model === undefined
      ? undefined
      : compileEvaluation(phase5Weights, compileNetwork(JSON.parse(readFileSync(model, 'utf8'))))
  const { board, side } = fen ? parseFen(fen) : { board: initial, side: 1 }
  const result = analyze(board, side, { depth: Number(depth), evaluator })
  const move = result.move
  return {
    ...result,
    nnue: !!evaluator?.network,
    endgame: probeEndgame(board, side),
    staticEvaluation: explainEvaluation(board, side, evaluator),
    bestmove: move ? iccs(move) : null,
    notation: move ? notation(board, move) : null,
  }
}

if (import.meta.main) console.log(JSON.stringify(analyzeArgs(process.argv.slice(2)), null, 2))
