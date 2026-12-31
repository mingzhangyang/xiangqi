import { K, P, type Board, type Move, checked, hasMove, moves } from './rules.ts'
import { SearchPosition, price } from './evaluation.ts'
import { probeEndgame } from './endgame.ts'
import { exchangeScore } from './exchange.ts'

export type Limits = {
  depth?: number
  timeMs?: number
  maxNodes?: number
  tableSize?: number
  previous?: readonly string[]
  endgame?: boolean
  see?: boolean
  strategy?: boolean
  defenseMode?: 'classic' | 'checks' | 'palace'
  pvs?: boolean
  nullMove?: boolean
  lmr?: boolean
  nullMargin?: number
  lmrMargin?: number
  defenseExtension?: boolean
}
export type Analysis = {
  move: Move | undefined
  score: number | null
  depth: number
  nodes: number
  qNodes: number
  ttHits: number
  cutoffs: number
  pvsProbes: number
  pvsResearches: number
  nullProbes: number
  nullCutoffs: number
  reductions: number
  reductionResearches: number
  endgameHits: number
  seeProbes: number
  seeDemotions: number
  defenseExtensions: number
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
    pvs = level >= 2,
    nullMove = level >= 2,
    lmr = level >= 2,
    nullMargin = price[P],
    lmrMargin = price[P] * 1.5,
    endgame = level >= 2,
    see = level >= 2,
    defenseExtension = level >= 2,
    defenseMode = 'palace',
  } = limits
  if (
    !['classic', 'checks', 'palace'].includes(defenseMode) ||
    !Number.isInteger(maxDepth) ||
    maxDepth < 1 ||
    maxDepth > 64 ||
    !(timeMs >= 0) ||
    !(maxNodes >= 0) ||
    (maxNodes !== Infinity && !Number.isSafeInteger(maxNodes)) ||
    !Number.isSafeInteger(tableSize) ||
    tableSize < 0 ||
    !Number.isSafeInteger(nullMargin) ||
    nullMargin < 0 ||
    !Number.isSafeInteger(lmrMargin) ||
    lmrMargin < 0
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
  const position = new SearchPosition(board, limits.strategy)
  const b = position.board
  let nodes = 0,
    qNodes = 0,
    ttHits = 0,
    cutoffs = 0
  const stats = {
    pvsProbes: 0,
    pvsResearches: 0,
    nullProbes: 0,
    nullCutoffs: 0,
    reductions: 0,
    reductionResearches: 0,
    endgameHits: 0,
    seeProbes: 0,
    seeDemotions: 0,
    defenseExtensions: 0,
  }
  const priorities = new Int32Array(8100)
  function order(list: Move[], s: number, ply: number, best?: Move, capturesOnly = false) {
    if (list.length < 2) return list
    const scores = history[s > 0 ? 0 : 1]
    for (const m of list) {
      const key = index(m)
      if (same(m, best)) priorities[key] = 1000000
      else if (b[m.to]) {
        const victim = price[Math.abs(b[m.to])]
        const attacker = price[Math.abs(b[m.from])]
        let priority = 200000 + victim * 20 - attacker
        // A capture worth at least the attacker cannot lose material in SEE.
        // Delay losing trades but never discard them or reduce their depth.
        if (see && !capturesOnly && victim < attacker) {
          stats.seeProbes++
          if (exchangeScore(b, m, true) < 0) {
            priority -= 300000
            stats.seeDemotions++
          }
        }
        priorities[key] = priority
      } else priorities[key] = same(m, killers[ply]) ? 100000 : scores[key]
    }
    return list.sort((a, z) => priorities[index(z)] - priorities[index(a)])
  }

  // The board already contains the move. Scores and bounds still refer to its parent.
  function child(
    s: number,
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    later: boolean,
    reduce: boolean,
  ) {
    if (reduce) {
      stats.reductions++
      const reduced = -negamax(-s, depth - 2, -alpha - 1, -alpha, ply + 1)
      if (reduced <= alpha) return reduced
      stats.reductionResearches++
    }
    // A later move only needs a full window if it can improve the principal variation.
    if (pvs && later && depth > 1 && beta > alpha + 1) {
      stats.pvsProbes++
      const scout = -negamax(-s, depth - 1, -alpha - 1, -alpha, ply + 1)
      if (scout <= alpha || scout >= beta) return scout
      stats.pvsResearches++
    }
    return -negamax(-s, depth - 1, -beta, -alpha, ply + 1)
  }

  function negamax(
    s: number,
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    allowNull = true,
    extended = false,
  ): number {
    if (nodes >= maxNodes || ((nodes & 127) === 0 && performance.now() >= deadline)) throw abort
    nodes++
    if (endgame && position.pieceCount <= 3) {
      const hit = probeEndgame(b, s)
      if (hit) {
        stats.endgameHits++
        if (hit.plies === null) return 0
        return (hit.outcome === 'win' ? 1 : -1) * (mate - ply - hit.plies)
      }
    }
    const low = alpha
    // Full position + turn avoids collisions. Quiescence has a separate horizon.
    const key = depth > 0 && tableSize && !extended ? String.fromCharCode(s, ...b) : ''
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
        const v = position.score(s)
        if (v >= beta || level === 0 || depth <= -4) return v
        alpha = Math.max(alpha, v)
      }
    }
    const selective =
      depth >= 3 && beta === alpha + 1 && Math.abs(beta) < winning && (lmr || nullMove) && !checked(b, s)
    // Never pass in check, in a stalemate, or twice in succession. A synthetic
    // position may prove a cutoff but must never manufacture a mate score.
    if (
      selective &&
      nullMove &&
      allowNull &&
      position.hasNullMoveMaterial(s) &&
      position.score(s) >= beta + nullMargin
    ) {
      if (!hasMove(b, s)) return -mate + ply
      stats.nullProbes++
      const v = -negamax(-s, depth - 3, -beta, 1 - beta, ply + 1, false)
      if (v >= beta) {
        stats.nullCutoffs++
        return beta
      }
    }
    const list = order(moves(b, s, -1, quiet), s, ply, entry?.move, quiet)
    if (!list.length) return quiet ? alpha : -mate + ply
    // Extend forced replies and trapped generals at the horizon. An exposed
    // general off its back rank can be in danger even with many other moves.
    let extend = false
    if (defenseExtension && depth === 1 && !extended) {
      const king = b.indexOf(s * K)
      const exposed = s > 0 ? king < 81 : king >= 9
      extend =
        list.length === 1 ||
        (defenseMode !== 'classic' && list.length === 2 && checked(b, s)) ||
        (defenseMode === 'palace' && exposed && list.length <= 12) ||
        ((list.length <= 12 || exposed) && !list.some((m) => m.from === king))
    }
    if (extend) stats.defenseExtensions++
    let best = list[0]
    for (let i = 0; i < list.length; i++) {
      const m = list[i]
      const captured = position.make(m)
      // Reduce only quiet moves that remain below alpha by more than the safety margin.
      // Keep checks, escapes, captures, hash and killer moves at full depth.
      const reduce =
        selective &&
        lmr &&
        position.score(s) + lmrMargin < alpha &&
        i >= 4 &&
        !captured &&
        !same(m, killers[ply]) &&
        !same(m, entry?.move) &&
        !checked(b, -s)
      const v = extend
        ? -negamax(-s, 1, -beta, -alpha, ply + 1, false, true)
        : child(s, depth, alpha, beta, ply, i > 0, reduce)
      position.undo(m, captured)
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
  const solved = endgame && position.pieceCount <= 3 && !!probeEndgame(b, side)
  let move = root[0],
    score = root.length ? null : -mate
  let completed = 0,
    stopped = false
  for (let depth = 1; root.length && depth <= maxDepth; depth++) {
    let max = -Infinity,
      candidate = move
    try {
      for (const m of order(root, side, 0, move)) {
        const captured = position.make(m)
        const noise = level === 0 ? Math.random() * 140 : level === 1 ? Math.random() * 14 : 0
        const bias = solved ? 0 : noise - (previous.length && previous.includes(b.join()) ? 85 : 0)
        const v = child(side, depth, max - bias, Infinity, 0, max !== -Infinity, false) + bias
        position.undo(m, captured)
        if (v > max) {
          max = v
          candidate = m
        }
      }
      move = candidate
      score = max
      completed = depth
      if (solved || max >= winning) break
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
    ...stats,
    elapsedMs,
    nps: elapsedMs ? Math.round((nodes * 1000) / elapsedMs) : 0,
    stopped,
  }
}
