import { createRoot } from 'react-dom/client'
import { useEffect, useState, useRef } from 'react'
import {
  Swords,
  BookOpen,
  Target,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Settings as Cog,
} from 'lucide-react'
import { Forecast } from './Forecast.tsx'
import { ChessBoard } from './Board.tsx'
import { Duel, History, Actions } from './panel.tsx'
import { Modal, Settings, PuzzleList, Invite, Library, NewGame } from './dialogs.tsx'
import { type Options, type Game, create, defaults, makeMove, timeout, turn, finish } from './game.ts'
import { type Move, moves, checked, sideName, play } from './engine.ts'
import { read, write, sound, archive } from './util.ts'
import { puzzles } from './puzzles.ts'
import { useRoom } from './room.ts'
import './board.css'
import './style.css'

const createEngineWorker = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
const searchEngine = new URLSearchParams(location.search).get('engine') ?? 'wasm'
const titles: Record<string, string> = {
  new: '新对局',
  settings: '对弈设置',
  puzzles: '残局挑战',
  games: '棋谱库',
  invite: '邀请好友',
  resign: '确认认输',
  leave: '进入残局',
  connect: '好友棋室',
}
function App() {
  const live = useRoom()
  const [local, setLocal] = useState<Game>(() => timeout(read('active', create())))
  const [review, inspect] = useState<Game>()
  const current = live.room?.game ?? local
  const g = review ?? current,
    room = review ? undefined : live.room
  const [prefs, setPrefs] = useState<Record<string, boolean>>(() =>
    read('prefs', { sound: true, numbers: true, targets: true, motion: true }),
  )
  const [modal, show] = useState('')
  const [selected, select] = useState(-1),
    [line, suggest] = useState<Move[]>([])
  const [preview, view] = useState(0)
  const hint = line[0]
  const [busy, setBusy] = useState(false)
  const [reversed, reverse] = useState(false)
  const [full, setFull] = useState(false)
  const [message, say] = useState('')
  const [now, tick] = useState(Date.now)
  const [cursor, seek] = useState<number | null>(null),
    [playing, auto] = useState(false)
  const [pendingPuzzle, pickPuzzle] = useState(0)
  const [closed, dismiss] = useState('')
  const last = g.steps.length - 1,
    index = cursor === null ? last : Math.min(last, cursor)
  const step = g.steps[index],
    board = step.board,
    side = index % 2 ? -1 : 1
  const puzzle = g.mode === 'puzzle'
  const mine = room?.side ?? g.side,
    flip = (mine === -1) !== reversed
  const waiting = g.mode === 'room' && (!room?.joined || !!live.status)
  const canMove =
    !preview &&
    !review &&
    cursor === null &&
    !g.result &&
    !waiting &&
    !live.status &&
    (g.mode === 'local' || side === mine)
  const legal = selected >= 0 && canMove ? moves(board, side, selected) : []
  const danger = checked(board, side)
  const active = !current.result && (current.steps.length > 1 || !!live.room)
  const resultOpen = !!current.result && !review && closed !== current.id && (!live.id || live.room)
  const dialog =
    live.id && (!live.room || live.status.includes('另一个页面') || live.status.includes('失效'))
      ? 'connect'
      : modal || (resultOpen ? 'result' : '')
  function reset() {
    select(-1)
    suggest([])
    view(0)
    setBusy(false)
    say('')
  }
  function toLive() {
    reset()
    auto(false)
    seek(null)
    inspect(undefined)
    reverse(false)
    show('')
  }
  function go(i: number, playback = false) {
    auto(playback && i < last)
    seek(i >= last ? null : i)
    reset()
  }
  function close() {
    if (dialog === 'connect') {
      live.enter('')
      toLive()
    }
    if (dialog === 'result') dismiss(g.id)
    show('')
  }
  function change(k: string) {
    if (k === 'sound' && !prefs.sound) sound()
    setPrefs({ ...prefs, [k]: !prefs[k] })
  }
  useEffect(() => {
    write('prefs', prefs)
  }, [prefs])
  useEffect(() => {
    write('active', local)
  }, [local])
  useEffect(() => {
    if (live.id && !live.room) return
    archive(live.room ? { ...current, side: live.room.side } : current)
    if (current.mode === 'puzzle' && current.result?.winner === 1) {
      write('solved', [...new Set([...read<number[]>('solved', []), current.puzzle!])])
    }
  }, [current])
  useEffect(() => {
    const fullscreen = () => setFull(!!document.fullscreenElement)
    const press = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') reset()
      if (e.key === 'ArrowLeft' && index) go(index - 1)
      if (e.key === 'ArrowRight' && index < last) go(index + 1)
    }
    document.addEventListener('fullscreenchange', fullscreen)
    document.addEventListener('keydown', press)
    return () => {
      document.removeEventListener('fullscreenchange', fullscreen)
      document.removeEventListener('keydown', press)
    }
  }, [index, last])
  useEffect(() => {
    const t = setInterval(() => {
      const time = Date.now()
      tick(time)
      if (!live.id) setLocal((game) => timeout(game, time))
    }, 300)
    return () => clearInterval(t)
  }, [live.id])
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => say(''), 2450)
      return () => clearTimeout(t)
    }
  }, [message])
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => go(index + 1, true), 950)
    return () => clearTimeout(t)
  }, [playing, index])
  const before = useRef(current)
  useEffect(() => {
    const prev = before.current
    before.current = current
    if (prev.id === current.id && current.steps.length > prev.steps.length) {
      const m = current.steps.at(-1)!.move!
      if (prefs.sound) sound(!!prev.steps.at(-1)!.board[m.to])
      if (!review) reset()
    }
  }, [current])
  const thinking =
    !live.id && !local.result && ['ai', 'puzzle'].includes(local.mode) && turn(local) !== local.side
  useEffect(() => {
    if (!thinking) return
    const w = createEngineWorker()
    const start = Date.now()
    let handle: number
    w.onmessage = ({ data }) => {
      handle = window.setTimeout(
        () => {
          setLocal((old) => {
            if (old !== local) return old
            const next = makeMove(old, data.move)
            return data.failed ? finish(next, -1, '未能在限定步数内取胜') : next
          })
        },
        Math.max(40, 650 - (Date.now() - start)),
      )
    }
    w.postMessage({
      engine: searchEngine,
      b: local.steps.at(-1)!.board,
      side: turn(local),
      level: local.level,
      previous: local.steps.slice(-11, -1).map((v) => v.board.join()),
      remaining:
        local.mode === 'puzzle'
          ? puzzles[local.puzzle!].limit - Math.floor(local.steps.length / 2)
          : undefined,
    })
    return () => {
      clearTimeout(handle)
      w.terminate()
    }
  }, [thinking, local])
  useEffect(() => {
    if (!busy) return
    const w = createEngineWorker()
    w.onmessage = ({ data }) => {
      suggest(data.line)
      setBusy(false)
      if (!data.line.length) say('当前局面无解，请悔棋重试')
    }
    w.postMessage({
      engine: searchEngine,
      b: board,
      side,
      level: 3,
      forecast: true,
      previous: g.steps
        .slice(0, index)
        .slice(-10)
        .map((step) => step.board.join()),
      remaining: puzzle && side === 1 ? puzzles[g.puzzle!].limit - index / 2 : undefined,
    })
    return () => w.terminate()
  }, [busy, board])
  async function start(options: Options) {
    if (options.mode === 'room') {
      const r = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      })
      if (!r.ok) throw new Error()
      const { id, token } = await r.json()
      sessionStorage.setItem('seat_' + id, token)
      live.enter(id)
      toLive()
      show('invite')
      return
    }
    live.enter('')
    setLocal(create(options))
    toLive()
  }
  function loadPuzzle(i: number) {
    void start({ ...defaults, mode: 'puzzle', puzzle: i, minutes: 0 })
  }
  function action(i: number) {
    if (prefs.sound) sound(false, true)
    if (preview) {
      reset()
      return
    }
    if (i === -1 || i === selected) {
      reset()
      return
    }
    if (live.status) {
      say(live.status)
      return
    }
    if (review || cursor !== null) {
      say('正在回看棋谱')
      return
    }
    if (g.result) {
      dismiss('')
      return
    }
    if (waiting) {
      show('invite')
      return
    }
    if (!canMove) {
      say(thinking ? '玄策正在思考' : '等待好友落子')
      return
    }
    if (board[i] * side > 0) {
      reset()
      select(i)
      return
    }
    if (selected < 0) {
      if (board[i]) say('请先选择' + sideName(side) + '棋子')
      return
    }
    const move = legal.find((m) => m.to === i)
    if (!move) {
      say(checked(play(board, { from: selected, to: i }), side) ? '请注意将帅安全' : '此处不可落子')
      return
    }
    reset()
    if (room) live.send({ move })
    else setLocal(makeMove(g, move))
  }
  function run(a: string) {
    if (a === 'exit') {
      toLive()
      return
    }
    if (a === 'latest') {
      go(last)
      return
    }
    if (a === 'flip') {
      reverse(!reversed)
      return
    }
    if (a === 'reset') {
      loadPuzzle(g.puzzle!)
      return
    }
    if (a === 'undo') {
      const n = g.mode === 'local' || turn(g) !== mine ? 1 : 2
      const steps = g.steps.slice(0, -n)
      dismiss('')
      setLocal({ ...g, steps, since: steps.length > 1 ? Date.now() : 0, result: undefined })
      reset()
      return
    }
    if (a === 'hint') {
      if (hint) {
        reset()
        return
      }
      auto(false)
      reset()
      setBusy(true)
      return
    }
    show(a)
  }
  const winner = g.result?.winner
  const resultText =
    winner === 0 ? '和棋' : puzzle ? (winner === 1 ? '破局成功' : '挑战未成') : sideName(winner!) + '胜'
  const status =
    message ||
    (!review && live.status) ||
    (busy
      ? '正在分析…'
      : hint
        ? ''
        : cursor !== null || review
          ? ''
          : g.result
            ? resultText
            : danger
              ? '将军！' + sideName(side) + '应将'
              : thinking
                ? '玄策正在思考…'
                : waiting
                  ? '等待好友入座'
                  : '')
  return (
    <>
      <div className="world" />
      {prefs.motion && (
        <div className="sparks" aria-hidden>
          {Array.from({ length: 32 }, (_, i) => (
            <i
              key={i}
              style={{
                left: ((i * 97) % 101) + '%',
                bottom: ((i * 43) % 53) + '%',
                animationDelay: -i * 2.73 + 's',
                animationDuration: 9 + (i % 9) + 's',
              }}
            />
          ))}
        </div>
      )}
      <header>
        <div className="logo">
          <img src="/mark.svg" alt="" />
          弈境<span>象棋</span>
        </div>
        <nav>
          <button
            className={!puzzle && !review ? 'on' : ''}
            onClick={() => (review ? toLive() : show('new'))}
          >
            <Swords />
            对弈
          </button>
          <button className={puzzle && !review ? 'on' : ''} onClick={() => show('puzzles')}>
            <Target />
            残局挑战
          </button>
          <button className={review ? 'on' : ''} onClick={() => show('games')}>
            <BookOpen />
            棋谱库
          </button>
        </nav>
        <div className="controls">
          <button
            className="icon"
            title={prefs.sound ? '静音' : '开启声音'}
            onClick={() => change('sound')}
          >
            {prefs.sound ? <Volume2 /> : <VolumeX />}
          </button>
          <button
            className="icon expand"
            title={full ? '退出全屏' : '全屏'}
            onClick={async () => {
              try {
                if (full) await document.exitFullscreen()
                else await document.documentElement.requestFullscreen()
              } catch {
                say('当前浏览器不支持全屏')
              }
            }}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
          <button className="icon" title="设置" onClick={() => show('settings')}>
            <Cog />
          </button>
        </div>
      </header>
      <main>
        <div className="stage">
          <ChessBoard
            board={line.slice(0, preview).reduce(play, board)}
            selected={selected}
            last={preview ? line[preview - 1] : step.move}
            numbers={prefs.numbers}
            flip={flip}
            action={action}
            hint={preview ? undefined : hint}
            check={!preview && danger ? side : 0}
            legal={prefs.targets ? legal : []}
            canPick={(i) => canMove && board[i] * side > 0}
          />
          {status && (
            <div className="toast" role="status">
              {status}
            </div>
          )}
        </div>
        <aside>
          <Duel
            g={review ? { ...g, since: 0, steps: g.steps.slice(0, index + 1) } : g}
            flip={flip}
            now={now + (room?.offset ?? 0)}
            room={room}
            review={!!review}
            open={() => show(review ? 'games' : puzzle ? 'puzzles' : 'new')}
          />
          {hint ? (
            <Forecast line={line} board={board} preview={preview} view={view} close={reset} />
          ) : (
            <History
              g={g}
              index={index}
              go={go}
              playing={playing}
              toggle={() => (playing ? auto(false) : go(index === last ? 0 : index, true))}
            />
          )}
          <Actions
            run={run}
            disableUndo={
              !!review ||
              cursor !== null ||
              last < (g.mode === 'local' || turn(g) !== mine ? 1 : 2) ||
              g.result?.reason === '认输' ||
              g.result?.reason === '超时'
            }
            disableHint={
              !hint && (busy || !!room || (!review && !canMove) || (!!g.result && index === last))
            }
            over={!!g.result || waiting}
            room={!!room}
            review={!!review}
            back={cursor !== null}
            puzzle={puzzle}
          />
        </aside>
      </main>
      {dialog && (
        <Modal key={dialog} close={close} name={titles[dialog] ?? resultText}>
          {dialog === 'new' && <NewGame initial={current} start={start} active={active} />}
          {dialog === 'settings' && <Settings prefs={prefs} change={change} />}
          {dialog === 'invite' && <Invite joined={!!room?.joined} />}
          {dialog === 'puzzles' && (
            <PuzzleList
              choose={(i) => {
                if (active) {
                  pickPuzzle(i)
                  show('leave')
                } else loadPuzzle(i)
              }}
            />
          )}
          {dialog === 'leave' && (
            <>
              <p>进入残局将离开当前对局，棋谱会保留在本机。</p>
              <button className="gold" onClick={() => loadPuzzle(pendingPuzzle)}>
                进入{puzzles[pendingPuzzle].title}
              </button>
            </>
          )}
          {dialog === 'games' && (
            <Library
              select={(game) => {
                toLive()
                inspect(game)
                seek(0)
              }}
            />
          )}
          {dialog === 'connect' && (
            <>
              <p>{live.status || '正在连接…'}</p>
              <button className="gold" onClick={close}>
                返回本机对局
              </button>
            </>
          )}
          {dialog === 'resign' && (
            <>
              <p>{sideName(g.mode === 'local' ? turn(g) : mine)}认输后，本局将结束并保存棋谱。</p>
              <div className="options">
                <button onClick={close}>继续对弈</button>
                <button
                  className="on"
                  onClick={() => {
                    if (room) live.send({ resign: true })
                    else setLocal(finish(g, g.mode === 'local' ? -turn(g) : -mine, '认输'))
                    close()
                  }}
                >
                  确认认输
                </button>
              </div>
            </>
          )}
          {dialog === 'result' && (
            <>
              <p>
                {g.result?.reason} · 共 {last} 手
              </p>
              <div className="options">
                <button
                  onClick={() => {
                    close()
                    go(0)
                  }}
                >
                  查看棋谱
                </button>
                <button
                  className="on"
                  onClick={() => {
                    close()
                    if (puzzle) loadPuzzle(winner === 1 ? (g.puzzle! + 1) % puzzles.length : g.puzzle!)
                    else show('new')
                  }}
                >
                  {puzzle ? (winner === 1 ? '下一关' : '重新挑战') : '新对局'}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
