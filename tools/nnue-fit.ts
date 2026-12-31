// Sparse minibatch backpropagation. The same transform sees both colors.
// Model units: inputs/bias in activations, output in multiples of 180 points.
import { evaluate, parseFen, type Board } from '../engine/index.ts'
import { compileNetwork, featureIndex, neuralScore, type NetworkSpec } from '../engine/nnue.ts'
import type { Sample } from './dataset.ts'

export const settings = {
  seed: 81701,
  hidden: 16,
  epochs: 16,
  batchSize: 128,
  learningRate: 0.003,
  searchMix: 0.75,
  searchTemperature: 180,
  wdlTemperature: 390,
  residualPenalty: 0.08,
  residualCap: 96,
} as const

const { hidden: h, searchTemperature: unit, wdlTemperature: temperature, residualCap: cap } = settings
const bias = 700 * h,
  output = bias + h,
  size = output + h
const clip = (x: number) => Math.max(0, Math.min(1, x))
const limit = (x: number) => Math.max(-cap, Math.min(cap, x))
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
const loss = (x: number, y: number) => Math.log1p(Math.exp(x)) - x * y

function offsets(board: Board, side: number) {
  const result = []
  for (let i = 0; i < 90; i++) if (board[i]) result.push(featureIndex(board[i], i, side) * h)
  return result
}

export function encode(sample: Pick<Sample, 'split' | 'fen' | 'wdl' | 'score'>) {
  const { board, side } = parseFen(sample.fen)
  return {
    board,
    side,
    split: sample.split,
    base: evaluate(board, side),
    own: offsets(board, side),
    other: offsets(board, -side),
    target: (sample.wdl + 1) / 2,
    search: sigmoid(sample.score / unit),
  }
}
type Example = ReturnType<typeof encode>

function activate(p: Float64Array, indices: number[], a: Float64Array) {
  for (let i = 0; i < h; i++) a[i] = p[bias + i]
  for (const j of indices) for (let i = 0; i < h; i++) a[i] += p[j + i]
  for (let i = 0; i < h; i++) a[i] = clip(a[i])
}

function forward(p: Float64Array, row: Example, a: Float64Array, b: Float64Array) {
  activate(p, row.own, a)
  activate(p, row.other, b)
  let residual = 0
  for (let i = 0; i < h; i++) residual += p[output + i] * (a[i] - b[i])
  return residual
}

function backprop(g: Float64Array, indices: number[], d: Float64Array) {
  for (let i = 0; i < h; i++) g[bias + i] += d[i]
  for (const j of indices) for (let i = 0; i < h; i++) g[j + i] += d[i]
}

function accumulate(p: Float64Array, row: Example, g: Float64Array, a: Float64Array, b: Float64Array) {
  const residual = forward(p, row, a, b)
  const score = row.base + limit(residual * unit)
  // Match both shallow root estimates and game results without requiring the
  // noisier WDL labels to have the much steeper search-score calibration.
  const search = sigmoid(score / unit) - row.search
  const wdl = ((sigmoid(score / temperature) - row.target) * unit) / temperature
  const gradient = settings.searchMix * search + (1 - settings.searchMix) * wdl
  const d = (Math.abs(residual * unit) < cap ? gradient : 0) + settings.residualPenalty * residual
  for (let i = 0; i < h; i++) {
    g[output + i] += d * (a[i] - b[i])
    const grad = d * p[output + i]
    a[i] = a[i] > 0 && a[i] < 1 ? grad : 0
    b[i] = b[i] > 0 && b[i] < 1 ? -grad : 0
  }
  backprop(g, row.own, a)
  backprop(g, row.other, b)
}

function quantize(p: Float64Array): NetworkSpec {
  const round = (x: number) => Math.round(x) || 0
  return {
    schema: 'yijing-nnue-v1',
    hidden: h,
    input: Array.from(p.subarray(0, bias), (x) => round(256 * x)),
    bias: Array.from(p.subarray(bias, output), (x) => round(256 * x)),
    output: Array.from(p.subarray(output), (x) => round(unit * 16 * x)),
  }
}

function validationLoss(p: Float64Array, rows: Example[]) {
  const a = new Float64Array(h),
    b = new Float64Array(h)
  let total = 0
  for (const row of rows) {
    const x = (row.base + limit(unit * forward(p, row, a, b))) / temperature
    total += loss(x, row.target)
  }
  return total / rows.length
}

export function fitNetwork(train: Example[], validation: Example[]) {
  if (
    !train.length ||
    !validation.length ||
    train.some((r) => r.split !== 'train') ||
    validation.some((r) => r.split !== 'validation')
  )
    throw new Error('Expected separate nonempty training and validation sets')
  let state: number = settings.seed
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  const p = Float64Array.from({ length: size }, (_, i) =>
    i < bias ? (random() - 0.5) * 0.12 : i < output ? 0.5 : (random() - 0.5) * 0.16,
  )
  const m = new Float64Array(size),
    v = new Float64Array(size),
    g = new Float64Array(size)
  const a = new Float64Array(h),
    b = new Float64Array(h)
  const order = train.slice()
  const history = []
  let best = p.slice(),
    bestLoss = Infinity,
    selected = 0,
    step = 0
  const { epochs, batchSize, learningRate } = settings
  for (let epoch = 1; epoch <= epochs; epoch++) {
    for (let j = order.length - 1; j > 0; j--) {
      const i = Math.floor(random() * (j + 1))
      const tmp = order[i]
      order[i] = order[j]
      order[j] = tmp
    }
    for (let start = 0; start < order.length; start += batchSize) {
      const end = Math.min(start + batchSize, order.length)
      g.fill(0)
      for (let j = start; j < end; j++) accumulate(p, order[j], g, a, b)
      // Adam, including the zero gradients of features absent in this batch.
      step++
      const alpha = learningRate / (1 - 0.9 ** step),
        beta = 1 / (1 - 0.999 ** step)
      for (let j = 0; j < size; j++) {
        const d = g[j] / (end - start)
        m[j] = 0.9 * m[j] + 0.1 * d
        v[j] = 0.999 * v[j] + 0.001 * d * d
        p[j] -= (alpha * m[j]) / (Math.sqrt(beta * v[j]) + 1e-8)
      }
    }
    const score = validationLoss(p, validation)
    history.push(score)
    if (score < bestLoss) {
      bestLoss = score
      best = p.slice()
      selected = epoch
    }
  }
  return { spec: quantize(best), parameters: best, selected, history }
}

export function measureNetwork(rows: Example[], model: ReturnType<typeof fitNetwork>) {
  if (!rows.length) throw new Error('Empty evaluation set')
  const network = compileNetwork(model.spec)
  const a = new Float64Array(h),
    b = new Float64Array(h)
  const metrics = () => ({ crossEntropy: 0, mse: 0 })
  const prior = metrics(),
    floating = metrics(),
    quantized = metrics()
  let error = 0,
    maxError = 0,
    absolute = 0,
    clipped = 0
  for (const row of rows) {
    const predicted = limit(unit * forward(model.parameters, row, a, b))
    const actual = neuralScore(row.board, row.side, network)
    const diff = Math.abs(actual - predicted)
    error += diff
    maxError = Math.max(maxError, diff)
    absolute += Math.abs(actual)
    if (Math.abs(actual) === cap) clipped++
    function add(m: ReturnType<typeof metrics>, score: number) {
      const x = score / temperature
      m.crossEntropy += loss(x, row.target)
      m.mse += (sigmoid(x) - row.target) ** 2
    }
    add(prior, row.base)
    add(floating, row.base + predicted)
    add(quantized, row.base + actual)
  }
  for (const m of [prior, floating, quantized]) {
    m.crossEntropy /= rows.length
    m.mse /= rows.length
  }
  return {
    positions: rows.length,
    prior,
    floating,
    quantized,
    meanAbsoluteResidual: absolute / rows.length,
    clipped,
    quantization: { meanAbsoluteError: error / rows.length, maxAbsoluteError: maxError },
  }
}
