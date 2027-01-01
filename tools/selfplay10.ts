// Generate a fresh, deterministic archive from the previous native release.
// Keep the table between moves of a game, never across games or splits.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { iccs } from '../engine/index.ts'
import { matchOpenings } from './positions.ts'
import { parseUciMove } from './uci.ts'
import { apply, prefix, schema, type Archive, type RecordGame, type Trace } from './selfplay.ts'

export const source10 = 'Yijing 0.9 / 540eeb8 / classical'
export const config10 = { seed: 10001, rounds: 4, depth: 4, nodes: 24000, limit: 360 }

async function generate(file: string): Promise<Archive> {
  const config = config10
  const games: RecordGame[] = []
  async function worker(start: number) {
    const child = spawn(file, [], { stdio: ['pipe', 'pipe', 'inherit'] })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const send = (s: string) => child.stdin.write(s + '\n')
    const read = async () => {
      const { value, done } = await lines.next()
      if (done) throw new Error('Unexpected engine exit')
      return value
    }
    try {
      send('ucci')
      if ((await read()) !== 'id name Yijing 0.9') throw new Error('Expected native Yijing 0.9')
      while ((await read()) !== 'ucciok') continue
      for (let i = start; i < config.rounds * matchOpenings.length; i += 2) {
        const setup = prefix(config, i)
        let g = setup.g
        const history = setup.prefix.slice()
        const trace: Trace[] = []
        send('ucinewgame')
        while (!g.result && trace.length < config.limit) {
          send('position startpos moves ' + history.join(' '))
          send(`go depth ${config.depth} nodes ${config.nodes}`)
          const info = /^info depth (\d+) score (-?\d+) time \d+ nodes (\d+) /.exec(await read())
          const best = /^bestmove (\w{4})$/.exec(await read())
          if (!info || !best) throw new Error('Missing Yijing UCCI result')
          const m = parseUciMove(best[1], false)
          g = apply(g, m)
          history.push(iccs(m))
          trace.push([iccs(m), +info[1] ? +info[2] : null, +info[1], +info[3]])
        }
        games[i] = {
          opening: setup.opening,
          prefix: setup.prefix,
          trace,
          winner: g.result?.winner ?? null,
          reason: g.result?.reason ?? 'limit',
        }
        console.error(i + 1, setup.opening, trace.length, games[i].winner)
      }
    } finally {
      child.stdin.end('quit\n')
    }
  }
  await Promise.all([worker(0), worker(1)])
  return { schema, engine: source10, config, games }
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw new Error('Usage: node tools/selfplay10.ts /path/to/yijing-0.9')
  console.log(JSON.stringify(await generate(process.argv[2])))
}
