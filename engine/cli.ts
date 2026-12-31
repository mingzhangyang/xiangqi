import { analyze, explainEvaluation, iccs, initial, notation, parseFen, probeEndgame } from './index.ts'

const [depth = '4', fen] = process.argv.slice(2)
const { board, side } = fen ? parseFen(fen) : { board: initial, side: 1 }
const result = analyze(board, side, { depth: Number(depth) })
const move = result.move
console.log(
  JSON.stringify(
    {
      ...result,
      endgame: probeEndgame(board, side),
      staticEvaluation: explainEvaluation(board, side),
      bestmove: move ? iccs(move) : null,
      notation: move ? notation(board, move) : null,
    },
    null,
    2,
  ),
)
