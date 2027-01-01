import { useState, type ReactNode } from 'react'
import { Modal } from './dialogs.tsx'
import {
  Info,
  ChartSpline,
  ArrowLeft,
  FlipVertical2,
  ChevronRight,
  ChevronLeft,
  Pause,
  Play,
  GitBranch,
  ScanSearch,
  StepBack,
} from 'lucide-react'
import { type Game, sideAt } from './game.ts'
import { ChessBoard } from './Board.tsx'
import { type Move, notation, play, sideName, checked } from './engine.ts'
import { type Decision, consequence, describeDecision, formatScore } from './review.ts'
import { type ReviewController } from './useReview.ts'

export function Desk({
  name,
  leave,
  flip,
  children,
}: {
  name: string
  leave: () => void
  flip: () => void
  children: ReactNode
}) {
  return (
    <>
      <div className="world" />
      <header className="desk-header">
        <button onClick={leave}>
          <ArrowLeft />
          返回
        </button>
        <h2>{name}</h2>
        <button onClick={flip}>
          <FlipVertical2 />
          翻转
        </button>
      </header>
      <main className="desk">{children}</main>
    </>
  )
}

export function ReportStatus({
  controller,
  total,
  open,
}: {
  controller: ReviewController
  total: number
  open?: () => void
}) {
  const { report, start, pause } = controller
  const done = report?.rows.length ?? 0
  const count = report?.rows.filter((d) => d.loss !== null).length ?? 0
  const running = report?.status === 'running'
  return (
    <div className="report-status">
      <div>
        {open ? (
          <button onClick={open}>
            <ChartSpline />
            智能复盘
            <ChevronRight />
          </button>
        ) : (
          <strong>{count} 处关键手</strong>
        )}
        <span>
          {!report
            ? '待分析'
            : report.status === 'error'
              ? '分析中断'
              : report?.status === 'done'
                ? open
                  ? count + ' 处关键手'
                  : total + ' 手已分析'
                : (running ? '分析中 ' : '已暂停 ') + done + ' / ' + total}
        </span>
        {report?.status !== 'done' && (
          <button
            className="icon"
            aria-label={running ? '暂停分析' : '继续分析'}
            onClick={running ? pause : start}
          >
            {running ? <Pause /> : <Play />}
          </button>
        )}
      </div>
      <progress value={done} max={total} aria-label="复盘进度" />
    </div>
  )
}

function Graph({
  rows,
  total,
  index,
  go,
}: {
  rows: Decision[]
  total: number
  index: number
  go: (i: number) => void
}) {
  const x = (i: number) => (total === 1 ? 150 : 5 + (290 * i) / (total - 1))
  const y = (n: number) => 50 - 43 * Math.tanh(n / 370)
  let path = '',
    pen = false
  rows.forEach(({ lines }, i) => {
    const score = lines[0].red
    if (score !== null) path += (pen ? 'L' : 'M') + x(i) + ' ' + y(score)
    pen = score !== null
  })
  return (
    <div className="eval-graph">
      <div>
        <span>红优</span>
        <span>黑优</span>
      </div>
      <section>
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden>
          <path d="M0 50H300" stroke="currentColor" strokeOpacity=".36" strokeDasharray="3 4" />
          <path
            d={path}
            stroke="var(--gold)"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            fill="none"
            strokeLinejoin="round"
          />
          <path d={'M' + x(index) + ' 0v100'} stroke="currentColor" opacity=".45" />
        </svg>
        {rows.map(
          ({ lines, loss }, i) =>
            lines[0].red !== null &&
            (loss !== null || index === i || i === rows.length - 1) && (
              <i
                key={i}
                style={{
                  left: x(i) / 3 + '%',
                  top: y(lines[0].red!) + '%',
                  background: loss ? 'var(--accent)' : 'var(--gold)',
                }}
                aria-current={index === i}
              />
            ),
        )}
      </section>
      <input
        type="range"
        min={1}
        max={total}
        value={index + 1}
        onChange={(e) => go(Number(e.target.value) - 1)}
        aria-label="选择复盘手数"
      />
    </div>
  )
}

export function ReviewDesk({
  game,
  controller,
  flip,
  numbers,
  reverse,
  leave,
  trial,
  train,
  initialIndex,
  initialChoice,
}: {
  game: Game
  controller: ReviewController
  flip: boolean
  numbers: boolean
  reverse: () => void
  leave: () => void
  train: (index: number, d: Decision) => void
  trial: (index: number, line: Move[], choice: number) => void
  initialIndex: number
  initialChoice: number
}) {
  const rows = controller.report?.rows ?? []
  const total = game.steps.length - 1
  const [index, setIndex] = useState(initialIndex)
  const [help, explain] = useState(false)
  const [choice, choose] = useState(initialChoice)
  const [preview, view] = useState(0)
  const step = game.steps[index],
    side = sideAt(game, index)
  const decision = rows[index]
  const current = decision?.lines[choice] ?? { move: game.steps[index + 1].move! }
  const line = current.reply ? [current.move, current.reply] : [current.move]
  const board = line.slice(0, preview).reduce(play, step.board)
  const next = preview % 2 ? -side : side
  const keyMoves = rows.flatMap((r, i) => (r.loss !== null ? [i] : []))
  const go = (i: number) => {
    setIndex(i)
    choose(0)
    view(0)
  }
  const keyNext = keyMoves.find((i) => i > index) ?? keyMoves[0]
  return (
    <Desk name="智能复盘" leave={leave} flip={reverse}>
      <div className="stage">
        <ChessBoard
          board={board}
          flip={flip}
          numbers={numbers}
          selected={-1}
          check={checked(board, next) ? next : 0}
          last={preview ? line[preview - 1] : step.move}
          hint={line[preview]}
          threat={!!decision?.loss && !choice && !preview}
          action={() => view((preview + 1) % (line.length + 1))}
          canPick={() => false}
          legal={[]}
        />
      </div>
      <aside className="research-panel review-desk panel">
        <ReportStatus controller={controller} total={total} />
        <div className="review-graph">
          <Graph rows={rows} total={total} index={index} go={go} />
          <div className="review-scrub">
            <button className="icon" aria-label="上一手" onClick={() => go(index - 1)} disabled={!index}>
              <ChevronLeft />
            </button>
            <strong>
              第 {index + 1} 手 · {sideName(side)}
            </strong>
            <button
              className="icon"
              aria-label="下一手"
              onClick={() => go(index + 1)}
              disabled={index === total - 1}
            >
              <ChevronRight />
            </button>
            {decision?.loss ? (
              <button
                className="train-move"
                onClick={() => train(index, decision)}
                aria-label="收录并再练这手"
              >
                再练
              </button>
            ) : null}
            <button
              disabled={
                !keyMoves.length || (keyMoves.length === 1 && keyNext === index && !choice && !preview)
              }
              onClick={() => go(keyNext)}
            >
              <ScanSearch />
              找关键手
            </button>
          </div>
        </div>
        <div className="review-middle">
          <div className="review-lines">
            {(decision?.lines ?? [current]).map((v, i) => (
              <button
                key={i}
                aria-pressed={choice === i}
                onClick={() => {
                  choose(i)
                  view(0)
                }}
              >
                <small>{['实战', '候选一', '候选二'][i]}</small>
                <strong>{notation(step.board, v.move)}</strong>
                <span>{decision ? (v.end ?? formatScore(v.red)) : '待分析'}</span>
              </button>
            ))}
          </div>
          <p className="reason" aria-live="polite">
            {decision
              ? consequence(step.board, current) + describeDecision(decision, step.board)
              : '分析到这一手时，会显示实战和候选着的比较。'}
          </p>
          <div className="review-sequence">
            <button aria-label="回到着前" disabled={!preview} onClick={() => view(0)}>
              <StepBack />
            </button>
            {line.map((m, i) => (
              <button key={i} aria-pressed={preview === i + 1} onClick={() => view(i + 1)}>
                <small>{i ? '应手' : '落子'}</small>
                {notation(line.slice(0, i).reduce(play, step.board), m)}
              </button>
            ))}
          </div>
        </div>
        <div className="review-footer">
          <button className="review-help" aria-label="复盘依据" onClick={() => explain(true)}>
            <small>
              红方分<span className="backend"> · {controller.report?.engine || '本地'} 1.0</span>
              {decision
                ? ' · ' +
                  (current.end ? '终局' : current.solved ? '残局库' : decision.checkDepth + ' 层')
                : ''}
            </small>
            <Info />
          </button>
          <button
            className="gold"
            onClick={() => trial(index, line.slice(0, Math.max(1, preview)), choice)}
          >
            <GitBranch />
            从这里试走
          </button>
        </div>
      </aside>
      {help && (
        <Modal name="复盘依据" close={() => explain(false)}>
          {decision?.loss &&
          decision.firstGap !== null &&
          Math.max(decision.firstGap, decision.loss) < 20000 ? (
            <>
              <h4>
                第 {index + 1} 手 · {sideName(side)}
              </h4>
              <p>
                同一局面下，{notation(step.board, decision.lines[1].move)}相较实战
                {notation(step.board, decision.lines[0].move)}，两轮搜索都对{sideName(side)}更有利。
              </p>
              <div className="terms">
                <div>
                  初查 · 2 层<strong>提高 {decision.firstGap} 分</strong>
                </div>
                <div>
                  复算 · 4 层<strong>提高 {decision.loss} 分</strong>
                </div>
              </div>
            </>
          ) : null}
          <h4>怎样读这条线</h4>
          <p>
            曲线记录实战每手落子后的红方分。正分红优，负分黑优。曲线两端压缩显示，空缺表示搜索未完成。兵的基础分为
            70，分值不能换算为胜率。
          </p>
          <h4>为什么标为关键手</h4>
          <p>
            引擎对所有合法着法落子后搜索 2 层，再将实战和最多两种候选复算到 4
            层。只有同一候选两次都为行棋方改善至少 70
            分，才标红。直接终局按规则判定，命中三子残局库时采用库中结论。
          </p>
          <p>
            使用弈境 1.0 {controller.report?.engine}{' '}
            经典评估。应手只展示一条可能变化，有限搜索可能漏招。点棋盘可逐步预演，进入试走可自行反驳。
          </p>
        </Modal>
      )}
    </Desk>
  )
}
