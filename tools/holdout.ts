// Evaluate defenses in a completed arena report. A miss must have an
// alternative that avoids a forced loss in the opponent's next two moves.
import { readFileSync } from 'node:fs'
import { analyze, iccs, moves, play, solve, type Limits, type Move } from '../engine/index.ts'
import { replay } from './corpus.ts'

const url = process.argv[2] ?? new URL('../benchmarks/arena-4198c43.json', import.meta.url)
const depth = Number(process.argv[3] ?? 3)
const { games } = JSON.parse(readFileSync(url, 'utf8')) as { games: { result: string; moves: string }[] }
const profiles = {
  phase2: {
    strategy: false,
    defenseMode: 'classic',
    nullMargin: 0,
    lmrMargin: 70,
    defenseExtension: false,
  },
  pruning: { strategy: false, defenseMode: 'classic' },
  strategyOnly: { strategy: true, defenseMode: 'classic' },
  extensionOnly: { strategy: false, defenseMode: 'palace' },
  firstTrial: { strategy: true, defenseMode: 'checks' },
  phase3: { strategy: true, defenseMode: 'palace' },
  candidate: { see: true, endgame: true },
} satisfies Record<string, Limits>
const counts = {
  phase2: 0,
  pruning: 0,
  strategyOnly: 0,
  extensionOnly: 0,
  firstTrial: 0,
  phase3: 0,
  candidate: 0,
}
const names = Object.keys(profiles) as (keyof typeof profiles)[]
const misses = []
const played = {
  candidate: { tested: 0, misses: 0 },
  reference: { tested: 0, misses: 0 },
}
let tested = 0,
  forced = 0
for (const [i, game] of games.entries()) {
  if (game.result !== 'win' && game.result !== 'loss') continue
  const tokens = game.moves.split(' ')
  for (let remaining = 2; remaining <= 16 && remaining < tokens.length; remaining += 2) {
    const ply = tokens.length - remaining
    const { board, side } = replay(tokens, ply)
    const verdicts = new Map<string, string | null>()
    const refutation = (m: Move) => {
      const key = iccs(m)
      const cached = verdicts.get(key)
      if (cached !== undefined) return cached
      const next = play(board, m)
      const reply = solve(side === 1 ? next.reverse().map((p) => -p) : next, 2)
      // Return the winning reply in the original game's orientation.
      const proof = reply
        ? iccs(side === 1 ? { from: 89 - reply.from, to: 89 - reply.to } : reply)
        : null
      verdicts.set(key, proof)
      return proof
    }
    const decisions = names.map((name) => {
      const move = analyze(board, side, { depth, see: false, endgame: false, ...profiles[name] }).move!
      const reply = refutation(move)
      return { name, move: iccs(move), lost: !!reply, reply }
    })
    const failed = decisions.filter((d) => d.lost)
    // The losing player moved here in the actual timed game. Attribute
    // this independently of every fixed-depth reconstruction above.
    const legal = moves(board, side)
    const actual = legal.find((m) => iccs(m) === tokens[ply])
    if (!actual) throw new Error('Invalid game ' + (i + 1) + ' at ply ' + ply)
    const reply = refutation(actual)
    if (failed.length === names.length && reply && legal.every(refutation)) {
      forced++
      continue
    }
    tested++
    for (const d of failed) counts[d.name]++
    const player = game.result === 'loss' ? 'candidate' : 'reference'
    played[player].tested++
    if (reply) played[player].misses++
    if (failed.length || reply)
      misses.push({ game: i + 1, ply, decisions, actual: { player, move: tokens[ply], reply } })
  }
}
console.log(JSON.stringify({ depth, tested, forced, counts, played, misses }, null, 2))
