import { type Board, type Move, formatFen, checked, play, notation, sideName } from '../engine/index.ts'
import { sideAt, type Game, modes } from './game.ts'
import { type Decision, consequence, isMate } from './review.ts'
import {
  type BaseTask,
  type Lesson,
  type Tactic,
  type Finish,
  tactics,
  lessons,
  matches,
} from './course.ts'

export type PracticeCard = BaseTask & {
  kind: 'personal'
  source: string
  round: number
  gameId: string
  added: number
  decision: Decision
  root: Board
  path: Move[]
  startSide: number
}
export type Task = Tactic | Lesson | Finish | PracticeCard
export type Event = 'hint' | 'wrong' | 'solved'
export type Entry = {
  id: string
  topic: string
  kind: Task['kind']
  day: number
  hints: number
  misses: number
  solved: boolean
  retest: boolean
  freshReview: boolean
}
export type Plan = { due: number; stage: number }
type Observation = { key: string; id: string; topic: string; day: number }
export type Journal = {
  observations: Observation[]
  cards: PracticeCard[]
  entries: Entry[]
  plan: Record<string, Plan>
}
export const emptyJournal = (): Journal => ({ observations: [], cards: [], entries: [], plan: {} })
// Use local calendar days. Adding one day also works across DST changes.
export function today(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000)
}
export function dayName(day: number) {
  const d = new Date(day * 86400000)
  return d.getUTCMonth() + 1 + '月' + d.getUTCDate() + '日'
}
export function cardFrom(
  game: Game,
  index: number,
  d: Decision,
  day: number,
  archived = false,
): PracticeCard | undefined {
  if (!d.loss || d.checkDepth !== 4 || !d.lines[1] || d.lines.some((v) => v.red === null)) return
  const side = sideAt(game, index),
    board = game.steps[index].board
  const [actual, best] = d.lines
  const after = play(board, actual.move)
  const topic =
    best.end === '绝杀' || best.end === '困毙'
      ? '一步取胜'
      : isMate(best.red!) && Math.sign(best.red!) === side
        ? '捕捉杀机'
        : checked(board, side)
          ? '应将'
          : actual.reply && after[actual.reply.to]
            ? '对手有吃子应手'
            : actual.reply && checked(play(after, actual.reply), side)
              ? '防守将军'
              : board[best.move.to]
                ? '捕捉吃子机会'
                : '局面选择'
  return {
    kind: 'personal',
    id: 'game-' + formatFen(board, side),
    side,
    board,
    topic,
    title: '再走这一手',
    prompt: sideName(side) + '走。找出比实战更有利的选择。',
    source: archived ? '棋谱库' : modes[game.mode],
    round: index + 1,
    gameId: game.id,
    added: day,
    decision: d,
    root: game.steps[0].board,
    path: game.steps.slice(1, index + 1).map((s) => s.move!),
    startSide: game.startSide ?? 1,
  }
}

export function autoCard(game: Game, index: number, d: Decision, day: number, mine: number) {
  if (!game.result || !['ai', 'room'].includes(game.mode) || mine !== sideAt(game, index)) return
  return cardFrom(game, index, d, day)
}

export function addCard(j: Journal, c: PracticeCard, fromOwnGame = false): Journal {
  // A position can recur in many games, but reloading one report is not another mistake.
  let observations = j.observations
  const key = c.gameId + ':' + c.round
  if (fromOwnGame) {
    if (observations.some((o) => o.key === key)) return j
    observations = [{ key, id: c.id, topic: c.topic, day: c.added }, ...observations].slice(0, 500)
  }
  const old = j.cards.find((old) => old.id === c.id)
  if (old && old.gameId === c.gameId && old.round === c.round && !fromOwnGame) return j
  const cards = [c, ...j.cards.filter((t) => t.id !== c.id)].slice(0, 100)
  const plan = { ...j.plan }
  if (!old && j.cards.length >= 100) delete plan[j.cards.at(-1)!.id]
  if (!old || fromOwnGame)
    plan[c.id] = { due: Math.min(plan[c.id]?.due ?? Infinity, c.added + 1), stage: 0 }
  return { ...j, observations, plan, cards }
}
export function dropCard(j: Journal, id: string): Journal {
  const plan = { ...j.plan }
  delete plan[id]
  return { ...j, plan, cards: j.cards.filter((c) => c.id !== id) }
}
export const independent = (e: Entry) => e.solved && !e.hints && !e.misses && !e.freshReview
const gaps = [1, 3, 7, 14, 30]
export function record(j: Journal, task: Task, event: Event, day: number): Journal {
  const { id, kind, topic } = task
  const prior = j.entries.find((e) => e.id === id && e.day === day)
  // One scored attempt per position per day. Repeating a success is free practice.
  if (prior?.solved) return j
  const plan = j.plan[id]
  const entry: Entry = prior
    ? { ...prior }
    : {
        id,
        kind,
        topic,
        day,
        hints: 0,
        misses: 0,
        solved: false,
        freshReview: task.kind === 'personal' && day === task.added,
        retest: j.entries.some((e) => e.id === id && e.day < day),
      }
  if (event === 'hint') entry.hints++
  else if (event === 'wrong') entry.misses++
  else entry.solved = true
  const entries = [entry, ...j.entries.filter((e) => e !== prior)].slice(0, 1500)
  // Only a successful, unaided, due-day test can lengthen the interval.
  const early = plan && day < plan.due
  const stage =
    !independent(entry) || !plan ? 0 : early ? plan.stage : Math.min(gaps.length - 1, plan.stage + 1)
  const due = independent(entry) && early ? plan.due : day + gaps[stage]
  return { ...j, entries, plan: { ...j.plan, [id]: { stage, due } } }
}
export function dashboard(j: Journal, day: number) {
  const tasks: Task[] = [...j.cards, ...tactics, ...lessons, ...matches]
  const topics = new Map<string, number>()
  for (const item of j.observations)
    if (item.day > day - 30 && item.day <= day) topics.set(item.topic, 1 + (topics.get(item.topic) ?? 0))
  const recurring = [...topics].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1])[0]
  const due = tasks
    .filter((t) => j.plan[t.id]?.due <= day)
    .sort(
      (a, b) =>
        Number(b.kind === 'personal') - Number(a.kind === 'personal') ||
        Number(b.topic === recurring?.[0]) - Number(a.topic === recurring?.[0]) ||
        j.plan[a.id].due - j.plan[b.id].due,
    )
  const old = j.entries.filter((e) => e.day < day && e.kind === 'mate').slice(0, 6)
  const wins = old.filter(independent).length
  const limit = wins >= 5 ? 3 : wins >= 2 ? 2 : 1
  const pool = tactics.filter((t) => t.limit === limit)
  const daily = pool[day % pool.length]
  const done = j.entries.filter((e) => e.day === day && e.solved)
  const recent = j.entries.filter((e) => e.day > day - 30 && e.day <= day)
  const tests = recent.filter((e) => e.retest)
  const days = Array.from({ length: 7 }, (_, i) => day - 6 + i)
  const stats = days.map((d) => ({
    day: d,
    count: recent.filter((e) => e.day === d && e.solved).length,
  }))
  const missed = new Map<string, number>()
  for (const e of recent)
    if (!independent(e) && (!e.freshReview || e.misses || e.hints))
      missed.set(e.topic, (missed.get(e.topic) ?? 0) + 1)
  const priority = [...missed].sort((a, b) => b[1] - a[1])[0]
  const weak = recent.find((e) => e.topic === priority?.[0] && !independent(e))
  return {
    daily,
    due,
    done,
    stats,
    recent,
    tests,
    priority,
    tasks,
    recurring,
    weak: j.cards.find((t) => t.topic === recurring?.[0]) ?? tasks.find((t) => t.id === weak?.id),
  }
}
export function titleOf(task: Task) {
  return task.kind === 'mate'
    ? task.limit + ' 步取胜'
    : task.kind === 'personal'
      ? task.source + ' · 第 ' + task.round + ' 手'
      : task.title
}
export function recap(t: PracticeCard) {
  const [played, best] = t.decision.lines
  const counter = consequence(t.board, played)
  return (
    '实战' +
    notation(t.board, played.move) +
    (counter ? '后，对方可走' + counter : '。') +
    '复盘推荐' +
    notation(t.board, best.move) +
    '。'
  )
}
