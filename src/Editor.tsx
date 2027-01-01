import { useState, useRef } from 'react'
import { RotateCcw, Eraser, Undo2, Move, Copy, Check, ClipboardPaste, Trash2 } from 'lucide-react'
import { Desk } from './ReviewDesk.tsx'
import { ChessBoard } from './Board.tsx'
import {
  initial,
  checked,
  glyph,
  pieceName,
  sideName,
  play,
  parseFen,
  formatFen,
} from '../engine/index.ts'
import { validatePosition, type Position } from './position.ts'
import { levels, defaults, type Options } from './game.ts'

export function Editor({
  origin,
  flip,
  numbers,
  reverse,
  leave,
  start,
  active,
}: {
  origin: Position
  flip: boolean
  numbers: boolean
  reverse: () => void
  leave: () => void
  start: (o: Options, pos: Position) => void
  active: boolean
}) {
  const [history, record] = useState([origin])
  const pos = history.at(-1)!
  const { board, side } = pos
  const [tool, pick] = useState<number | null>(null)
  const [source, select] = useState(-1)
  const [mine, as] = useState(side)
  const [level, setLevel] = useState(1)
  const [showFen, toggleFen] = useState(false)
  const [fen, input] = useState('')
  const [notice, say] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const invalid = validatePosition(board, side)
  const canonical = invalid ? '' : formatFen(board, side)
  function set(next: Position) {
    if (next.side !== side || board.join() !== next.board.join()) record([...history.slice(-99), next])
    select(-1)
    input('')
    say('')
  }
  function action(i: number) {
    if (i < 0 || i === source) {
      select(-1)
      return
    }
    if (tool !== null) {
      const cells = board.slice()
      if (Math.abs(tool) === 1 && cells.includes(tool)) cells[cells.indexOf(tool)] = 0
      cells[i] = tool
      set({ board: cells, side })
    } else if (source >= 0) set({ board: play(board, { from: source, to: i }), side })
    else if (board[i]) select(i)
  }
  function load() {
    try {
      const next = parseFen(fen)
      set(next)
      toggle(null)
      say('已载入局面')
    } catch {
      say('FEN 格式有误，请检查十行棋子、将帅数量和行棋方')
    }
  }
  function toggle(piece: number | null) {
    pick(piece === tool ? null : piece)
    select(-1)
    say('')
  }
  return (
    <Desk name="摆棋续弈" leave={leave} flip={reverse}>
      <div className="stage">
        <ChessBoard
          board={board}
          selected={source}
          numbers={numbers}
          flip={flip}
          legal={[]}
          action={action}
          replaceOnDrop
          canPick={(i) => tool === null && (source < 0 || source === i) && !!board[i]}
          check={!invalid && checked(board, side) ? side : 0}
        />
      </div>
      <aside className={'research-panel editor panel' + (showFen ? ' show-fen' : '')}>
        <section>
          <div className="desk-tools">
            <button aria-pressed={tool === null} onClick={() => toggle(null)}>
              <Move />
              移动
            </button>
            <button aria-pressed={tool === 0} onClick={() => toggle(0)}>
              <Eraser />
              擦除
            </button>
            <button
              onClick={() => {
                record(history.slice(0, -1))
                select(-1)
                input('')
                say('')
              }}
              disabled={history.length === 1}
            >
              <Undo2 />
              撤销
            </button>
            <button onClick={() => set({ board: initial, side: 1 })}>
              <RotateCcw />
              初始
            </button>
            <button onClick={() => set({ board: Array(90).fill(0), side })}>
              <Trash2 />
              清空
            </button>
            <button
              className="fen-toggle"
              onClick={() => {
                toggleFen(!showFen)
                toggle(null)
              }}
              aria-expanded={showFen}
              aria-pressed={showFen}
            >
              <ClipboardPaste />
              FEN
            </button>
          </div>
          {[-1, 1].map((s) => (
            <div className="palette" key={s}>
              {[1, 2, 3, 4, 5, 6, 7].map((k) => (
                <button
                  key={k}
                  aria-label={'放置' + sideName(s) + pieceName(s * k)}
                  aria-pressed={tool === k * s}
                  onClick={() => toggle(k * s)}
                >
                  <span className={'piece ' + (s > 0 ? 'ivory' : 'onyx')}>
                    <span>{glyph(s * k)}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
          <p className={invalid ? 'invalid' : ''} role="status">
            {invalid ||
              (fen.trim() && fen.trim() !== canonical
                ? '请载入 FEN 或清空输入。'
                : tool === null
                  ? '拖动或点选棋子，也可选上方棋子放置。'
                  : tool === 0
                    ? '点棋盘上的棋子即可擦除。'
                    : '点棋盘放置' + sideName(Math.sign(tool)) + pieceName(tool) + '，可连续摆放。')}
          </p>
          <div className="options">
            {[1, -1].map((s) => (
              <button
                key={s}
                className={side === s ? 'on' : ''}
                aria-pressed={side === s}
                onClick={() => set({ board, side: s })}
              >
                {side === s && <Check />}
                {sideName(s)}先行
              </button>
            ))}
          </div>
        </section>
        <section className="editor-fen">
          <textarea
            ref={box}
            aria-label="象棋 FEN"
            maxLength={200}
            value={fen}
            placeholder={canonical || '粘贴象棋 FEN，可用 w 或 b 指定行棋方'}
            onChange={(e) => {
              input(e.target.value)
              say('')
            }}
          />
          <div className="fen-tools">
            <button disabled={!fen.trim()} onClick={load}>
              <ClipboardPaste />
              载入 FEN
            </button>
            <button
              disabled={!canonical}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(canonical)
                  say('当前局面已复制')
                } catch {
                  input(canonical)
                  requestAnimationFrame(() => box.current?.select())
                  say('请手动复制已选文本')
                }
              }}
            >
              <Copy />
              复制当前局面
            </button>
          </div>
          {notice && <p role="status">{notice}</p>}
        </section>
        <section>
          <div className="options">
            {[1, -1, 0].map((s) => (
              <button
                key={s}
                aria-pressed={mine === s}
                className={mine === s ? 'on' : ''}
                onClick={() => as(s)}
              >
                {s === 1 ? '我执红' : s === -1 ? '我执黑' : '同屏'}
              </button>
            ))}
          </div>
          {!!mine && (
            <div className="options">
              {levels.map((l, i) => (
                <button
                  key={l}
                  aria-pressed={i === level}
                  className={i === level ? 'on' : ''}
                  onClick={() => setLevel(i)}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
          <p>{active ? '开始后将离开当前对局，已有棋谱保留。' : '从此局面开始，不限时。'}</p>
          <button
            className="gold"
            disabled={!!invalid || (!!fen.trim() && fen.trim() !== canonical)}
            onClick={() =>
              start(
                { ...defaults, minutes: 0, mode: mine ? 'ai' : 'local', side: mine || 1, level },
                pos,
              )
            }
          >
            开始续弈
          </button>
        </section>
      </aside>
    </Desk>
  )
}
