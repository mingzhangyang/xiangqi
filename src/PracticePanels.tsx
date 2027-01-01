import { useState } from 'react'
import { Trash2, ChevronRight, RotateCcw, Target, Swords, GraduationCap } from 'lucide-react'
import { type Journal, type Task, dashboard, dayName, independent, titleOf } from './training.ts'
import { rules, openings, tactics, matches } from './course.ts'

type Props = { journal: Journal; day: number }
export type Shelf = '学堂' | '实战再练' | '题库' | '成长记录'
export function Picker({
  journal: j,
  day,
  shelf,
  start,
  remove,
}: { shelf: Shelf; start: (task: Task) => void; remove: (id: string) => void } & Props) {
  const { due } = dashboard(j, day)
  const [removing, confirm] = useState<string>()
  const groups =
    shelf === '学堂'
      ? ['行棋规则', '开局猜着', '实战赏析']
      : shelf === '题库'
        ? ['到期复习', '一步', '两步', '三步']
        : ['实战再练']
  const [tab, pick] = useState(shelf === '题库' && !due.length ? 1 : 0)
  const tasks: Task[] =
    shelf === '学堂'
      ? [rules, openings, matches][tab]
      : shelf === '题库'
        ? tab
          ? tactics.filter((t) => t.limit === tab)
          : due
        : j.cards
  return (
    <>
      {groups.length > 1 && (
        <div className="book-filters">
          {groups.map((g, i) => (
            <button key={g} aria-pressed={tab === i} onClick={() => pick(i)}>
              {g}
            </button>
          ))}
        </div>
      )}
      {shelf === '实战再练' && (
        <p>
          人机与好友对局结束后，复盘会收录你走过的关键手。也可在棋谱复盘中点「再练」自行收录。收录当天只作熟悉，次日起统计独立答题。
        </p>
      )}
      {shelf === '学堂' && (
        <p>
          {tab === 2
            ? '弈境 1.0 执红对阵 Fairy-Stockfish 14.0.1 XQ 的实战选段。先猜收官，再逐步回看。'
            : tab
              ? '弈境自编教学局面。按指定布局猜下一手，完成后可查看行棋思路。'
              : '在棋盘上完成一个小目标。点选或拖动棋子，走错可以重来。'}
        </p>
      )}
      {!tasks.length && (
        <p className="blank">{shelf === '实战再练' ? '还没有收录的局面。' : '今天没有到期的练习。'}</p>
      )}
      <div className="practice-list">
        {tasks.map((task, i) => {
          const plan = j.plan[task.id]
          const last = j.entries.find((e) => e.id === task.id)
          const label =
            task.kind === 'mate'
              ? '残局 ' + String(i + 1).padStart(2, '0') + ' · ' + task.topic
              : titleOf(task)
          if (removing === task.id)
            return (
              <div key={task.id} className="remove-review">
                <span>从练习中移除？历史记录会保留。</span>
                <button onClick={() => confirm(undefined)}>取消</button>
                <button onClick={() => remove(task.id)}>确认移除</button>
              </div>
            )
          return (
            <div key={task.id} className="practice-item">
              <button onClick={() => start(task)}>
                {task.kind === 'personal' ? (
                  <Swords />
                ) : task.kind === 'mate' ? (
                  <Target />
                ) : (
                  <GraduationCap />
                )}
                <span>
                  {label}
                  {task.kind === 'personal' && (
                    <small>
                      {dayName(task.added)} · {task.side === 1 ? '红' : '黑'}方走
                    </small>
                  )}
                </span>
                <small>
                  {last?.day === day && last.solved
                    ? '今日完成'
                    : plan
                      ? plan.due <= day
                        ? '待复习'
                        : dayName(plan.due) + ' 复习'
                      : '未练习'}
                </small>
                <ChevronRight />
              </button>
              {shelf === '实战再练' && (
                <button aria-label="移出练习" className="remove-card" onClick={() => confirm(task.id)}>
                  <Trash2 />
                </button>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

export function Growth({ journal: j, day, start }: Props & { start: (task: Task) => void }) {
  const { stats, recent, tests, priority, weak, due, recurring } = dashboard(j, day)
  const count = recent.filter(independent).length
  const max = Math.max(1, ...stats.map((s) => s.count))
  const next = due[0] ?? weak
  const topics = [...new Set(recent.map((e) => e.topic))]
  return (
    <div className="growth">
      <h4>近七日 · 每日完成题数</h4>
      <div className="week" aria-label="近七日完成记录">
        {stats.map((s) => (
          <div key={s.day} aria-current={s.day === day ? 'date' : undefined}>
            <b>{s.count}</b>
            <i style={{ height: (s.count / max) * 52 + 2 + 'px' }} />
            <small>{s.day === day ? '今天' : dayName(s.day).split('月')[1]}</small>
          </div>
        ))}
      </div>
      <h4>近 30 天 · {recent.length} 次练习</h4>
      <div className="terms">
        <div>
          独立答对<strong>{recent.length ? count + ' / ' + recent.length : '暂无记录'}</strong>
        </div>
        <div>
          使用提示<strong>{recent.reduce((n, e) => n + e.hints, 0)} 次</strong>
        </div>
        <div>
          隔日重做独立答对
          <strong>
            {tests.length ? tests.filter(independent).length + ' / ' + tests.length : '等待重测'}
          </strong>
        </div>
      </div>
      {topics.length > 0 && (
        <>
          <h4>各项独立答对</h4>
          {topics.map((topic) => {
            const entries = recent.filter((e) => e.topic === topic)
            const n = entries.filter(independent).length
            return (
              <div className="topic" key={topic}>
                <span>{topic}</span>
                <progress aria-label={topic} value={n} max={entries.length} />
                {n} / {entries.length}
              </div>
            )
          })}
        </>
      )}
      {recurring && (
        <p>
          近 30 天本人对局中，有 {recurring[1]} 处关键手涉及「{recurring[0]}」。同类局面会优先复习。
        </p>
      )}
      <p>
        {priority
          ? '「' + priority[0] + '」有 ' + priority[1] + ' 次未独立完成，值得再练。'
          : '完成练习后，可在这里查看不同题型的表现。'}
        同一道题每天只计一次。复盘收录当天的练习不计入独立答对。其余练习需首次答对且不看提示。记录仅保存在本机。
      </p>
      {next && (
        <button className="gold" onClick={() => start(next)}>
          <RotateCcw />
          {due.length ? '开始到期复习' : '再练一次'}
        </button>
      )}
    </div>
  )
}
