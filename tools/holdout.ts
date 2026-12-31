// Test unseen defenses from the expanded arena, keeping the original ply cap.
// A move counts as a miss only if another legal move survives the same threat.
import { readFileSync } from 'node:fs'
import { analyze, iccs, moves, play, solve, type Move } from '../engine/index.ts'
import { replay } from './corpus.ts'

const url = new URL('../benchmarks/arena-4198c43.json', import.meta.url)
const { games } = JSON.parse(readFileSync(url, 'utf8')) as { games: { result: string; moves: string }[] }
const before = { nullMargin: 0, lmrMargin: 70, defenseExtension: false }
const misses = []
let tested = 0,
  forced = 0
for (const [i, game] of games.entries()) {
  if (game.result !== 'win' && game.result !== 'loss') continue
  const tokens = game.moves.split(' ')
  for (let remaining = 2; remaining <= 16 && remaining < tokens.length; remaining += 2) {
    const ply = tokens.length - remaining
    const { board, side } = replay(tokens, ply)
    const loses = (m: Move) => {
      const next = play(board, m)
      return !!solve(side === 1 ? next.reverse().map((p) => -p) : next, 2)
    }
    const old = analyze(board, side, { depth: 3, ...before }).move!
    const candidate = analyze(board, side, { depth: 3 }).move!
    const oldLoss = loses(old)
    const newLoss = iccs(old) === iccs(candidate) ? oldLoss : loses(candidate)
    if (oldLoss && newLoss && moves(board, side).every(loses)) {
      forced++
      continue
    }
    tested++
    if (oldLoss || newLoss)
      misses.push({ game: i + 1, ply, old: iccs(old), candidate: iccs(candidate), oldLoss, newLoss })
  }
}
console.log(
  JSON.stringify(
    {
      tested,
      forced,
      phase2Misses: misses.filter((m) => m.oldLoss).length,
      candidateMisses: misses.filter((m) => m.newLoss).length,
      misses,
    },
    null,
    2,
  ),
)
