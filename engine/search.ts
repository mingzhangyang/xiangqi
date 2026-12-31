import { type Board, type Move, checked, hasMove, moves } from './rules.ts'
import { evaluate, price } from './evaluation.ts'

export type Limits = {
  depth?: number
  timeMs?: number
  maxNodes?: number
  tableSize?: number
  previous?: readonly string[]
}
export type Analysis = {
  move: Move | undefined
  score: number | null
  depth: number
  nodes: number
  qNodes: number
  ttHits: number
  cutoffs: number
  elapsedMs: number
  nps: number
  stopped: boolean
}
type Entry = {
  depth: number
  score: number
  bound: 'exact' | 'upper' | 'lower'
  move: Move
}
const mate = 100000
const winning = mate - 500
const same = (m: Move, other?: Move) => other && m.from === other.from && m.to === other.to
const index = (m: Move) => m.from * 90 + m.to

/** Deterministic when limited by depth or nodes alone. Each call starts with a cold table. */
export function analyze(board: Board, side: number, limits: Limits = {}): Analysis {
  return run(board, side, limits, 2)
}

// Preserve the app's difficulty levels and randomized play for beginners.
export function search(
  board: Board,
  side: number,
  level: number,
  previous: string[] = [],
  budget?: number,
) {
  return run(
    board,
    side,
    {
      depth: [2, 4, 7, 6][level],
      timeMs: budget ?? [120, 480, 1550, 950][level],
      previous,
    },
    level,
  ).move
}

function run(board: Board, side: number, limits: Limits, level: number): Analysis {
  const {
    depth: maxDepth = 4,
    maxNodes = Infinity,
    timeMs = Infinity,
    tableSize = 32768,
    previous = [],
  } = limits
  if (
    !Number.isInteger(maxDepth) ||
    maxDepth < 1 ||
    maxDepth > 64 ||
    !(timeMs >= 0) ||
    !(maxNodes >= 0) ||
    (maxNodes !== Infinity && !Number.isSafeInteger(maxNodes)) ||
    !Number.isSafeInteger(tableSize) ||
    tableSize < 0
  )
    throw new RangeError('Invalid search limits')
  if (board.length !== 90 || Math.abs(side) !== 1) throw new RangeError('Invalid position')
  const start = performance.now(),
    deadline = start + timeMs
  const abort = Symbol()
  const table = new Map<string, Entry>()
  const killers: Move[] = []
  const history = [new Int32Array(8100), new Int32Array(8100)]
  // Abort can unwind any ply. Only the private board is modified.
  const b = board.slice()
  let nodes = 0,
    qNodes = 0,
    ttHits = 0,
    cutoffs = 0
  const priorities = new Int32Array(8100)
  function order(list: Move[], s: number, ply: number, best?: Move) {
    if (list.length < 2) return list
    const scores = history[s > 0 ? 0 : 1]
    for (const m of list) {
      priorities[index(m)] = same(m, best)
        ? 1000000
        : b[m.to]
          ? 200000 + price[Math.abs(b[m.to])] * 20 - price[Math.abs(b[m.from])]
          : same(m, killers[ply])
            ? 100000
            : scores[index(m)]
    }
    return list.sort((a, z) => priorities[index(z)] - priorities[index(a)])
  }

  function negamax(s: number, depth: number, alpha: number, beta: number, ply: number): number {
    if (nodes >= maxNodes || ((nodes & 127) === 0 && performance.now() >= deadline)) throw abort
    nodes++
    const low = alpha
    // Full position + turn avoids collisions. Quiescence has a separate horizon.
    const key = depth > 0 && tableSize ? String.fromCharCode(s, ...b) : ''
    const entry = key ? table.get(key) : undefined
    if (entry && entry.depth >= depth) {
      ttHits++
      // Mate distances in the table are relative to the position, not the root.
      const v = entry.score - (Math.abs(entry.score) >= winning ? Math.sign(entry.score) * ply : 0)
      if (entry.bound === 'exact' || (entry.bound === 'lower' ? v >= beta : v <= alpha)) return v
    }
    const quiet = depth <= 0 && !checked(b, s)
    if (depth <= 0) {
      qNodes++
      if (quiet || depth <= -4) {
        if (!hasMove(b, s)) return -mate + ply
        const v = evaluate(b, s)
        if (v >= beta || level === 0 || depth <= -4) return v
        alpha = Math.max(alpha, v)
      }
    }
    const list = order(moves(b, s, -1, quiet), s, ply, entry?.move)
    if (!list.length) return quiet ? alpha : -mate + ply
    let best = list[0]
    for (const m of list) {
      const captured = b[m.to]
      b[m.to] = b[m.from]
      b[m.from] = 0
      const v = -negamax(-s, depth - 1, -beta, -alpha, ply + 1)
      b[m.from] = b[m.to]
      b[m.to] = captured
      if (v > alpha) {
        alpha = v
        best = m
      }
      if (v >= beta) {
        cutoffs++
        if (!captured && depth > 0) {
          killers[ply] = m
          const scores = history[s > 0 ? 0 : 1]
          scores[index(m)] = Math.min(99999, scores[index(m)] + depth * depth)
        }
        break
      }
    }
    if (key && (entry || table.size < tableSize) && (!entry || depth >= entry.depth)) {
      table.set(key, {
        depth,
        score: alpha + (Math.abs(alpha) >= winning ? Math.sign(alpha) * ply : 0),
        bound: alpha >= beta ? 'lower' : alpha <= low ? 'upper' : 'exact',
        move: best,
      })
    }
    return alpha
  }

  const root = moves(b, side)
  let move = root[0],
    score = root.length ? null : -mate
  let completed = 0,
    stopped = false
  for (let depth = 1; root.length && depth <= maxDepth; depth++) {
    let max = -Infinity,
      candidate = move
    try {
      for (const m of order(root, side, 0, move)) {
        const captured = b[m.to]
        b[m.to] = b[m.from]
        b[m.from] = 0
        const noise = level === 0 ? Math.random() * 140 : level === 1 ? Math.random() * 14 : 0
        const bias = noise - (previous.length && previous.includes(b.join()) ? 85 : 0)
        const v = -negamax(-side, depth - 1, -Infinity, -max + bias, 1) + bias
        b[m.from] = b[m.to]
        b[m.to] = captured
        if (v > max) {
          max = v
          candidate = m
        }
      }
      move = candidate
      score = max
      completed = depth
      if (max >= winning) break
    } catch (e) {
      if (e !== abort) throw e
      stopped = true
      break
    }
  }
  const elapsedMs = performance.now() - start
  return {
    move,
    score,
    depth: completed,
    nodes,
    qNodes,
    ttHits,
    cutoffs,
    elapsedMs,
    nps: elapsedMs ? Math.round((nodes * 1000) / elapsedMs) : 0,
    stopped,
  }
}
