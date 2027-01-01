// Independent TypeScript oracle for the Rust evaluation, NNUE and DTM probes.
// node tools/eval9.ts | cargo run --quiet --manifest-path rust/Cargo.toml --example eval9
import { readFileSync } from 'node:fs'
import {
  compileEvaluation,
  compileNetwork,
  evaluate,
  phase5Weights,
  initial,
  play,
  iccs,
  formatFen,
  probeEndgame,
} from '../engine/index.ts'
import { line } from './positions.ts'
import type { Archive } from './selfplay.ts'

const network = compileNetwork(JSON.parse(readFileSync('engine/phase8.json', 'utf8')))
const neural = compileEvaluation(phase5Weights, network)
const deep = compileEvaluation(
  phase5Weights,
  compileNetwork(JSON.parse(readFileSync('engine/phase10.json', 'utf8'))),
)
const games = [7, 10].flatMap(
  (phase) =>
    (JSON.parse(readFileSync('benchmarks/phase' + phase + '-games.json', 'utf8')) as Archive).games,
)
const cases: string[] = []
let plies = 0,
  captures = 0
for (const { prefix, trace } of games) {
  const { history } = line([...prefix, ...trace.map(([move]) => move)].join(' '))
  let b = initial,
    side = 1
  const tokens = ['game']
  for (const m of history) {
    if (b[m.to]) captures++
    b = play(b, m)
    side = -side
    tokens.push(
      iccs(m),
      String(evaluate(b, side)),
      String(evaluate(b, side, true, neural)),
      String(evaluate(b, side, true, deep)),
    )
    plies++
  }
  cases.push(tokens.join(' '))
}

// Both colors of the attacking piece, both turns, all palace placements.
// Exclude squares under a general. Include unsupported and illegal positions
// when checking the distinction between a draw and an unavailable result.
let endings = 0,
  hits = 0
const board = Array<number>(90).fill(0)
function check() {
  for (const side of [1, -1]) {
    const hit = probeEndgame(board, side)
    const score = hit
      ? hit.plies === null
        ? 0
        : (100000 - hit.plies) * (hit.outcome === 'win' ? 1 : -1)
      : '-'
    cases.push(formatFen(board, side) + ' ' + score)
    endings++
    if (hit) hits++
  }
}
const palace = [3, 4, 5, 12, 13, 14, 21, 22, 23]
for (const black of palace)
  for (const i of palace) {
    const red = 89 - i
    board[black] = -1
    board[red] = 1
    check()
    for (const piece of [4, -4, 5, -5, 6, -6, 7, -7]) {
      for (let j = 0; j < 90; j++) {
        if (board[j]) continue
        board[j] = piece
        check()
        board[j] = 0
      }
    }
    board[black] = board[red] = 0
  }
const summary = { games: games.length, plies, captures, undos: plies, endings, hits }
cases.push('done ' + cases.length + ' ' + JSON.stringify(summary))
console.log(cases.join('\n'))
