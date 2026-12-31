import { type Board, type Move } from './rules.ts'

// Deterministic Zobrist keys. A hash selects candidates only. Always verify
// all squares and side before accepting even an exact-score entry.
let seed = 0x59494a49
const keys = Int32Array.from({ length: 15 * 90 + 1 }, (_, i) => {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  return Math.floor(i / 90) === 7 ? 0 : seed
})
export function boardHash(board: Board) {
  let h = 0
  for (let i = 0; i < 90; i++) h ^= keys[(board[i] + 7) * 90 + i]
  return h
}
export function changeHash(hash: number, piece: number, from: number, to: number, captured: number) {
  const offset = (piece + 7) * 90
  return hash ^ keys[offset + from] ^ keys[offset + to] ^ keys[(captured + 7) * 90 + to]
}
export function turnHash(hash: number, side: number) {
  return side === 1 ? hash : hash ^ keys[15 * 90]
}

export type Bound = 'exact' | 'lower' | 'upper'
type Entry = {
  key: number
  side: number
  page: Int8Array
  offset: number
  depth: number
  bound: Bound
  score: number
  move: Move
}
function matches(e: Entry, key: number, b: Board, side: number) {
  if (e.key !== key || e.side !== side) return false
  for (let i = 0; i < 90; i++) if (e.page[e.offset + i] !== b[i]) return false
  return true
}

// Four slots per bucket, allocated on demand. A partial last bucket
// keeps even tiny or non-power-of-two capacity limits exact.
export class TranspositionTable {
  private buckets = new Map<number, Entry[]>()
  private limit: number
  private count: number
  private page = new Int8Array(0)
  replacements = 0
  size = 0

  constructor(limit: number) {
    this.limit = limit
    this.count = Math.ceil(limit / 4)
  }
  probe(key: number, b: Board, side: number) {
    if (!this.count) return
    const bucket = this.buckets.get((key >>> 0) % this.count)
    if (bucket) for (const e of bucket) if (matches(e, key, b, side)) return e
  }
  store(key: number, b: Board, side: number, depth: number, score: number, bound: Bound, move: Move) {
    if (!this.count) return
    const index = (key >>> 0) % this.count
    let bucket = this.buckets.get(index)
    if (!bucket) this.buckets.set(index, (bucket = []))
    let victim: Entry | undefined
    for (const e of bucket) {
      if (matches(e, key, b, side)) {
        if (depth >= e.depth) {
          e.depth = depth
          e.score = score
          e.bound = bound
          e.move = move
        }
        return
      }
      if (!victim || e.depth < victim.depth || (e.depth === victim.depth && victim.bound === 'exact'))
        victim = e
    }
    if (bucket.length < Math.min(4, this.limit - 4 * index)) {
      const offset = (this.size % 256) * 90
      if (!offset) this.page = new Int8Array(90 * Math.min(256, this.limit - this.size))
      this.page.set(b, offset)
      bucket.push({ key, side, page: this.page, offset, depth, score, bound, move })
      this.size++
    } else if (victim && depth >= victim.depth) {
      victim.page.set(b, victim.offset)
      victim.key = key
      victim.side = side
      victim.depth = depth
      victim.bound = bound
      victim.score = score
      victim.move = move
      this.replacements++
    }
  }
}
