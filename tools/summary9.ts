// Check fixed-depth equivalence, report resource use and compare the same
// opening pairs against Fairy. Inputs are raw measurements, no engine calls.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const root = process.argv[2] ?? 'benchmarks'
const read = (name: string) => JSON.parse(readFileSync(root + '/phase9-' + name + '.json', 'utf8'))
type Sample = {
  name: string
  round: number
  timeMs: number
  nodes: number
  score: number
  depth: number
  move: string
}
const backends = [
  'ts-1-classic',
  'native-1-classic',
  'wasm-1-classic',
  'native-2-classic',
  'native-4-classic',
  'ts-1-nnue',
  'native-1-nnue',
  'scalar-1-nnue',
  'wasm-1-nnue',
]
const perf = backends.map((name) => {
  const d = read('perf/' + name)
  const fixed = (samples: Sample[]) =>
    samples
      .filter((s) => s.timeMs === 0)
      .map(({ name, round, nodes, score, depth, move }) => ({ name, round, nodes, score, depth, move }))
  if (d.workers === 1) assert.deepEqual(fixed(d.samples), fixed(read('perf/ts-1-' + d.profile).samples))
  return { name, ms: d.depth4.ms, nps: d.depth4.nps, depth: d.ms150.depth, peakMiB: d.peakKiB / 1024 }
})
type Game = {
  opening: string
  color: number
  candidateMs: number
  referenceMs: number
  candidateMoves: number
  referenceMoves: number
  result: 'win' | 'draw' | 'loss'
  moves: string
}
const baseline: Game[] = read('baseline-fairy').games
const score = (g: Game) => ({ win: 1, draw: 0.5, loss: 0 })[g.result]
function compare(games: Game[]) {
  let seed = 4198
  const delta = games.map((g, i) => {
    assert.equal(g.opening, baseline[i].opening)
    assert.equal(g.color, baseline[i].color)
    return score(g) - score(baseline[i])
  })
  const pairs = delta
    .filter((_, i) => i % 2 === 0)
    .map((x, i) => {
      assert.equal(games[2 * i].opening, games[2 * i + 1].opening)
      return (x + delta[i * 2 + 1]) / 2
    })
  const samples = Array.from({ length: 10000 }, () => {
    let sum = 0
    for (let i = 0; i < pairs.length; i++) {
      seed = (seed * 16807) % 2147483647
      sum += pairs[Math.floor((seed / 2147483647) * pairs.length)]
    }
    return sum / pairs.length
  }).sort((a, b) => a - b)
  return {
    difference: pairs.reduce((x, y) => x + y, 0) / pairs.length,
    interval95: [samples[249], samples[9749]],
  }
}
const matches = ['vs-057d9aa', 'wasm-vs-057d9aa', 'fairy', 'wasm-fairy', 'baseline-fairy'].map(
  (name) => {
    const d = read(name)
    const games: Game[] = d.games
    const sum = (f: (g: Game) => number) => games.reduce((a, g) => a + f(g), 0)
    return {
      name,
      ...d.totals,
      ...d.paired,
      plies: sum((g) => g.moves.split(' ').length),
      candidateMs: sum((g) => g.candidateMs) / sum((g) => g.candidateMoves),
      referenceMs: sum((g) => g.referenceMs) / sum((g) => g.referenceMoves),
      versusBaseline: name === 'fairy' || name === 'wasm-fairy' ? compare(games) : undefined,
    }
  },
)
console.log(JSON.stringify({ perf, matches }, null, 2))
