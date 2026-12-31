import { readFileSync } from 'node:fs'
import { checked, iccs, initial, moves, phase5Weights, play, type Weights } from '../engine/index.ts'
import { archive, sources, type Labels } from './labels.ts'
import { example, fit, key, measure, probability, type Row } from './model.ts'

function samples(labels: Labels, seen: Set<string>) {
  const games = archive(labels.source)
  if (games.length !== labels.games.length) throw new Error('Missing games')
  const middle: Row[] = [],
    quiet: Row[] = []
  const losses = []
  let total = 0,
    duplicates = 0
  for (const [game, { history, offset, color, opening, result }] of games.entries()) {
    const scores = labels.games[game]
    if (scores.length !== history.length - offset) throw new Error('Incomplete analysis')
    let board = initial
    let first
    for (let i = 0; i < history.length; i++) {
      const m = history[i]
      if (i >= offset) {
        const j = i - offset,
          side = i % 2 ? -1 : 1
        const [score, best] = scores[j]
        const pv = moves(board, side).find((a) => iccs(a) === best)
        if (!Number.isSafeInteger(score) || !pv) throw new Error('Invalid teacher label')
        const after = scores[j + 1] ? -scores[j + 1][0] : undefined
        // Require a different recommendation and a persistent disadvantage
        // after the opponent's actual reply (or the game ended on that reply).
        if (
          !first &&
          result === 'loss' &&
          side === color &&
          after !== undefined &&
          best !== iccs(m) &&
          score > -300 &&
          after <= -200 &&
          score - after >= 200 &&
          (scores[j + 2]?.[0] ?? -10000) <= -150
        ) {
          first = {
            ply: i,
            side,
            before: score,
            after,
            played: iccs(m),
            best,
            reply: iccs(history[i + 1]),
            capture: !!board[m.to],
            inCheck: checked(board, side),
            pieces: board.filter(Boolean).length,
          }
        }
        total++
        const id = key(board, side)
        if (seen.has(id)) duplicates++
        else {
          seen.add(id)
          if (board.filter(Boolean).length >= 12) {
            // Teacher's 100 cp pawn corresponds roughly to our 70 point pawn.
            const row = example(board, side, probability(score * 0.7))
            middle.push(row)
            if (!board[pv.to] && !checked(board, side) && Math.abs(score) < 10000) quiet.push(row)
          }
        }
      }
      board = play(board, m)
    }
    if (result === 'loss') losses.push({ game: game + 1, opening, first: first ?? null })
  }
  return { total, duplicates, middle, quiet, losses }
}

function summarize(s: ReturnType<typeof samples>, weights: Weights) {
  const compare = (rows: Row[]) => ({
    prior: measure(rows, phase5Weights),
    candidate: measure(rows, weights),
  })
  return {
    labels: s.total,
    duplicates: s.duplicates,
    middle: compare(s.middle),
    quiet: compare(s.quiet),
  }
}

export function tune() {
  const [train, validation] = ['train', 'validation'].map((name, i) => {
    const data: Labels = JSON.parse(
      readFileSync(new URL('../benchmarks/phase6-' + name + '.json', import.meta.url), 'utf8'),
    )
    if (data.source !== sources[i]) throw new Error('Wrong archive')
    return data
  })
  if (train.teacher !== validation.teacher || train.depth !== validation.depth)
    throw new Error('Inconsistent teacher')
  const seen = new Set<string>()
  const training = samples(train, seen)
  const weights = fit(training.quiet)
  const held = samples(validation, seen)
  return {
    teacher: train.teacher,
    depth: train.depth,
    weights,
    training: summarize(training, weights),
    validation: summarize(held, weights),
    losses: held.losses,
  }
}

if (import.meta.main) console.log(JSON.stringify(tune(), null, 2))
