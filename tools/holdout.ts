import { readProfile } from './profile.ts'
// Evaluate defenses in a completed arena report. A miss must have an
// alternative that avoids a forced loss in the opponent's next two moves.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { analyze, iccs, moves, play, solve, type Limits, type Move } from '../engine/index.ts'
import { replay } from './corpus.ts'

const url = process.argv[2] ?? new URL('../benchmarks/arena-4198c43.json', import.meta.url)
const depth = Number(process.argv[3] ?? 3)
const { games } = JSON.parse(readFileSync(url, 'utf8')) as { games: { result: string; moves: string }[] }
// With an explicit trusted reference, run the original implementation
// alongside this engine, with and without the new root verification.
const reference: typeof analyze | undefined = process.argv[4]
  ? (await import(pathToFileURL(resolve(process.argv[4])).href)).analyze
  : undefined
if (process.argv[4] && typeof reference !== 'function')
  throw new Error('Reference must export analyze()')
const { evaluator, candidateNetwork } = readProfile(process.argv[5])
const profiles: Record<string, Limits> = reference
  ? { reference: {}, unguarded: { mateGuard: false, evaluator }, candidate: { evaluator } }
  : {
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
      unguarded: { see: true, endgame: true },
      candidate: { see: true, endgame: true, mateGuard: true },
    }
const names = Object.keys(profiles)
const counts = Object.fromEntries(names.map((name) => [name, 0]))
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
      const engine = name === 'reference' && reference ? reference : analyze
      const defaults = reference ? {} : { mateGuard: false, see: false, endgame: false }
      const move = engine(board, side, { depth, ...defaults, ...profiles[name] }).move!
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
console.log(
  JSON.stringify(
    {
      depth,
      candidateWeights: evaluator?.weights,
      candidateNetwork,
      tested,
      forced,
      counts,
      played,
      misses,
    },
    null,
    2,
  ),
)
