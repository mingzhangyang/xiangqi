import { analyze, iccs, initial, notation, parseFen } from './index.ts'

const [depth = '4', fen] = process.argv.slice(2)
const { board, side } = fen ? parseFen(fen) : { board: initial, side: 1 }
const result = analyze(board, side, { depth: Number(depth) })
const move = result.move
console.log(
  JSON.stringify(
    {
      ...result,
      bestmove: move ? iccs(move) : null,
      notation: move ? notation(board, move) : null,
    },
    null,
    2,
  ),
)
