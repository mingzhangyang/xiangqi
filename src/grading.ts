import {
  type Move,
  type Board,
  play,
  moves,
  notation,
  checked,
  defense,
  solve,
} from '../engine/index.ts'
import { type Task, type PracticeCard, recap } from './training.ts'
import { create, defaults, makeMove } from './game.ts'
import { type Search, consequence, compareMoves, formatScore } from './review.ts'

export type Request = { task: Task; board: Board; remaining: number; move?: Move }
export type Verdict = { result: 'pass' | 'continue' | 'miss' | 'unknown'; note: string; reply?: Move }
const same = (a: Move, b: Move) => a.from === b.from && a.to === b.to

export function hintFor({ task, board, remaining }: Request) {
  if (task.kind === 'personal') return task.decision.lines[1].move
  if (task.kind === 'match') return task.line.at(-1)
  if (task.kind === 'mate') return solve(board, remaining)
  return task.answers[0]
}

function checkPersonal(t: PracticeCard, m: Move, search: Search): Verdict {
  const [actual, best] = t.decision.lines
  const known = t.decision.lines.find((v) => same(v.move, m))
  let line = known
  if (!line) {
    // Replay the actual prefix, preserving repetition history for an unlisted answer.
    const root = create({ ...defaults, minutes: 0, mode: 'local' }, { board: t.root, side: t.startSide })
    const game = t.path.reduce((g, step) => makeMove(g, step, 0), root)
    if (game.steps.length !== t.path.length + 1 || game.steps.at(-1)!.board.join() !== t.board.join())
      throw Error('局面历史不匹配')
    const result = compareMoves(game, t.path.length, m, search)
    if (result.checkDepth === 4 || result.lines[0].end || result.lines[0].solved) line = result.lines[0]
  }
  if (!line || line.red === null)
    return { result: 'unknown', note: '复算未完成，这次不计入记录。请重试。' }
  const gain = (line.red - actual.red!) * t.side
  const close = (best.red! - line.red) * t.side <= 30
  const pass = close && gain >= 70
  const detail = consequence(t.board, line)
  const score = '红方分 ' + formatScore(line.red) + '。'
  return {
    result: pass ? 'pass' : 'miss',
    reply: line.reply,
    note: pass
      ? (same(best.move, m) ? '与复盘首选一致。' : '另一种可行选择。') + recap(t)
      : (same(actual.move, m) ? '这正是实战的选择。' : score) + (detail || '再比较一下其他走法。'),
  }
}

export function grade({ task, board, remaining, move: m }: Request, search: Search): Verdict {
  if (!m || !moves(board, task.side, m.from).some((r) => same(r, m))) throw Error('非法着法')
  if (task.kind === 'personal') return checkPersonal(task, m, search)
  if (task.kind === 'match') {
    const after = play(board, m)
    const reply = moves(after, 1)[0]
    if (reply)
      return {
        result: 'miss',
        reply,
        note: '红方仍可走' + notation(after, reply) + '，再找找其他杀法。',
      }
    return {
      result: 'pass',
      note:
        (same(task.line.at(-1)!, m) ? '与实战一致。' : '你找到了另一种胜法。') +
        '实战最后一手是' +
        notation(board, task.line.at(-1)!) +
        '。',
    }
  }
  if (task.kind !== 'mate') {
    return task.answers.some((a) => same(a, m))
      ? { result: 'pass', note: task.explain }
      : {
          result: 'miss',
          note:
            task.kind === 'rule'
              ? '这步合法，但还没有完成目标。' + task.prompt
              : '这步可走，试试题目要求的布局。',
        }
  }
  const next = play(board, m)
  // Search every defense, including quiet moves. A puzzle can have many solutions.
  // When the attempted move can be refuted by taking that piece, show why.
  const replies = moves(next, -1)
  const refutation =
    replies.find((r) => r.to === m.to && !solve(play(next, r), remaining - 1)) ??
    defense(next, remaining - 1)
  if (refutation)
    return {
      result: 'miss',
      reply: refutation,
      note: '黑方可走' + notation(next, refutation) + '，这条变化无法在限定步数内取胜。',
    }
  const reply = replies[0]
  if (!reply)
    return {
      result: 'pass',
      note: checked(next, -1)
        ? '将死。黑将被将军，黑方没有合法应手。'
        : '困毙。黑将没有被将军，但黑方已经无棋可走。',
    }
  return { result: 'continue', reply, note: '黑方应以' + notation(next, reply) + '。请继续进攻。' }
}
