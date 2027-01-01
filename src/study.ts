// The study owns its timeline. Keep the prefix for repetition adjudication,
// but never time, archive, or transmit a hypothetical move.
import { makeMove, type Game } from './game.ts'
import { type Board, type Move, moves, play, checked, sideName, pieceName } from './engine.ts'
import { explainEvaluation, formatFen, staticExchange } from '../engine/index.ts'

export function startStudy(game: Game, index: number): Game {
  return {
    ...game,
    mode: 'local',
    minutes: 0,
    since: 0,
    steps: game.steps.slice(0, index + 1),
    result:
      index === game.steps.length - 1 && ['困毙', '绝杀'].includes(game.result?.reason ?? '')
        ? game.result
        : undefined,
  }
}

export function tryMove(game: Game, move: Move) {
  const next = makeMove(game, move)
  return next === game ? game : { ...next, since: 0 }
}

// A capture is possible, not necessarily profitable. Use legal replies
// rather than geometric attacks, which also include pinned pieces.
export function exposedTargets(board: Board, legal: Move[]) {
  const targets = new Set<number>()
  for (const m of legal) {
    const next = play(board, m)
    if (moves(next, -Math.sign(board[m.from]), -1, true).some((r) => r.to === m.to)) targets.add(m.to)
  }
  return targets
}

export function inspectPosition(board: Board, side: number, last?: Move) {
  const replies = moves(board, side)
  const captures = replies
    .filter((m) => board[m.to])
    .map((move) => ({ move, gain: staticExchange(board, move) }))
    .sort((a, b) => b.gain - a.gain)
  const capture = captures.find((c) => c.move.to === last?.to) ?? captures.find((c) => c.gain > 0)
  const reply = capture?.move
  const check = checked(board, side)
  const description = reply
    ? sideName(side) +
      pieceName(board[reply.from]) +
      '可吃' +
      pieceName(board[reply.to]) +
      (capture!.gain < 0 ? '，同点换子亏损' : capture!.gain === 0 ? '，同点换子持平' : '，同点换子有利')
    : check
      ? '正在被将军，有 ' + replies.length + ' 种应法'
      : last
        ? '对方无法立即吃掉刚落下的棋子'
        : '任选一子试走，可替双方连续落子'
  const evaluation = explainEvaluation(board, 1)
  const afterReply = reply ? explainEvaluation(play(board, reply), 1).total : undefined
  return {
    reply,
    afterReply,
    check,
    description,
    score: evaluation.total,
    evaluation,
    fen: formatFen(board, side),
  }
}

// A temporary variation tree, keyed by node identity so identical boards
// reached by different paths keep their own repetition history.
export type Study = { game: Game; parents: Game[]; branches: Map<Game, Game[]> }
export function openTree(game: Game, index: number): Study {
  return { game: startStudy(game, index), parents: [], branches: new Map() }
}
export const choices = (study: Study) => study.branches.get(study.game) ?? []
export function extend(study: Study, move: Move): Study {
  const alternatives = choices(study)
  const existing = alternatives.find((child) => {
    const m = child.steps.at(-1)!.move!
    return m.from === move.from && m.to === move.to
  })
  const game = existing ?? tryMove(study.game, move)
  if (game === study.game) return study
  const branches = existing
    ? study.branches
    : new Map(study.branches).set(study.game, [...alternatives, game])
  return { game, parents: [...study.parents, study.game], branches }
}
export function rewind(study: Study, index: number): Study {
  const depth = index - (study.game.steps.length - 1 - study.parents.length)
  if (!study.parents[depth]) return study
  return { ...study, game: study.parents[depth], parents: study.parents.slice(0, depth) }
}
