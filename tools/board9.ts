// Differential oracle for rust/tests/board.rs. Keep this path independent of Rust.
import { readFileSync } from 'node:fs'
import { formatFen, iccs } from '../engine/fen.ts'
import { checked, initial, moves, play } from '../engine/rules.ts'
import type { Archive } from './selfplay.ts'

const archive: Archive = JSON.parse(
  readFileSync(new URL('../benchmarks/phase7-games.json', import.meta.url), 'utf8'),
)
for (const { prefix, trace } of archive.games) {
  let b = initial,
    side = 1
  for (const token of [...prefix, ...trace.map(([move]) => move), '-']) {
    const legal = moves(b, side)
    console.log(
      [formatFen(b, side), Number(checked(b, side)), legal.map(iccs).join(' '), token].join('\t'),
    )
    if (token === '-') break
    const next = legal.find((m) => iccs(m) === token)
    if (!next) throw new Error('Illegal replay move ' + token)
    b = play(b, next)
    side = -side
  }
}
