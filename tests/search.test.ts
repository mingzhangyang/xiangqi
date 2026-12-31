import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyze,
  checked,
  evaluate,
  hasMove,
  iccs,
  initial,
  moves,
  opening,
  parseFen,
  play,
  search,
  H,
  K,
  P,
} from '../engine/index.ts'
import { line, positions } from '../tools/positions.ts'
import { tactics } from '../tools/tactics.ts'

test('FEN board orientation, piece aliases and ICCS', () => {
  const fen = 'rheakaehr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR b - - 0 1'
  assert.deepEqual(parseFen(fen), { board: initial, side: -1 })
  assert.equal(iccs({ from: 70, to: 67 }), 'h2e2')
  for (const invalid of [
    '9 w',
    fen.replace(' b ', ' x '),
    fen.replace('9', '8'),
    fen.replace('k', 'x'),
    fen.replace('k', '1'),
  ])
    assert.throws(() => parseFen(invalid))
})

test('opening uses only positions before the current one', () => {
  const first = opening(initial, 1, [])
  assert.ok(first)
  assert.ok(opening(play(initial, first), -1, [initial.join()]))
  assert.equal(opening(initial, 1, [initial.join()]), undefined)
})

test('static evaluation respects color rotation, perspective and blocked horse legs', () => {
  for (const { board, side } of positions) {
    const score = evaluate(board, side)
    assert.equal(score + evaluate(board, -side), 0)
    assert.equal(
      score,
      evaluate(
        board
          .slice()
          .reverse()
          .map((p) => -p),
        -side,
      ),
    )
    assert.equal(hasMove(board, side), moves(board, side).length > 0)
    assert.deepEqual(
      moves(board, side, -1, true),
      moves(board, side).filter((m) => board[m.to]),
    )
  }
  const b = Array(90).fill(0)
  b[4] = -K
  b[84] = K
  b[39] = H
  b[38] = P
  const blocked = evaluate(b, 1)
  b[38] = 0
  b[42] = P // Symmetric pawn square, clear of the horse.
  assert.ok(evaluate(b, 1) > blocked)
})

test('a single ply sees stalemate and terminal positions have no move', () => {
  const { board } = parseFen('4k4/8R/9/9/9/9/9/9/9/3K5 w')
  const a = analyze(board, 1, { depth: 1 })
  assert.ok(a.move)
  assert.equal(a.score, 99999)
  const terminal = play(board, a.move)
  assert.equal(checked(terminal, -1), false)
  assert.equal(hasMove(terminal, -1), false)
  assert.equal(analyze(terminal, -1).score, -100000)
  assert.equal(search(terminal, -1, 2), undefined)
  const mate = parseFen('4k3R/R8/9/9/9/9/9/9/9/3K5 b').board
  assert.equal(checked(mate, -1), true)
  assert.equal(analyze(mate, -1).move, undefined)
})

test('interrupted search publishes only the last completed iteration', () => {
  const b = initial.slice()
  const full = analyze(b, 1, { depth: 2 })
  const limited = analyze(b, 1, { depth: 6, maxNodes: full.nodes + 30 })
  assert.equal(limited.stopped, true)
  assert.equal(limited.nodes, full.nodes + 30)
  assert.equal(limited.depth, 2)
  assert.deepEqual(limited.move, full.move)
  assert.equal(limited.score, full.score)
  for (const limits of [{ timeMs: 0 }, { maxNodes: 0 }]) {
    const fallback = analyze(b, 1, limits)
    assert.equal(fallback.nodes, 0)
    assert.equal(fallback.depth, 0)
    assert.equal(fallback.score, null)
    assert.ok(moves(initial, 1).some((m) => m.from === fallback.move?.from && m.to === fallback.move.to))
  }
  assert.deepEqual(b, initial)
  for (const bad of [{ depth: 0 }, { depth: 1.2 }, { maxNodes: -1 }, { timeMs: NaN }, { tableSize: -1 }])
    assert.throws(() => analyze(b, 1, bad), RangeError)
})

test('transpositions preserve the score and reduce work from the initial position', () => {
  const cold = analyze(initial, 1, { depth: 4, tableSize: 0 })
  const cached = analyze(initial, 1, { depth: 4 })
  assert.equal(cold.ttHits, 0)
  assert.ok(cached.ttHits > 0 && cached.nodes < cold.nodes)
  assert.deepEqual(cached.move, cold.move)
  assert.equal(cached.score, cold.score)
  assert.equal(analyze(initial, 1, { depth: 4 }).nodes, cached.nodes)
})

test('normal search finds forced wins for both colors against all replies', () => {
  const results = tactics()
  assert.equal(results.length, 18)
  for (const r of results) {
    assert.ok(r.passed, r.title + ' ' + r.side)
    assert.equal(r.score, 100000 - (2 * r.limit - 1))
  }
})

test('PVS searches improving moves again and preserves full-window scores', () => {
  let probes = 0,
    researches = 0
  for (const { board, side } of positions) {
    const limits = { depth: 4, nullMove: false, lmr: false }
    const reference = analyze(board, side, { ...limits, pvs: false })
    const pvs = analyze(board, side, limits)
    assert.equal(reference.pvsProbes, 0)
    assert.equal(pvs.nullProbes, 0)
    assert.equal(pvs.reductions, 0)
    assert.equal(pvs.score, reference.score)
    assert.deepEqual(pvs.move, reference.move)
    probes += pvs.pvsProbes
    researches += pvs.pvsResearches
  }
  assert.ok(probes > researches && researches > 0)
})

test('selective search saves nodes in the opening and skips null moves with sparse material', () => {
  // Pin the original search tree here. The new evaluator visits different
  // cutoffs, which are covered separately in strategy.test.ts.
  const limits = {
    depth: 5,
    strategy: false,
    see: false,
    endgame: false,
    defenseMode: 'classic' as const,
  }
  const reference = analyze(initial, 1, { ...limits, nullMove: false, lmr: false })
  const result = analyze(initial, 1, limits)
  assert.ok(result.nullProbes >= result.nullCutoffs && result.nullCutoffs > 0)
  assert.ok(result.reductions > 0)
  assert.ok(result.nodes < reference.nodes)
  assert.equal(result.score, reference.score)
  assert.deepEqual(result.move, reference.move)
  const { board, side } = parseFen('4k4/9/9/9/4p4/9/R8/9/9/3K5 w')
  const endgame = analyze(board, side, { depth: 5 })
  assert.ok(endgame.pvsProbes > 0)
  assert.equal(endgame.nullProbes, 0)
})

test('a promising reduced move triggers a full-depth retry in the flying elephant game', () => {
  // Game 6 against 7688e76 after Black's tenth move.
  const { board, side } = line(
    'c0e2 h7e7 b0c2 h9g7 a0b0 i9h9 h0g2 g6g5 b2b9 a9b9 i0i2 g7f5 h2h0 f5g3 i2i0 h9h2 c2e1 b7b2 i3i4 e7i7',
  )
  const limits = {
    depth: 5,
    strategy: false,
    see: false,
    endgame: false,
    defenseMode: 'classic' as const,
  }
  const reference = analyze(board, side, { ...limits, lmr: false })
  const reduced = analyze(board, side, limits)
  assert.equal(reference.reductions, 0)
  assert.ok(reduced.reductionResearches > 0)
  assert.equal(reduced.score, reference.score)
  assert.deepEqual(reduced.move, reference.move)
})
