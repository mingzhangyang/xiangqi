import { type Board, type Move, x, y } from './rules.ts'

export type NetworkSpec = {
  schema: 'yijing-nnue-v1'
  hidden: number
  input: number[]
  bias: number[]
  output: number[]
}

export type Network = {
  readonly hidden: number
  readonly createAccumulator: (board: Board) => Accumulator
}

const features = 700 // 2 colors × 7 pieces × 10 ranks × 5 folded files

export function featureIndex(piece: number, square: number, perspective: number) {
  if (
    !Number.isInteger(piece) ||
    !piece ||
    Math.abs(piece) > 7 ||
    !Number.isInteger(square) ||
    square < 0 ||
    square >= 90 ||
    Math.abs(perspective) !== 1
  )
    throw new RangeError('Invalid NNUE feature')
  const plane = (piece * perspective > 0 ? 0 : 7) + Math.abs(piece) - 1
  const rank = perspective === 1 ? y(square) : 9 - y(square)
  return plane * 50 + rank * 5 + Math.min(x(square), 8 - x(square))
}

function vector(values: unknown, length: number, limit: number, name: string) {
  if (!Array.isArray(values) || values.length !== length)
    throw new RangeError('Invalid NNUE ' + name + ' length')
  const result = new Int16Array(length)
  for (let i = 0; i < length; i++) {
    const v = values[i]
    if (!Object.hasOwn(values, i) || !Number.isSafeInteger(v) || Math.abs(v) > limit)
      throw new RangeError('Invalid NNUE ' + name + ' at ' + i)
    result[i] = v
  }
  return result
}

// Pack the two perspectives into consecutive lanes. Each red feature
// determines its black counterpart uniquely even after folding the files.
export function compileNetwork(spec: unknown): Network {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new TypeError('Invalid NNUE model')
  const { schema, hidden, input, bias, output } = spec as NetworkSpec
  if (schema !== 'yijing-nnue-v1' || !Number.isSafeInteger(hidden) || hidden < 1 || hidden > 64)
    throw new RangeError('Invalid NNUE schema or hidden size')
  const weights = vector(input, features * hidden, 4096, 'input')
  const biases = vector(bias, hidden, 4096, 'bias')
  const head = vector(output, hidden, 8192, 'output')
  const stride = 2 * hidden
  const rows = new Int16Array(features * stride)
  const offsets = new Int32Array(15 * 90)
  for (let piece = -7; piece <= 7; piece++) {
    if (!piece) continue
    for (let square = 0; square < 90; square++) {
      const red = featureIndex(piece, square, 1),
        black = featureIndex(piece, square, -1)
      const start = red * stride
      offsets[(piece + 7) * 90 + square] = start
      for (let h = 0; h < hidden; h++) {
        rows[start + h] = weights[red * hidden + h]
        rows[start + hidden + h] = weights[black * hidden + h]
      }
    }
  }
  const tables = { rows, offsets, biases, head }
  return Object.freeze({ hidden, createAccumulator: (board: Board) => new Accumulator(board, tables) })
}

type Tables = { rows: Int16Array; offsets: Int32Array; biases: Int16Array; head: Int16Array }
const clip = (n: number) => Math.min(256, Math.max(0, n))

class Accumulator {
  readonly #tables: Tables
  private stack: Int32Array[]
  private depth = 0

  constructor(board: Board, tables: Tables) {
    this.#tables = tables
    const { rows, offsets, biases } = tables
    // Keep sums unclipped through every update. 90 pieces plus bias at
    // 4096 each may exceed int16. Only the output layer clips activations.
    const sums = new Int32Array(2 * biases.length)
    sums.set(biases)
    sums.set(biases, biases.length)
    this.stack = [sums]
    for (let i = 0; i < 90; i++) {
      if (!board[i]) continue
      const row = offsets[(board[i] + 7) * 90 + i]
      for (let j = 0; j < sums.length; j++) sums[j] += rows[row + j]
    }
  }

  // Reuse one buffer per search ply. Sibling moves overwrite the same slot.
  make({ from, to }: Move, piece: number, captured: number) {
    const { offsets, rows } = this.#tables
    const start = (piece + 7) * 90
    const src = offsets[start + from],
      dst = offsets[start + to]
    const prev = this.stack[this.depth++]
    const next = (this.stack[this.depth] ??= new Int32Array(prev.length))
    if (captured) {
      const victim = offsets[(captured + 7) * 90 + to]
      for (let i = 0; i < prev.length; i++)
        next[i] = prev[i] - rows[src + i] + rows[dst + i] - rows[victim + i]
    } else {
      for (let i = 0; i < prev.length; i++) next[i] = prev[i] - rows[src + i] + rows[dst + i]
    }
  }

  undo() {
    this.depth--
  }

  score(side: number) {
    const { head } = this.#tables
    const sums = this.stack[this.depth]
    let sum = 0
    for (let h = 0; h < head.length; h++) sum += (clip(sums[h]) - clip(sums[h + head.length])) * head[h]
    // Activation scale 256, output scale 16. Round ties away from zero.
    const magnitude = Math.min(96, Math.floor(Math.abs(sum) / 4096 + 0.5))
    return side * Math.sign(sum) * magnitude || 0
  }
}

export function neuralScore(board: Board, side: number, network: Network) {
  return network.createAccumulator(board).score(side)
}
