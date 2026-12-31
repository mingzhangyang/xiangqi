// Offline teacher data. Arrays align with the archived moves after the opening.
import { readFileSync } from 'node:fs'
import { iccs, initial, moves, play } from '../engine/index.ts'
import { matchOpenings, validationOpenings, line } from './positions.ts'
import { UciOpponent } from './uci.ts'

export const sources = ['arena-739e932', 'phase5-fairy-validation'] as const
export type Source = (typeof sources)[number]
export type Labels = { teacher: string; depth: number; source: Source; games: [number, string][][] }

export function archive(source: Source) {
  const { games } = JSON.parse(
    readFileSync(new URL('../benchmarks/' + source + '.json', import.meta.url), 'utf8'),
  ) as { games: { moves: string; opening: string; color: number; result: string }[] }
  const book = source === sources[0] ? matchOpenings : validationOpenings
  return games.map((g) => {
    const start = book.find((o) => o.name === g.opening)!
    if (!g.moves.startsWith(start.history.map(iccs).join(' ') + ' ')) throw new Error('Unknown opening')
    return { ...g, offset: start.history.length, history: line(g.moves).history }
  })
}

if (import.meta.main) {
  const [path, source, depthText = '6'] = process.argv.slice(2)
  if (!path || !sources.includes(source as Source))
    throw new Error('Usage: node tools/labels.ts <uci-engine> <archive> [depth]')
  const engine = new UciOpponent(path)
  try {
    const report: Labels = {
      source: source as Source,
      teacher: await engine.initialize(),
      depth: Number(depthText),
      games: [],
    }
    for (const { history, offset, opening } of archive(report.source)) {
      const labels: [number, string][] = []
      let board = initial
      for (let i = 0; i < history.length; i++) {
        if (i >= offset) {
          const { score, move } = await engine.label(history.slice(0, i), report.depth)
          if (!moves(board, i % 2 ? -1 : 1).some((m) => iccs(m) === iccs(move)))
            throw new Error('Illegal UCI response')
          labels.push([score, iccs(move)])
        }
        board = play(board, history[i])
      }
      report.games.push(labels)
      console.error(report.games.length, opening, labels.length)
    }
    console.log(JSON.stringify(report))
  } finally {
    engine.close()
  }
}
