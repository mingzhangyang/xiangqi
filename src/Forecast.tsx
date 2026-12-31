import { Sparkles, X, CornerUpLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  type Board,
  type Move,
  play,
  notation,
  checked,
  moves,
  pieceName,
  H,
  P,
  C,
  R,
  x,
  y,
  sideName,
} from './engine.ts'

function explain(b: Board, m: Move) {
  const p = b[m.from],
    s = Math.sign(p)
  const name = pieceName(p),
    victim = b[m.to],
    next = play(b, m)
  const replies = moves(next, -s)
  const check = checked(next, -s)
  if (!replies.length) return check ? '将死，对方没有合法应将手段。' : '困毙，对方已无合法着法。'
  if (check) return '将军，对方有 ' + replies.length + ' 种合法应法。'
  if (victim)
    return (
      name +
      '吃' +
      pieceName(victim) +
      (replies.some((v) => v.to === m.to) ? '，注意对方可以回吃。' : '，对方无法立即回吃。')
    )
  if (checked(b, s)) return '解除将军，保住己方' + (s > 0 ? '帅' : '将') + '。'
  const threats = moves(next, s, m.to, true).filter(
    (v) => !moves(b, s, m.from, true).some((t) => v.to === t.to),
  )
  if (Math.abs(p) === C && x(m.to) === 4 && y(m.from) === y(m.to)) return '架起中炮，向对方中路施压。'
  if (threats.length)
    return (
      name + '瞄准对方的' + [...new Set(threats.map((t) => pieceName(next[t.to])))].join('、') + '。'
    )
  if (Math.abs(p) === H && [0, 9].includes(y(m.from))) return '跃马出阵，给底线的车让路。'
  if (Math.abs(p) === P)
    return y(m.to) < 5 === (s === 1) ? '过河后可以横走，控制相邻路口。' : '向前挺进，争取河口空间。'
  if (Math.abs(p) === R) return '调整车的位置，控制横线与纵线。'
  return '调整' + name + '的位置，为后续攻守布子。'
}
export function Forecast({
  line,
  board,
  preview,
  view,
  close,
}: {
  line: Move[]
  board: Board
  preview: number
  view: (n: number) => void
  close: () => void
}) {
  const at = Math.max(preview - 1, 0),
    before = line.slice(0, at).reduce(play, board)
  const color = sideName(Math.sign(before[line[at].from]))
  return (
    <section className="panel history forecast">
      <div className="section-head">
        <h3>
          <Sparkles />
          AI 推演
        </h3>
        <span className="count">{preview ? '预演 · 第 ' + preview + ' 手' : '点击着法预演'}</span>
        <button className="icon" aria-label="关闭推演" onClick={close}>
          <X />
        </button>
      </div>
      <div className="plan">
        <div>
          {line.map((m, i) => (
            <button
              key={i}
              className={preview === i + 1 ? 'on' : ''}
              onClick={() => view(preview === i + 1 ? 0 : i + 1)}
            >
              <small>{['建议', '可能应招', '后续'][i]}</small>
              {notation(line.slice(0, i).reduce(play, board), m)}
            </button>
          ))}
        </div>
        <p>
          {color}
          {explain(before, line[at])}
        </p>
      </div>
      <div className="replay">
        <button aria-label="预演上一步" disabled={!preview} onClick={() => view(preview - 1)}>
          <ChevronLeft />
        </button>
        <button className="restore" onClick={close}>
          <CornerUpLeft />
          返回原局面
        </button>
        <button
          aria-label="预演下一步"
          disabled={preview === line.length}
          onClick={() => view(preview + 1)}
        >
          <ChevronRight />
        </button>
      </div>
    </section>
  )
}
