// Derive the release tables from complete games and measurements. Replay
// and independently verify each game's outcome with tools/replay9.ts first.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pairedScore, pairedInterval } from './pairs.ts'
const root = process.argv[2] ?? 'benchmarks'
const read = (id: string) => JSON.parse(readFileSync(root + '/phase10-' + id + '.json', 'utf8'))

type Game = {
  opening: string
  color: number
  result: 'win' | 'loss' | 'draw'
  moves: string
  candidateMoves: number
  referenceMoves: number
  candidateMs: number
  referenceMs: number
}
const fixtures = [
  ['vs-540eeb8', 60],
  ['longer', 100],
  ['wasm-vs-540eeb8', 60],
  ['search-only', 30, 'legacy'],
  ['classic-vs-legacy', 30, 'classic', 'legacy'],
  ['deep-vs-nnue', 30, 'deep', 'nnue'],
  ['deep-vs-classic', 30, 'deep', 'classic'],
  ['baseline-fairy', 60],
  ['fairy', 60],
] as const
const matches = fixtures.map(([name, ms, profile, opponentProfile]) => {
  const report = read(name)
  assert.equal(report.timeMs, ms)
  assert.equal(report.profile, profile)
  assert.equal(report.opponentProfile, opponentProfile)
  assert.equal(report.suite, name === 'longer' ? 'continuations' : 'validation')
  assert.equal(
    report.candidate,
    name === 'baseline-fairy'
      ? 'Yijing 0.9'
      : name.startsWith('wasm')
        ? 'Yijing 1.0 WASM'
        : 'Yijing 1.0',
  )
  assert.equal(
    report.reference,
    name.endsWith('fairy')
      ? 'uci:Fairy-Stockfish 14.0.1 XQ'
      : name.startsWith('wasm')
        ? 'wasm:sha256:6d632c5a88b6f01404387b03e72fae648f93e78d5c281e62df4dee2800d000d5'
        : opponentProfile
          ? 'uci:Yijing 1.0'
          : 'uci:Yijing 0.9',
  )
  const games: Game[] = report.games
  const sum = (f: (g: Game) => number) => games.reduce((a, g) => a + f(g), 0)
  const paired = pairedScore(games)
  assert.equal(paired.count, 24)
  assert.deepEqual(paired, report.paired)
  assert.equal(report.totals.unfinished, 0)
  return {
    name,
    ms,
    ...report.totals,
    ...paired,
    plies: sum((g) => g.moves.split(' ').length),
    candidateMs: sum((g) => g.candidateMs) / sum((g) => g.candidateMoves),
    referenceMs: sum((g) => g.referenceMs) / sum((g) => g.referenceMoves),
  }
})

// Paired by opening AND color. Never mix the previous host's event into this match.
const points = { win: 1, draw: 0.5, loss: 0 }
const baseline: Game[] = read('baseline-fairy').games
const contender: Game[] = read('fairy').games
const pairs = new Map<string, number>()
for (const game of contender) {
  const other = baseline.find((g) => g.color === game.color && g.opening === game.opening)
  assert.ok(other)
  const difference = points[game.result] - points[other.result]
  pairs.set(game.opening, (pairs.get(game.opening) ?? 0) + difference / 2)
}
const deltas = Array.from(pairs.values())
const external = {
  difference: deltas.reduce((a, b) => a + b, 0) / deltas.length,
  interval95: pairedInterval(deltas),
}

type Sample = {
  name: string
  timeMs: number
  round: number
  score: number
  move: string
  depth: number
  nodes: number
  ms: number
}
const perf = []
for (const profile of ['09', 'classic', 'nnue', 'deep']) {
  const fixed = (samples: Sample[]) =>
    samples
      .filter((s) => s.timeMs === 0)
      .map(({ name, round, score, move, depth, nodes }) => ({ name, round, score, move, depth, nodes }))
  const native = read('perf/native-' + profile)
  for (const engine of ['native', 'wasm']) {
    const d = read('perf/' + engine + '-' + profile)
    assert.equal(d.samples.length, 60)
    assert.equal(d.engine, engine)
    assert.equal(d.baseline, profile === '09' ? '540eeb8' : undefined)
    assert.equal(d.profile, profile === '09' ? 'classic' : profile)
    assert.deepEqual(fixed(d.samples), fixed(native.samples))
    const median = (timeMs: number, get: (s: Sample) => number) =>
      Array.from({ length: 5 }, (_, round) => {
        const rows: Sample[] = d.samples.filter((s: Sample) => s.timeMs === timeMs && s.round === round)
        assert.equal(rows.length, 5)
        return rows.reduce((sum, s) => sum + get(s), 0)
      }).sort((a, b) => a - b)[2]
    assert.equal(
      d.depth4.nodes,
      median(0, (s) => s.nodes),
    )
    assert.equal(
      d.depth4.ms,
      median(0, (s) => s.ms),
    )
    assert.equal(d.ms150.depth, median(150, (s) => s.depth) / 5)
    perf.push({
      engine,
      profile,
      nodes: d.depth4.nodes,
      ms: d.depth4.ms,
      nps: d.depth4.nps,
      depth: d.ms150.depth,
      peakMiB: d.peakKiB / 1024,
    })
  }
}
console.log(JSON.stringify({ matches, external, perf }, null, 2))
