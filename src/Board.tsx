import { memo, useLayoutEffect, useRef, useState, type PointerEvent, type CSSProperties } from 'react'
import { type Board, type Move, x, y, glyph, pieceName, sideName, K } from './engine.ts'

const indices = Array.from({ length: 90 }, (_, i) => i)
const width = 944,
  height = 1068
const pos = (i: number) => ({
  left: ((72 + x(i) * 100) / width) * 100 + '%',
  top: ((94 + y(i) * 97.55556) / height) * 100 + '%',
})
const nums = '九八七六五四三二一'
const Grid = memo(({ flip, numbers }: { flip: boolean; numbers: boolean }) => (
  <svg className="grid" viewBox="0 0 944 1068" aria-hidden>
    <defs>
      <path
        id="corner"
        d="M0 75V0H75 M0 28h16V16H7V7h21v9H16v12H7V16H0M16 7V0 M28 0v7h22l7 -7M7 28v22l-7 7 M24 24l8 -2-2 8-8 2Z"
      />
      <path id="mark" d="M-20 -6H-6V-20 M-20 6H-6V20" />
      <g id="gem">
        <path d="M-11 0L0 -8 11 0 0 8Z" />
        <path fill="currentColor" d="M-4 0L0 -4 4 0 0 4Z" />
      </g>
      <g id="wave">
        <path d="M0 0h66q21 0 21 -10c0-9 -14-8 -14 0 0 5 8 5 8 0M30 7h60q20 0 20-9c0-7-12-7-12 0q0 4 6 3M55 14h82M2 14h36M-8 7h28" />
      </g>
    </defs>
    <g fill="none" stroke="currentColor" opacity=".83" strokeWidth="1.6">
      <rect x="15" y="15" width="914" height="1038" rx="2" strokeWidth="1" opacity=".55" />
      <use href="#corner" transform="translate(15 15)" />
      <use href="#corner" transform="translate(929 15) scale(-1 1)" />
      <use href="#corner" transform="translate(15 1053) scale(1 -1)" />
      <use href="#corner" transform="translate(929 1053) scale(-1 -1)" />
      <use href="#gem" x="15" y="534" transform="rotate(90 15 534)" />
      <use href="#gem" x="929" y="534" transform="rotate(90 929 534)" />
    </g>
    <g transform="translate(72 94) scale(1 .9755556)" fill="none" stroke="currentColor">
      <path
        strokeWidth="1.6"
        opacity=".85"
        d="M0 0H800V900H0Z M0 100H800 M0 200H800 M0 300H800 M0 400H800 M0 500H800 M0 600H800 M0 700H800 M0 800H800 M300 0l200 200M500 0L300 200 M300 700l200 200M500 700L300 900"
      />
      {indices.slice(1, 8).map((i) => (
        <path strokeWidth="1.6" opacity=".85" key={i} d={`M${i * 100} 0v400m0 100v400`} />
      ))}
      <g strokeWidth="2.2">
        {[19, 25, 27, 29, 31, 33, 35, 54, 56, 58, 60, 62, 64, 70].map((i) => (
          <g key={i} transform={`translate(${x(i) * 100} ${y(i) * 100})`}>
            {x(i) > 0 && <use href="#mark" />}
            {x(i) < 8 && <use href="#mark" transform="scale(-1 1)" />}
          </g>
        ))}
      </g>
      <g opacity=".55" strokeWidth="1.6">
        <use href="#wave" transform="translate(30 450) scale(.58)" />
        <use href="#wave" transform="translate(770 450) scale(-.58 .58)" />
      </g>
    </g>
    <g textAnchor="middle" fill="currentColor">
      {numbers &&
        indices.slice(0, 9).map((i) => (
          <g key={i} className="coords">
            <text x={72 + i * 100} y="42">
              {flip ? nums[i] : i + 1}
            </text>
            <text x={72 + i * 100} y="1045">
              {flip ? i + 1 : nums[i]}
            </text>
          </g>
        ))}
      <g className="river">
        <text x="274" y="554">
          楚 河
        </text>
        <text x="679" y="554">
          汉 界
        </text>
      </g>
    </g>
  </svg>
))

interface Props {
  board: Board
  last?: Move
  flip: boolean
  numbers: boolean
  selected: number
  legal: Move[]
  check: number
  hint?: Move
  threat?: boolean
  exposed?: Set<number>
  action: (i: number) => void
  replaceOnDrop?: boolean
  canPick: (i: number) => boolean
}
export function ChessBoard({
  board,
  last,
  flip,
  numbers,
  selected,
  legal,
  check,
  hint,
  threat,
  exposed,
  action,
  canPick,
  replaceOnDrop,
}: Props) {
  const start = useRef<{ i: number; x: number; y: number; id: number } | null>(null)
  const [drag, setDrag] = useState<{ i: number; x: number; y: number; target: number } | null>(null)
  const display = (i: number) => (flip ? 89 - i : i)
  const [tab, setTab] = useState(flip ? 19 : 70)
  const surface = useRef<HTMLDivElement>(null)
  const previous = useRef(board)
  const dropped = useRef(-1)
  useLayoutEffect(() => {
    const prev = previous.current
    previous.current = board
    const dragged = dropped.current
    dropped.current = -1
    if (
      !last ||
      board === prev ||
      last.to === dragged ||
      prev[last.from] !== board[last.to] ||
      !board[last.to] ||
      board[last.from] ||
      board.some((p, i) => i !== last.from && i !== last.to && p !== prev[i]) ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const cell = surface.current?.querySelector<HTMLElement>(`[data-index="${last.to}"]`)
    if (!cell?.animate) return
    const a = display(last.from),
      b = display(last.to)
    const dx = (((x(a) - x(b)) * 100) / width) * 100
    const dy = (((y(a) - y(b)) * 97.55556) / width) * 100
    const animation = cell.animate(
      [
        { translate: `${dx}cqw ${dy}cqw`, zIndex: 8 },
        { translate: '0 0', zIndex: 8 },
      ],
      { duration: Math.min(260, 135 + Math.hypot(dx, dy) * 1.75), easing: 'cubic-bezier(.22,.7,.3,1)' },
    )
    return () => animation.cancel()
  }, [board, flip, last])
  function hit(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const file = Math.round((((e.clientX - rect.left) * width) / rect.width - 72) / 100)
    const rank = Math.round((((e.clientY - rect.top) * height) / rect.height - 94) / 97.55556)
    return file >= 0 && file < 9 && rank >= 0 && rank < 10 ? display(file + rank * 9) : -1
  }
  function pointerMove(e: PointerEvent<HTMLDivElement>) {
    const a = start.current
    if (!a || a.id !== e.pointerId || !canPick(a.i)) return
    const dx = e.clientX - a.x,
      dy = e.clientY - a.y
    if (!drag && Math.hypot(dx, dy) < 6) return
    if (!drag && selected !== a.i) action(a.i)
    setDrag({ i: a.i, x: dx, y: dy, target: hit(e) })
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (start.current?.id !== e.pointerId) return
    const a = start.current
    start.current = null
    setDrag(null)
    const i = hit(e)
    if (!drag) {
      if (i === a.i) action(i)
      return
    }
    if (i !== -1 && i !== a.i && (replaceOnDrop || !canPick(i))) {
      dropped.current = i
      action(i)
    } else action(-1)
  }
  const angle =
    hint &&
    Math.atan2(
      (y(display(hint.to)) - y(display(hint.from))) * 0.9755556,
      x(display(hint.to)) - x(display(hint.from)),
    )
  const offset = hint && board[hint.to] ? 45 : 0
  return (
    <div
      ref={surface}
      role="group"
      className="board"
      aria-label="中国象棋棋盘"
      onPointerMove={pointerMove}
      onPointerUp={end}
      onPointerCancel={() => {
        start.current = null
        setDrag(null)
      }}
    >
      <Grid flip={flip} numbers={numbers} />
      {indices.map((i) => {
        const p = board[i],
          moving = drag?.i === i,
          chosen = selected === i,
          point = display(i)
        const dest = legal.some((m) => m.to === i)
        const landed = last?.to === i
        const style: CSSProperties = { ...pos(point) }
        if (moving) style.transform = `translate(calc(-50% + ${drag.x}px),calc(-50% + ${drag.y}px))`
        return (
          <button
            key={i}
            data-index={i}
            style={style}
            tabIndex={tab === i ? 0 : -1}
            onFocus={() => setTab(i)}
            onKeyDown={(e) => {
              const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -9, ArrowDown: 9 }[e.key]
              if (!delta) return
              e.preventDefault()
              e.stopPropagation()
              const next = point + delta
              if (next < 0 || next > 89 || Math.abs(x(next) - x(point)) > 1) return
              surface.current
                ?.querySelector<HTMLButtonElement>(`[data-index="${display(next)}"]`)
                ?.focus()
            }}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return
              dropped.current = -1
              e.currentTarget.setPointerCapture(e.pointerId)
              start.current = { i, x: e.clientX, y: e.clientY, id: e.pointerId }
            }}
            onClick={(e) => {
              if (!e.detail) action(i)
            }}
            aria-label={`${p ? sideName(Math.sign(p)) + pieceName(p) : '空位'} ${x(i) + 1}列${y(i) + 1}行${dest ? '，可落子' : ''}${exposed?.has(i) ? '，落子后可被吃' : ''}`}
            aria-pressed={chosen}
            className={[
              'cell',
              chosen ? 'chosen' : '',
              dest ? 'target' : '',
              exposed?.has(i) ? 'exposed' : '',
              drag?.target === i && dest ? 'hovered' : '',
              landed ? 'landed' : '',
              moving ? 'moving' : '',
              check && p === K * check ? 'danger' : '',
              canPick(i) || dest ? 'pick' : '',
              hint?.from === i ? 'suggest' : '',
            ].join(' ')}
          >
            {last?.from === i && <span className="origin" />}
            {!!p && (
              <span
                key={landed ? last?.from : 'piece'}
                className={'piece ' + (p > 0 ? 'ivory' : 'onyx')}
              >
                <span>{glyph(p)}</span>
              </span>
            )}
          </button>
        )
      })}
      {hint && (
        <svg viewBox="0 0 944 1068" className={threat ? 'arrow threat' : 'arrow'} aria-hidden>
          <defs>
            <marker
              id="tip"
              markerUnits="userSpaceOnUse"
              markerWidth="34"
              markerHeight="36"
              refX="26"
              refY="18"
              orient="auto"
            >
              <path d="M0 0L32 18 0 36 6 18Z" fill="currentColor" />
            </marker>
          </defs>
          <line
            x1={72 + x(display(hint.from)) * 100}
            y1={94 + y(display(hint.from)) * 97.55556}
            x2={72 + x(display(hint.to)) * 100 - offset * Math.cos(angle!)}
            y2={94 + y(display(hint.to)) * 97.55556 - offset * Math.sin(angle!)}
            stroke="currentColor"
            strokeWidth="8"
            strokeDasharray="0 42 1500 0"
            markerEnd="url(#tip)"
          />
        </svg>
      )}
    </div>
  )
}
