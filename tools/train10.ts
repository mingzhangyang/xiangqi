// Retrain both hidden layers from scratch. Encode using the same classical
// prior, feature numbering and score calibration as the earlier single layer.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { compileNetwork, neuralScore, type DeepNetworkSpec, type Network } from '../engine/index.ts'
import { dataset, splits, type Split } from './dataset.ts'
import { encode, settings as prior } from './nnue-fit.ts'
import type { Archive } from './selfplay.ts'

export const settings = {
  ...prior,
  seed: 100103,
  dense: 8,
  epochs: 32,
  patience: 5,
  searchMix: 0.65,
} as const

const {
  hidden: h,
  dense: d,
  searchTemperature: unit,
  wdlTemperature: temperature,
  residualCap: cap,
  searchMix,
  residualPenalty,
  epochs,
  patience,
  batchSize,
  learningRate,
} = settings
const bias = 700 * h,
  weights = bias + h,
  bias2 = weights + d * h,
  output = bias2 + d,
  size = output + d
type Row = ReturnType<typeof encode>
const clip = (x: number) => Math.max(0, Math.min(1, x))
const limit = (x: number) => Math.max(-cap, Math.min(cap, x))
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
const loss = (x: number, y: number) => Math.log1p(Math.exp(x)) - x * y
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

// Folding files lets unrelated boards produce identical sparse features.
// Collapse those too, even with a changed turn or reversed perspectives.
export function inputKey(row: Row) {
  const view = (xs: number[]) =>
    xs
      .slice()
      .sort((a, b) => a - b)
      .join(',')
  const a = view(row.own),
    b = view(row.other)
  return a < b ? a : b
}

function forward(p: Float64Array, features: number[], a: Float64Array) {
  for (let i = 0; i < h; i++) a[i] = p[bias + i]
  for (const offset of features) for (let i = 0; i < h; i++) a[i] += p[offset + i]
  for (let i = 0; i < h; i++) a[i] = clip(a[i])
  let sum = 0
  for (let j = 0; j < d; j++) {
    let z = p[bias2 + j]
    for (let i = 0; i < h; i++) z += a[i] * p[weights + j * h + i]
    a[h + j] = clip(z)
    sum += a[h + j] * p[output + j]
  }
  return sum
}

// Differentiate one perspective. Its opponent shares every parameter,
// so contributions have opposite signs and accumulate in the same buffer.
function backward(
  p: Float64Array,
  g: Float64Array,
  features: number[],
  a: Float64Array,
  grad: number,
  delta: Float64Array,
) {
  delta.fill(0)
  for (let j = 0; j < d; j++) {
    const y = a[h + j]
    g[output + j] += grad * y
    if (y <= 0 || y >= 1) continue
    const dj = grad * p[output + j]
    g[bias2 + j] += dj
    for (let i = 0; i < h; i++) {
      const k = weights + j * h + i
      g[k] += dj * a[i]
      delta[i] += dj * p[k]
    }
  }
  for (let i = 0; i < h; i++) {
    if (a[i] <= 0 || a[i] >= 1) delta[i] = 0
    g[bias + i] += delta[i]
  }
  for (const offset of features) for (let i = 0; i < h; i++) g[offset + i] += delta[i]
}

function quantize(p: Float64Array): DeepNetworkSpec {
  const tensor = (start: number, end: number, scale: number) =>
    Array.from(p.subarray(start, end), (x) => Math.round(x * scale) || 0)
  return {
    schema: 'yijing-nnue-v2',
    hidden: h,
    dense: d,
    input: tensor(0, bias, 256),
    bias: tensor(bias, weights, 256),
    weights: tensor(weights, bias2, 256),
    bias2: tensor(bias2, output, 65536),
    output: tensor(output, size, 16 * unit),
  }
}

export function fitDeep(train: Row[], validation: Row[]) {
  if (
    !train.length ||
    !validation.length ||
    train.some((r) => r.split !== 'train') ||
    validation.some((r) => r.split !== 'validation')
  )
    throw new Error('Expected separate nonempty training and validation sets')
  const seen = new Set<string>()
  for (const row of [...train, ...validation]) {
    const key = inputKey(row)
    if (seen.has(key)) throw new Error('Repeated NNUE input')
    seen.add(key)
  }
  let state: number = settings.seed
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  const p = Float64Array.from({ length: size }, (_, i) => {
    if (i < bias) return (random() - 0.5) * 0.12
    if (i < weights) return 0.5
    if (i < bias2) return (random() - 0.5) * 0.36
    if (i < output) return 0.5
    return (random() - 0.5) * 0.32
  })
  const m = new Float64Array(size),
    v = new Float64Array(size),
    g = new Float64Array(size)
  const a = new Float64Array(h + d),
    b = new Float64Array(h + d),
    delta = new Float64Array(h)
  const order = train.slice(),
    history: number[] = []
  let best = p.slice(),
    selected = 0,
    step = 0,
    bestLoss = Infinity
  for (let epoch = 1; epoch <= epochs; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      const tmp = order[i]
      order[i] = order[j]
      order[j] = tmp
    }
    for (let start = 0; start < order.length; start += batchSize) {
      const end = Math.min(order.length, start + batchSize)
      g.fill(0)
      for (let i = start; i < end; i++) {
        const row = order[i]
        const residual = forward(p, row.own, a) - forward(p, row.other, b)
        const score = row.base + limit(unit * residual)
        const search = sigmoid(score / unit) - row.search
        const wdl = ((sigmoid(score / temperature) - row.target) * unit) / temperature
        const grad =
          (Math.abs(unit * residual) < cap ? searchMix * search + (1 - searchMix) * wdl : 0) +
          residualPenalty * residual
        backward(p, g, row.own, a, grad, delta)
        backward(p, g, row.other, b, -grad, delta)
      }
      step++
      const alpha = learningRate / (1 - 0.9 ** step),
        beta = 1 / (1 - 0.999 ** step)
      for (let j = 0; j < size; j++) {
        const x = g[j] / (end - start)
        m[j] = 0.9 * m[j] + 0.1 * x
        v[j] = 0.999 * v[j] + 0.001 * x * x
        p[j] -= (alpha * m[j]) / (Math.sqrt(beta * v[j]) + 1e-8)
      }
    }
    // Select by the actual integer inference used by the application.
    const network = compileNetwork(quantize(p))
    let total = 0
    for (const row of validation)
      total += loss((row.base + neuralScore(row.board, row.side, network)) / temperature, row.target)
    const score = total / validation.length
    history.push(score)
    if (score < bestLoss) {
      bestLoss = score
      selected = epoch
      best = p.slice()
    }
    if (epoch - selected >= patience) break
  }
  return { parameters: best, spec: quantize(best), selected, history }
}

export function measureDeep(rows: Row[], model: ReturnType<typeof fitDeep>, v1: Network) {
  const v2 = compileNetwork(model.spec)
  const metrics = () => ({ crossEntropy: 0, mse: 0, searchCrossEntropy: 0 })
  const prior = metrics(),
    phase8 = metrics(),
    floating = metrics(),
    quantized = metrics()
  const a = new Float64Array(h + d),
    p = model.parameters
  let error = 0,
    maxError = 0,
    absolute = 0,
    clipped = 0
  for (const row of rows) {
    const predicted = limit(unit * (forward(p, row.own, a) - forward(p, row.other, a)))
    const actual = neuralScore(row.board, row.side, v2)
    const diff = Math.abs(predicted - actual)
    error += diff
    maxError = Math.max(maxError, diff)
    absolute += Math.abs(actual)
    if (Math.abs(actual) === cap) clipped++
    function add(m: ReturnType<typeof metrics>, residual: number) {
      const score = row.base + residual
      m.crossEntropy += loss(score / temperature, row.target)
      m.mse += (sigmoid(score / temperature) - row.target) ** 2
      m.searchCrossEntropy += loss(score / unit, row.search)
    }
    add(prior, 0)
    add(phase8, neuralScore(row.board, row.side, v1))
    add(floating, predicted)
    add(quantized, actual)
  }
  for (const m of [prior, phase8, floating, quantized]) {
    m.crossEntropy /= rows.length
    m.mse /= rows.length
    m.searchCrossEntropy /= rows.length
  }
  return {
    positions: rows.length,
    prior,
    phase8,
    floating,
    quantized,
    meanAbsoluteResidual: absolute / rows.length,
    clipped,
    quantization: { meanAbsoluteError: error / rows.length, maxAbsoluteError: maxError },
  }
}

function train() {
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const sources = ['benchmarks/phase10-games.json', 'benchmarks/phase7-games.json'].map((file) => {
    const source = read(file)
    const data: Archive = JSON.parse(source)
    const { stats, rows } = dataset(data)
    return {
      rows,
      games: data.games,
      meta: { file, sha256: hash(source), engine: data.engine, config: data.config, stats },
    }
  })
  // Training owns transpositions before validation, then test. Prefer the
  // newer native label when two archives duplicate a row in one split.
  const seen = new Set<string>()
  function merge(split: Split) {
    const openings = new Set<string>(),
      games = new Set<string>(),
      examples: Row[] = []
    let duplicates = 0
    for (const { rows, games: records, meta } of sources)
      for (const sample of rows[split]) {
        const row = encode(sample)
        const k = inputKey(row)
        if (seen.has(k)) {
          duplicates++
          continue
        }
        seen.add(k)
        examples.push(row)
        openings.add(records[sample.gameId - 1].opening)
        games.add(meta.file + '#' + sample.gameId)
      }
    return {
      examples,
      counts: { openings: openings.size, games: games.size, additionalDuplicates: duplicates },
    }
  }
  const train = merge('train'),
    validation = merge('validation')
  const fitted = fitDeep(train.examples, validation.examples)
  const model = JSON.stringify(fitted.spec) + '\n'
  const sets = { train, validation, test: merge('test') }
  const baseline = read('engine/phase8.json')
  const v1 = compileNetwork(JSON.parse(baseline))
  const results = Object.fromEntries(
    splits.map((name) => [
      name,
      { ...sets[name].counts, ...measureDeep(sets[name].examples, fitted, v1) },
    ]),
  )
  return {
    model,
    report: {
      schema: fitted.spec.schema,
      modelSha256: hash(model),
      modelBytes: Buffer.byteLength(model),
      phase8Sha256: hash(baseline),
      sources: sources.map((s) => s.meta),
      settings,
      optimizer: 'Adam',
      selection: 'minimum validation quantized WDL cross-entropy',
      selectedEpoch: fitted.selected,
      validationCrossEntropy: fitted.history,
      results,
    },
  }
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw new Error('Usage: node tools/train10.ts output-model.json')
  const { model, report } = train()
  writeFileSync(process.argv[2], model)
  console.log(JSON.stringify(report, null, 2))
}
