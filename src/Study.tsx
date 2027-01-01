import { useEffect, useRef } from 'react'
import {
  ArrowLeft,
  Copy,
  BookmarkPlus,
  LayoutGrid,
  GitBranch,
  Info,
  Lightbulb,
  RotateCcw,
  Undo2,
  FlipVertical2,
} from 'lucide-react'
import { type Game, turn } from './game.ts'
import { type Move, notation, sideName } from './engine.ts'
import { type inspectPosition } from './study.ts'

type Position = ReturnType<typeof inspectPosition>
const signed = (n: number) => (n > 0 ? '+' + n : String(n))

export function StudyPanel({
  game,
  together,
  alternatives,
  root,
  analysis,
  selected,
  hint,
  busy,
  run,
  seek,
  apply,
  timed,
  targets,
}: {
  together?: {
    last: number
    jump: (root: number) => void
    author: string
    online: boolean
    together: boolean
  }
  game: Game
  alternatives: Game[]
  root: number
  analysis: Position
  selected: boolean
  hint?: Move
  busy: boolean
  run: (action: string) => void
  seek: (n: number) => void
  apply: (m: Move) => void
  timed: boolean
  targets: boolean
}) {
  const steps = game.steps
  const count = steps.length - 1 - root
  const track = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (track.current)
      track.current.scrollLeft = Math.max(
        0,
        (track.current.querySelector<HTMLElement>(':disabled')?.offsetLeft ?? 0) - 12,
      )
  }, [count, alternatives.length])
  const move = hint ?? analysis.reply
  const result = game.result
  return (
    <>
      <section className="history panel study">
        <div className="section-head">
          <h3>
            <GitBranch />
            {together ? '共研' : '试走'} ·{' '}
            {result ? '结束' : sideName(turn(game)) + (analysis.check ? '应将' : '走')}
          </h3>
          <span className="count">
            {together
              ? together.online
                ? together.together
                  ? '同步 · ' + together.author
                  : '静候棋友'
                : '对方离线'
              : timed
                ? '实战计时中'
                : '不写入棋谱'}
          </span>
          <button className="icon" title="保存研究" aria-label="保存研究" onClick={() => run('save')}>
            <BookmarkPlus />
          </button>
          <button
            className="icon"
            aria-label="局面详情与 FEN"
            title="局面详情与 FEN"
            onClick={() => run('position')}
          >
            <Copy />
          </button>
        </div>
        <div className="study-content">
          <div className="branch" ref={track}>
            <button disabled={!count} onClick={() => seek(root)}>
              起点
            </button>
            {steps.slice(root + 1).map((step, i) => (
              <button key={i} disabled={i + 1 === count} onClick={() => seek(root + i + 1)}>
                {step.label}
              </button>
            ))}
            {alternatives.map((child) => {
              const step = child.steps.at(-1)!
              return (
                <button
                  className="variation"
                  key={child.id + '-' + step.move!.from + '-' + step.move!.to}
                  onClick={() => apply(step.move!)}
                >
                  续走 {step.label}
                </button>
              )
            })}
          </div>
          {together && (
            <div className="shared-position">
              <button disabled={!root} onClick={() => together.jump(root - 1)}>
                前一手
              </button>
              <span>实战 · {root ? root + ' 手后' : '开局'}</span>
              <button disabled={root === together.last} onClick={() => together.jump(root + 1)}>
                后一手
              </button>
            </div>
          )}
          <div className="insight" aria-live="polite">
            {together && !result
              ? '双方可落子，切换实战手数将重置变化'
              : result
                ? (result.winner ? sideName(result.winner) + '胜' : '和棋') + ' · ' + result.reason
                : selected
                  ? targets
                    ? '菱形或虚线圈表示落子后可被吃'
                    : '选择落点，或再点一次取消'
                  : busy
                    ? '正在推演…'
                    : hint
                      ? '引擎建议'
                      : analysis.description}
            {!together && !result && move && !busy && !selected && (
              <button onClick={() => apply(move)}>试走 {notation(steps.at(-1)!.board, move)}</button>
            )}
          </div>
          {!together && !result && (
            <button className="evaluation" onClick={() => run('position')}>
              红方静态分 {signed(analysis.score)}
              <span>
                <i style={{ width: 50 + 47 * Math.tanh(analysis.score / 400) + '%' }} />
              </span>
              {!selected && !busy && !hint && analysis.afterReply !== undefined && (
                <b>吃后 {signed(analysis.afterReply)}</b>
              )}
              <Info />
            </button>
          )}
        </div>
      </section>
      <div className="actions">
        <div className="tool-row panel">
          <button disabled={!count} onClick={() => seek(steps.length - 2)}>
            <Undo2 />
            退一步
          </button>
          <button disabled={!!result || busy} onClick={() => run('hint')}>
            <Lightbulb />
            {hint ? '收起' : '提示'}
          </button>
          <button disabled={!count} onClick={() => seek(root)}>
            <RotateCcw />
            回起点
          </button>
          <button onClick={() => run('flip')}>
            <FlipVertical2 />
            翻转
          </button>
        </div>
        <button className="gold new" onClick={() => run('study')}>
          <ArrowLeft />
          {together ? '退出共研' : '退出试走'}
        </button>
      </div>
    </>
  )
}

export function PositionDetails({ analysis, edit }: { analysis: Position; edit: () => void }) {
  const { evaluation: e, fen } = analysis
  const input = useRef<HTMLInputElement>(null)
  const feedback = useRef<HTMLParagraphElement>(null)
  return (
    <>
      <div className="terms">
        {Object.entries({
          子力与位置: e.base,
          将帅安全: e.safety,
          子力协同: e.coordination,
          攻势: e.threats,
          车的活动范围: e.mobility,
          合计: e.total,
        }).map(([term, n]) => (
          <div key={term}>
            {term}
            <strong>{signed(n)}</strong>
          </div>
        ))}
      </div>
      <p>
        经典评估中，正分偏红，负分偏黑。兵的基础分为
        70。静态分只看当前局面，不代表胜率。换子提示只计算同一落点上的连续吃子。
      </p>
      <h4>当前局面 · FEN</h4>
      <input ref={input} readOnly aria-label="局面 FEN" value={fen} onFocus={(e) => e.target.select()} />
      <p ref={feedback} role="status">
        只含棋子和行棋方，不含用时与棋谱。
      </p>
      <button
        className="gold"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(fen)
            feedback.current!.textContent = '已复制局面'
          } catch {
            input.current?.select()
            if (feedback.current) feedback.current.textContent = '请手动复制选中的局面'
          }
        }}
      >
        <Copy />
        复制 FEN
      </button>
      <button className="edit-entry" onClick={edit}>
        <LayoutGrid />
        从此处摆棋续弈
      </button>
    </>
  )
}
