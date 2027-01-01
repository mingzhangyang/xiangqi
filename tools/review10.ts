// Find the first substantial alternative in each external loss. Restrict
// both moves independently for verification, so neither gets a scout window.
import { readFileSync } from 'node:fs'
import { formatFen, iccs, type Move } from '../engine/index.ts'
import { validationOpenings, line } from './positions.ts'
import { parseUciMove, UciOpponent } from './uci.ts'

const config = { depth: 5, verify: 6, threshold: 150, maxDecisions: 24 }
type Game = { opening: string; color: number; result: string; moves: string }
const engine = new UciOpponent('rust/target/release/yijing')

async function review(g: Game) {
  const tokens = g.moves.split(' ')
  const { history } = line(g.moves)
  const prefix = validationOpenings.find((o) => o.name === g.opening)!.history.length
  let inspected = 0
  for (let i = prefix; i < history.length && inspected < config.maxDecisions; i++) {
    if ((i % 2 ? -1 : 1) !== g.color) continue
    inspected++
    const past = history.slice(0, i)
    const actual = history[i]
    const best = await engine.review(past, config.depth)
    const candidate = parseUciMove(best.pv.split(' ')[0], false)
    if (iccs(candidate) === tokens[i]) continue
    const played = await engine.review(past, config.depth, actual)
    if (best.score - played.score < config.threshold) continue
    const check = async (move: Move) => {
      const result = await engine.review(past, config.verify, move)
      line([...tokens.slice(0, i), result.pv].join(' '))
      return result
    }
    const alternative = await check(candidate)
    const original = await check(actual)
    if (alternative.score - original.score < config.threshold) continue
    const { board, side } = line(tokens.slice(0, i).join(' '))
    return { inspected, ply: i + 1, fen: formatFen(board, side), original, alternative }
  }
  return { inspected }
}
try {
  const name = await engine.initialize('classic')
  const archives = []
  for (const file of process.argv.slice(2)) {
    const record = JSON.parse(readFileSync(file, 'utf8'))
    const losses = []
    for (const [index, g] of (record.games as Game[]).entries()) {
      if (g.result !== 'loss') continue
      const row = await review(g)
      losses.push({ game: index + 1, opening: g.opening, color: g.color, ...row })
      console.error(file, index + 1, row.inspected, row.ply ?? '-')
    }
    archives.push({ file, found: losses.filter((r) => r.ply).length, losses })
  }
  console.log(JSON.stringify({ name, config, archives }, null, 2))
} finally {
  engine.close()
}
