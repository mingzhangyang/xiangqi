import { useEffect, useRef } from 'react'
import {
  Swords,
  ChartSpline,
  GitBranch,
  Handshake,
  ChevronDown,
  Clock3,
  ScrollText,
  ChevronFirst,
  ChevronLeft,
  ChevronRight,
  ChevronLast,
  Download,
  Undo2,
  Lightbulb,
  FlipVertical2,
  Flag,
  Plus,
  Play,
  Pause,
  Link2,
  RotateCcw,
  ArrowLeft,
  Target,
} from 'lucide-react'
import { useTimes } from './useTimes.ts'
import { type Game, formatTime, turn, levels, modes } from './game.ts'
import { sideName } from './engine.ts'
import { puzzles } from './puzzles.ts'
import { download } from './util.ts'
import type { Room } from './room.ts'

export function Duel({
  g,
  status,
  studying,
  flip,
  offset,
  open,
  room,
  review,
}: {
  g: Game
  status: string
  studying: boolean
  flip: boolean
  offset?: number
  open: () => void
  room?: Room
  review: boolean
}) {
  const times = useTimes(g, offset)
  const puzzle = g.mode === 'puzzle',
    human = room?.side ?? g.side
  function player(side: number) {
    const mine = human === side,
      ai = !mine && ['ai', 'puzzle'].includes(g.mode)
    const active = (!room || room.joined) && turn(g) === side && !g.result && !review
    const waiting = room?.joined && !room.watching && !mine && !room.online
    const time = times[side === 1 ? 0 : 1]
    return (
      <div className={'player ' + (active ? 'active' : '')}>
        <div className={'portrait ' + (mine || (room?.watching && side === 1) ? 'hero' : 'rival')} />
        <div className="identity">
          <div className="name">
            {room?.watching
              ? room.names?.[side === 1 ? 0 : 1]
              : g.mode === 'local'
                ? sideName(side) + '棋手'
                : ai
                  ? '玄策'
                  : mine
                    ? '我'
                    : !room || room.joined
                      ? (room?.opponent ?? '棋友')
                      : '待入座'}
            {ai && <small>AI{!puzzle && ' · ' + levels[g.level]}</small>}
          </div>
          <div className="side">
            <i className={side > 0 ? 'red' : 'black'} />
            {sideName(side)}
            {waiting ? ' · 离线' : ''}
            {active && !waiting && (
              <span className="turn-label">{studying ? '实战行棋' : '行棋中'}</span>
            )}
          </div>
        </div>
        <div className={'timer ' + (g.minutes && time <= 30000 ? 'low' : '')}>
          {active && <b />}
          {formatTime(time)}
        </div>
      </div>
    )
  }
  return (
    <section className="duel panel">
      <div className="section-head">
        <button className="mode" onClick={open}>
          {puzzle ? <Target /> : <Swords />}
          {puzzle
            ? puzzles[g.puzzle!].title
            : room?.watching
              ? '观战'
              : room?.matched
                ? '匹配对弈'
                : room?.visibility === 2
                  ? '公开棋桌'
                  : modes[g.mode]}
          {!review && <ChevronDown size={16} />}
        </button>
        <span className={status ? 'limit notice' : 'limit'} role="status">
          {status ||
            (!g.result && room?.deadline
              ? '对方离线 · ' +
                Math.max(0, Math.ceil((room.deadline - Date.now() - room.offset) / 1000)) +
                ' 秒'
              : '') ||
            (room?.watching
              ? '延迟 15 秒 · ' + room.viewers + ' 人'
              : room?.watch && room.viewers
                ? room.viewers + ' 人观战'
                : '') ||
            (puzzle ? (
              puzzles[g.puzzle!].limit + ' 步杀'
            ) : (
              <>
                <Clock3 size={16} />
                {g.minutes ? g.minutes + ' 分钟' + (room?.increment ? ' + 3 秒' : '') : '不限时'}
              </>
            ))}
        </span>
      </div>
      {player(flip ? 1 : -1)}
      <div className="vs" aria-hidden>
        <i />
        <span>对</span>
        <i />
      </div>
      {player(flip ? -1 : 1)}
    </section>
  )
}
interface HistoryProps {
  praise?: number[]
  report?: () => void
  g: Game
  index: number
  go: (i: number) => void
  playing: boolean
  toggle: () => void
}
export function History({ praise, g, index, go, playing, toggle, report }: HistoryProps) {
  const list = useRef<HTMLDivElement>(null)
  const last = g.steps.length - 1
  useEffect(() => {
    if (!list.current) return
    const el = list.current.querySelector<HTMLElement>('.current')
    if (el) list.current.scrollTop = el.offsetTop - list.current.clientHeight / 2 + 16
    else list.current.scrollTop = 0
  }, [index])
  function step(i: number) {
    return i > 0 && g.steps[i] ? (
      <button onClick={() => go(i)} className={index === i ? 'current' : ''}>
        {g.steps[i].label}
        {praise?.includes(i) && <sup title="好棋">妙</sup>}
      </button>
    ) : (
      <span />
    )
  }
  return (
    <section className="history panel">
      <div className="section-head">
        <h3>
          <ScrollText />
          棋谱记录
        </h3>
        <span className="count">{last ? '第 ' + index + ' / ' + last + ' 手' : '共 0 手'}</span>
        {report && (
          <button className="icon" title="智能复盘" aria-label="智能复盘" onClick={report}>
            <ChartSpline />
          </button>
        )}
        <button
          aria-label="导出棋谱"
          title="导出棋谱"
          className="icon"
          onClick={() => download(g)}
          disabled={!last}
        >
          <Download size={18} />
        </button>
      </div>
      {last ? (
        <div className="steps" ref={list}>
          {g.steps.map((_, i) =>
            i % 2 === (g.startSide === -1 ? 0 : 1) ? (
              <div key={i}>
                <small>{Math.floor(i / 2) + 1}.</small>
                {step(i)}
                {step(i + 1)}
              </div>
            ) : null,
          )}
        </div>
      ) : (
        <div className="empty">
          <div />
          <span>
            {g.mode === 'puzzle'
              ? '红方先行，限 ' + puzzles[g.puzzle!].limit + ' 步取胜'
              : g.mode === 'room'
                ? '红方先行，静待落子'
                : sideName(g.startSide ?? 1) + '先行，静待落子'}
          </span>
        </div>
      )}
      <div className="replay">
        <button aria-label="回到开局" disabled={!index} onClick={() => go(0)}>
          <ChevronFirst />
        </button>
        <button aria-label="上一步" disabled={!index} onClick={() => go(index - 1)}>
          <ChevronLeft />
        </button>
        <button aria-label={playing ? '暂停回放' : '自动回放'} disabled={!last} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </button>
        <button aria-label="下一步" disabled={index === last} onClick={() => go(index + 1)}>
          <ChevronRight />
        </button>
        <button aria-label="最新局面" disabled={index === last} onClick={() => go(last)}>
          <ChevronLast />
        </button>
      </div>
    </section>
  )
}

interface ActionsProps {
  draw?: string
  disableDraw: boolean
  disableUndo: boolean
  disableHint: boolean
  allowStudy: boolean
  disableStudy: boolean
  over: boolean
  watching?: boolean
  ended?: boolean
  canShare?: boolean
  seated?: boolean
  room: boolean
  review: boolean
  back: boolean
  puzzle: boolean
  run: (action: string) => void
}
export function Actions({
  draw,
  seated,
  watching,
  ended,
  canShare,
  disableDraw,
  disableUndo,
  disableHint,
  allowStudy,
  disableStudy,
  over,
  room,
  review,
  back,
  puzzle,
  run,
}: ActionsProps) {
  return (
    <div className="actions">
      <div className="tool-row panel">
        {room ? (
          <button
            onClick={() => run(watching ? 'quit' : canShare ? 'watch' : seated ? 'hall' : 'invite')}
          >
            <Link2 />
            {watching ? '离席' : canShare ? '分享' : seated ? '棋室' : '邀请'}
          </button>
        ) : (
          <button disabled={disableUndo} onClick={() => run('undo')}>
            <Undo2 />
            悔棋
          </button>
        )}
        {draw && (
          <button disabled={disableDraw} onClick={() => run('draw')}>
            <Handshake />
            {draw}
          </button>
        )}
        {!room && (
          <button disabled={disableHint} onClick={() => run('hint')}>
            <Lightbulb />
            提示
          </button>
        )}
        {allowStudy && (
          <button disabled={disableStudy} title="从棋盘所示局面试走" onClick={() => run('study')}>
            <GitBranch />
            试走
          </button>
        )}
        <button onClick={() => run('flip')}>
          <FlipVertical2 />
          翻转
        </button>
        {watching ? null : puzzle ? (
          <button disabled={review} onClick={() => run('reset')}>
            <RotateCcw />
            重试
          </button>
        ) : (
          <button disabled={over || review} onClick={() => run('resign')}>
            <Flag />
            认输
          </button>
        )}
      </div>
      <button
        className="gold new"
        onClick={() =>
          run(
            review
              ? 'exit'
              : back
                ? 'latest'
                : room
                  ? watching
                    ? 'hall'
                    : ended
                      ? 'end'
                      : seated
                        ? 'salute'
                        : 'invite'
                  : puzzle
                    ? 'puzzles'
                    : 'new',
          )
        }
      >
        {review || back ? (
          <>
            <ArrowLeft />
            {review ? '退出复盘' : watching ? '返回直播' : '返回对局'}
          </>
        ) : room ? (
          watching ? (
            '回棋馆'
          ) : ended ? (
            '终局'
          ) : seated ? (
            '致意'
          ) : (
            '邀好友'
          )
        ) : puzzle ? (
          <>
            <Target />
            选择残局
          </>
        ) : (
          <>
            <Plus />
            新对局
          </>
        )}
      </button>
    </div>
  )
}
