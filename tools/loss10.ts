import { readFileSync } from 'node:fs'
import { A, C, E, H, P, R, initial, play, x, y, type Board } from '../engine/rules.ts'
import { parseUciMove } from './uci.ts'

function features(board: Board, side: number) {
  let homeRook = 0,
    homeCannon = 0,
    homeHorse = 0,
    crossedHorse = 0,
    crossedPawn = 0,
    crossedRook = 0,
    crossedCannon = 0,
    guard = 0,
    rook = 0,
    pawn = 0,
    minor = 0
  for (let i = 0; i < board.length; i++) {
    const p = board[i] * side,
      rank = side === 1 ? 9 - y(i) : y(i)
    const flank = Math.abs(4 - x(i))
    if (p === R) {
      homeRook += Number(rank === 0 && flank === 4)
      crossedRook += Number(rank >= 5)
      rook++
    }
    if (p === H) {
      homeHorse += Number(rank === 0)
      crossedHorse += Number(rank >= 5)
      minor++
    }
    if (p === C) {
      homeCannon += Number(rank === 2 && flank === 3)
      crossedCannon += Number(rank >= 5)
      minor++
    }
    if (p === P) {
      crossedPawn += Number(rank >= 5)
      pawn++
    }
    if (p === A || p === E) guard++
  }
  return {
    homeRook,
    homeCannon,
    homeHorse,
    crossedHorse,
    crossedPawn,
    crossedRook,
    crossedCannon,
    guard,
    rook,
    pawn,
    minor,
  }
}

for (const file of process.argv.slice(2)) {
  const report = JSON.parse(readFileSync(file, 'utf8'))
  const losses = report.games.filter((g: { result: string }) => g.result === 'loss')
  const rows = []
  for (const plies of [10, 20, 30, 40, 50, 60]) {
    const sums: Record<string, number>[] = [{}, {}]
    let count = 0
    for (const g of losses) {
      const tokens: string[] = g.moves.split(' ')
      if (tokens.length < plies) continue
      let board = initial
      for (const token of tokens.slice(0, plies)) board = play(board, parseUciMove(token, false))
      count++
      for (const i of [0, 1]) {
        for (const [key, value] of Object.entries(features(board, i ? -g.color : g.color))) {
          sums[i][key] = (sums[i][key] ?? 0) + value
        }
      }
    }
    rows.push(
      { plies, count, engine: report.candidate, ...sums[0] },
      { plies, count, engine: report.reference, ...sums[1] },
    )
  }
  console.table(rows)
}
