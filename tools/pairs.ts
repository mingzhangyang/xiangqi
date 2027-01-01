type Result = 'win' | 'draw' | 'loss' | 'unfinished'
type Outcome = { opening: string; color: number; result: Result }

// Resample opening pairs, keeping the two colors together. The interval
// describes variation within this book, not an Elo estimate.
export function pairedScore(games: Outcome[]) {
  const scores = new Map<string, Map<number, Result>>()
  for (const { opening, color, result } of games) {
    const pair = scores.get(opening) ?? new Map<number, Result>()
    if (pair.has(color) || Math.abs(color) !== 1) throw new Error('Invalid color pairing for ' + opening)
    pair.set(color, result)
    scores.set(opening, pair)
  }
  const points = { win: 1, draw: 0.5, loss: 0 }
  const pairs: number[] = []
  for (const pair of scores.values()) {
    const red = pair.get(1),
      black = pair.get(-1)
    if (!red || !black || red === 'unfinished' || black === 'unfinished') continue
    pairs.push((points[red] + points[black]) / 2)
  }
  const count = pairs.length
  const scoreRate = count ? pairs.reduce((a, b) => a + b, 0) / count : null
  return { count, excluded: scores.size - count, scoreRate, interval95: pairedInterval(pairs) }
}

// One observation per opening. Can also bootstrap matched score differences.
export function pairedInterval(pairs: number[]) {
  const count = pairs.length
  let interval95: number[] | null = null
  if (count >= 2) {
    let seed = 4198
    const samples = Array.from({ length: 10000 }, () => {
      let sum = 0
      for (let i = 0; i < count; i++) {
        seed = (seed * 16807) % 2147483647
        sum += pairs[Math.floor((seed / 2147483647) * count)]
      }
      return sum / count
    }).sort((a, b) => a - b)
    interval95 = [samples[249], samples[9749]]
  }
  return interval95
}
