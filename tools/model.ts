import { compileEvaluation, evaluate, phase5Weights, type Weights, type Board } from '../engine/index.ts'

// Normalize perspective and horizontal symmetry before assigning a position to a split.
export function key(board: Board, side: number) {
  const a =
    side === 1
      ? board
      : board
          .slice()
          .reverse()
          .map((p) => -p)
  const normal = a.join(),
    mirror = a.map((_, i) => a[i + 8 - 2 * (i % 9)]).join()
  return normal < mirror ? normal : mirror
}

const names = Object.keys(phase5Weights) as (keyof Weights)[]
const base = compileEvaluation(phase5Weights)
const probes = names.map((k) => compileEvaluation({ ...phase5Weights, [k]: phase5Weights[k] + 1 }))
export type Row = { base: number; features: number[]; target: number }
// The static score is affine. Unit differences give exact feature counts
// without reimplementing the evaluator or putting instrumentation in search.
export function example(board: Board, side: number, target: number): Row {
  if (!Number.isFinite(target) || target < 0 || target > 1) throw new Error('Invalid target')
  const score = evaluate(board, side, true, base)
  return { base: score, features: probes.map((e) => evaluate(board, side, true, e) - score), target }
}

export function predict(row: Row, w: Weights) {
  return names.reduce((s, k, i) => s + row.features[i] * (w[k] - phase5Weights[k]), row.base)
}

export const probability = (score: number) => 1 / (1 + Math.exp(-score / 180))
const loss = (score: number, target: number) =>
  Math.log1p(Math.exp(score / 180)) - (target * score) / 180
export function measure(rows: Row[], weights: Weights, scale = 1) {
  if (!rows.length) throw new Error('Empty evaluation set')
  let entropy = 0,
    mse = 0
  for (const row of rows) {
    const score = predict(row, weights) * scale
    entropy += loss(score, row.target)
    mse += (probability(score) - row.target) ** 2
  }
  return { positions: rows.length, crossEntropy: entropy / rows.length, mse: mse / rows.length }
}

// Restrict movement from the phase-five prior. All terms use integer scores.
const radius: Weights = {
  advisor: 30,
  elephant: 30,
  horse: 40,
  rook: 65,
  cannon: 40,
  pawn: 24,
  horseCenter: 5,
  horseAdvance: 5,
  legCost: 4,
  cannonCenter: 4,
  rookCenter: 3,
  rookAdvance: 5,
  crossing: 28,
  pawnCenter: 7,
  pawnPair: 12,
  rookMobility: 4,
  cannonMobility: 3,
  support: 9,
  attackRook: 15,
  attackMinor: 10,
}

export function fit(rows: Row[]) {
  if (!rows.length) throw new Error('Empty training set')
  const w = { ...phase5Weights }
  const scores = rows.map((r) => r.base)
  // Coordinate descent with a quadratic penalty per normalized displacement.
  for (const step of [16, 8, 4, 2, 1]) {
    for (let pass = 0; pass < 10; pass++) {
      let changed = false
      for (const [i, k] of names.entries()) {
        const offset = w[k] - phase5Weights[k]
        let best = 0,
          gain = 0
        for (const delta of [-step, step]) {
          if (Math.abs(offset + delta) > radius[k] || w[k] + delta < 0) continue
          let improvement = 0
          for (let j = 0; j < rows.length; j++) {
            const x = rows[j].features[i]
            if (x)
              improvement +=
                loss(scores[j], rows[j].target) - loss(scores[j] + delta * x, rows[j].target)
          }
          improvement =
            improvement / rows.length -
            (0.00025 * ((offset + delta) ** 2 - offset ** 2)) / radius[k] ** 2
          if (improvement > gain) {
            gain = improvement
            best = delta
          }
        }
        if (best) {
          w[k] += best
          changed = true
          for (let j = 0; j < rows.length; j++) scores[j] += best * rows[j].features[i]
        }
      }
      if (!changed) break
    }
  }
  return w
}

// Logistic calibration for evaluation only. Optimize one nonnegative scale
// on training games by bisection of the monotone cross-entropy derivative.
export function calibrate(training: Row[], weights: Weights) {
  if (!training.length) throw new Error('Empty calibration set')
  const scores = training.map((r) => predict(r, weights))
  let low = 0,
    high = 4
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2
    let gradient = 0
    for (let j = 0; j < scores.length; j++)
      gradient += scores[j] * (probability(mid * scores[j]) - training[j].target)
    if (gradient > 0) high = mid
    else low = mid
  }
  return Number(((low + high) / 2).toFixed(5))
}
