import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  RotateCcw,
  FlipVertical2,
  Lightbulb,
  BookOpen,
  LibraryBig,
  ChartNoAxesColumn,
  Swords,
  ChevronRight,
  Target,
  Check,
  ArrowRight,
  ScanEye,
} from 'lucide-react'
import { ChessBoard } from './Board.tsx'
import { Modal } from './dialogs.tsx'
import { Picker, Growth, type Shelf } from './PracticePanels.tsx'
import { createEngineWorker } from './engineClient.ts'
import { type TrainingStore } from './useJournal.ts'
import { type Move, checked, moves, notation, play, pieceName, sideName } from './engine.ts'
import { type Verdict, type Request } from './grading.ts'
import {
  today,
  dayName,
  dashboard,
  record,
  dropCard,
  independent,
  type Task,
  titleOf,
} from './training.ts'
import { openingMoves, lessons, tactics, matches } from './course.ts'
import { sound } from './util.ts'

type Props = {
  store: TrainingStore
  openId: string
  exit: () => void
  puzzles: () => void
  prefs: Record<string, boolean>
  timed: boolean
}
export function Training(props: Props) {
  const { store, openId } = props
  const [day, setDay] = useState(today)
  const { daily, due, tasks } = dashboard(store.journal, day)
  const [task, choose] = useState(() => tasks.find((t) => t.id === openId) ?? due[0] ?? daily)
  const [version, refresh] = useState(0)
  const [shelf, open] = useState<Shelf>()
  useEffect(() => {
    const tick = () => setDay(today())
    const timer = setInterval(tick, 30000)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [])
  function start(t: Task) {
    open(undefined)
    choose(t)
    refresh((v) => v + 1)
  }
  function next() {
    const list: Task[] =
      task.kind === 'match'
        ? matches
        : task.kind === 'opening' || task.kind === 'rule'
          ? lessons
          : tactics
    const i = list.findIndex((t) => t.id === task.id)
    const pending = due.find((t) => t.id !== task.id)
    const practice = task.kind === 'personal' || task.kind === 'mate'
    start((practice && pending) || list[(i + 1) % list.length])
  }
  return (
    <>
      <Exercise
        key={task.id + '-' + version}
        {...props}
        day={day}
        task={task}
        open={open}
        next={next}
        restart={() => start(task)}
        daily={() => start(daily)}
      />
      {shelf && (
        <Modal name={shelf} close={() => open(undefined)}>
          {shelf === '成长记录' ? (
            <Growth day={day} journal={store.journal} start={start} />
          ) : (
            <Picker
              day={day}
              journal={store.journal}
              shelf={shelf}
              start={start}
              remove={(id) => {
                store.update((j) => dropCard(j, id))
                if (task.id === id) start(daily)
              }}
            />
          )}
        </Modal>
      )}
    </>
  )
}

function Exercise({
  store,
  task,
  day,
  exit,
  puzzles,
  prefs,
  timed,
  open,
  next,
  restart,
  daily,
}: Props & {
  task: Task
  day: number
  open: (s: Shelf) => void
  next: () => void
  restart: () => void
  daily: () => void
}) {
  const { journal, update, warning } = store
  const summary = dashboard(journal, day)
  const side = task.side
  const [flip, reverse] = useState(side === -1)
  const [line, append] = useState<Move[]>([])
  const [selected, select] = useState(-1)
  const [answer, reveal] = useState<Move>()
  const [request, ask] = useState<Request>()
  const [verdict, judge] = useState<Verdict>()
  const [note, say] = useState('')
  const [response, respond] = useState(false)
  const [tip, showTip] = useState(false)
  const remaining = task.kind === 'mate' ? task.limit - Math.floor(line.length / 2) : 1
  const reply = verdict?.reply
  const [frame, view] = useState<number>()
  const watching = task.kind === 'match' && frame !== undefined
  const preview = watching ? task.line.slice(0, frame) : response && reply ? [...line, reply] : line
  const board = preview.reduce(play, watching ? task.root : task.board)
  const turn = preview.length % 2 ? -side : side
  const pass = verdict?.result === 'pass'
  const miss = verdict?.result === 'miss'
  const busy = !!request || verdict?.result === 'continue'
  const canMove = !pass && !miss && !busy
  const legal = selected >= 0 && canMove ? moves(board, side, selected) : []
  const current = journal.entries.find((e) => e.id === task.id && e.day === day)
  const due = journal.plan[task.id]?.due
  const isDaily = summary.daily.id === task.id
  const heading = task.kind === 'mate' ? (pass ? task.title : task.limit + ' 步取胜') : task.title
  const label =
    task.kind === 'personal'
      ? titleOf(task)
      : task.kind === 'mate'
        ? isDaily
          ? '每日一题'
          : '残局练习'
        : task.topic

  useEffect(() => {
    if (!request) return
    const fail = () => {
      ask(undefined)
      say('分析未完成，请重试。此次不计入记录。')
    }
    let w: Worker
    try {
      w = createEngineWorker()
    } catch {
      fail()
      return
    }
    w.onerror = fail
    w.onmessage = ({ data }) => {
      if (data.error) return fail()
      ask(undefined)
      if (!request.move) {
        if (!data.hint) return fail()
        reveal(data.hint)
        select(data.hint.from)
        say('先看看这枚' + pieceName(board[data.hint.from]) + '的落点。')
        update((j) => record(j, task, 'hint', today()))
        return
      }
      const v: Verdict = data.verdict
      if (!v || v.result === 'unknown') {
        say(v?.note || '暂时无法验证，请重试。')
        return
      }
      select(-1)
      reveal(undefined)
      showTip(false)
      say('')
      judge(v)
      append([...line, request.move])
      if (prefs.sound) sound(!!board[request.move.to])
      if (prefs.haptic) navigator.vibrate?.(12)
      if (v.result !== 'continue')
        update((j) => record(j, task, v.result === 'pass' ? 'solved' : 'wrong', today()))
    }
    w.postMessage({ drill: request, engine: task.kind === 'personal' && request.move ? 'wasm' : 'ts' })
    return () => w.terminate()
  }, [request])
  useEffect(() => {
    if (verdict?.result !== 'continue' || !reply) return
    const timer = setTimeout(
      () => {
        if (prefs.sound) sound(!!board[reply.to])
        append([...line, reply])
        say(verdict.note)
        judge(undefined)
      },
      prefs.motion ? 550 : 100,
    )
    return () => clearTimeout(timer)
  }, [verdict])
  function action(i: number) {
    if (!canMove) return
    if (i < 0 || selected === i) {
      select(-1)
      return
    }
    if (board[i] * side > 0) {
      if (prefs.sound) sound(false, true)
      select(i)
      say('')
      return
    }
    if (selected < 0) {
      say('请先选择' + sideName(side) + '棋子。')
      return
    }
    const move = legal.find((m) => m.to === i)
    if (!move) {
      say(
        task.kind === 'rule'
          ? task.explain
          : checked(play(board, { from: selected, to: i }), side)
            ? '这一步会使将帅不安全。'
            : '这枚棋子不能走到这里。',
      )
      return
    }
    ask({ task, board, remaining, move })
  }
  function hint() {
    if (answer) {
      showTip(true)
      select(-1)
      say('参考走法 · ' + notation(board, answer))
      update((j) => record(j, task, 'hint', today()))
    } else ask({ task, board, remaining })
  }
  const track = summary.done.length
  const status = pass
    ? current && independent(current)
      ? '独立完成'
      : '练习完成'
    : miss
      ? '再想一想'
      : request
        ? '正在验证…'
        : sideName(side) + '走'
  const detail = verdict?.note || note || task.prompt
  return (
    <main className="practice-main">
      <div className="stage">
        <ChessBoard
          key={task.id}
          board={board}
          numbers={prefs.numbers}
          flip={flip}
          selected={selected}
          check={checked(board, turn) ? turn : 0}
          last={preview.at(-1)}
          action={action}
          hint={tip ? answer : !response && verdict?.result !== 'continue' ? reply : undefined}
          threat={miss}
          canPick={(i) => canMove && board[i] * side > 0}
          legal={prefs.targets || task.kind === 'rule' ? legal : []}
        />
      </div>
      <aside className="panel training">
        <div className="practice-head">
          <button onClick={exit} aria-label="退出修习">
            <ArrowLeft />
          </button>
          <button className="date" onClick={daily} aria-label="回到每日一题">
            {dayName(day)} · 今日修习
          </button>
          <button onClick={() => reverse(!flip)} aria-label="翻转">
            <FlipVertical2 />
          </button>
        </div>
        <section className="practice-body">
          <div className="practice-title" data-kind={task.kind}>
            <small>{label}</small>
            <h2>{heading}</h2>
          </div>
          <div className="practice-status">
            <strong className={miss ? 'miss' : ''}>
              {pass ? <Check /> : <i className={side === 1 ? 'vermillion' : ''} />}
              {status}
            </strong>
            <span>
              {pass && due
                ? '下次复习 · ' + dayName(due)
                : task.kind === 'mate' && task.limit > 1
                  ? '余 ' + Math.max(0, remaining) + ' 步'
                  : task.kind === 'personal'
                    ? '实战再练'
                    : current?.solved
                      ? '今日已完成'
                      : '今日完成 ' + track + ' 题'}
            </span>
          </div>
          <p role="status">
            {watching
              ? frame
                ? notation(task.line.slice(0, frame - 1).reduce(play, task.root), task.line[frame - 1]) +
                  '。' +
                  task.notes[frame - 1]
                : '最后五手 · 黑方先走。'
              : detail}
          </p>
          {task.kind === 'match' && (
            <small className="preceding">弈境 1.0 对 Fairy-Stockfish · 第 {task.number} 局</small>
          )}
          {watching && (
            <div className="watch-bar">
              <button onClick={() => view(frame - 1)} disabled={!frame}>
                <ArrowLeft />
                上一手
              </button>
              <span>{frame} / 5</span>
              <button onClick={() => view(frame + 1)} disabled={frame === 5}>
                下一手
                <ArrowRight />
              </button>
            </div>
          )}
          {task.kind === 'opening' && (
            <small className="preceding">
              {openingMoves(task).join(' · ') || '初始局面'} · 弈境教学谱
            </small>
          )}
          {task.kind === 'personal' && !verdict && (
            <small className="preceding">
              {task.added === day ? '今日先熟悉，明天再独立作答。' : '复盘练习 · 支持其他有效走法'}
            </small>
          )}
          <div className="practice-controls">
            {pass && task.kind === 'match' ? (
              <button onClick={() => view(watching ? undefined : 0)}>
                <ScanEye />
                {watching ? '收起' : '回看五手'}
              </button>
            ) : reply && (pass || miss) ? (
              <button onClick={() => respond(!response)}>
                <ScanEye />
                {response ? '收回应手' : '看应手'}
              </button>
            ) : (
              <button disabled={!!request} onClick={restart}>
                <RotateCcw />
                重来
              </button>
            )}
            {pass ? (
              <button className="gold" onClick={next}>
                下一题
                <ArrowRight />
              </button>
            ) : miss ? (
              <button className="gold" onClick={restart}>
                <RotateCcw />
                再试一次
              </button>
            ) : (
              <button className="gold" disabled={!!busy || tip} onClick={hint}>
                <Lightbulb />
                {answer ? (tip ? '已显示走法' : '查看走法') : '提示选子'}
              </button>
            )}
          </div>
        </section>
        <section className="practice-links">
          <button aria-label="实战再练" onClick={() => open('实战再练')}>
            <Swords />
            实战再练<span>{journal.cards.length ? journal.cards.length + ' 题' : '从复盘收录'}</span>
            <ChevronRight />
          </button>
          <button aria-label="残局挑战" onClick={puzzles}>
            <Target />
            残局挑战<span>限步取胜</span>
            <ChevronRight />
          </button>
        </section>
        <div className="practice-nav">
          <button aria-label="题库" onClick={() => open('题库')}>
            <LibraryBig />
            题库{summary.due.length > 0 && <b>{summary.due.length}</b>}
          </button>
          <button onClick={() => open('学堂')}>
            <BookOpen />
            学堂
          </button>
          <button onClick={() => open('成长记录')}>
            <ChartNoAxesColumn />
            成长记录
          </button>
        </div>
        {(warning || timed) && (
          <small className="notice" role="status">
            {warning || '实战仍在计时'}
          </small>
        )}
      </aside>
    </main>
  )
}
