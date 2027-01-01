import { reconstruct } from './shared.ts'
import { ShareBook } from './ShareBook.tsx'
import { availableNotes } from './hall.ts'
import { Hall, Invitation, ShareLink } from './Hall.tsx'
import { createRoot } from 'react-dom/client'
import { useEffect, useState, useRef, useMemo } from 'react'
import { Scene } from './Scene.tsx'
import { useOpponent, useForecast } from './engineClient.ts'
import { Forecast } from './Forecast.tsx'
import { ChessBoard } from './Board.tsx'
import { Duel, History, Actions } from './panel.tsx'
import { Modal, Settings, PuzzleList, NewGame } from './dialogs.tsx'
import {
  type Options,
  type Game,
  create,
  defaults,
  makeMove,
  timeout,
  turn,
  sideAt,
  finish,
} from './game.ts'
import { type Move, moves, checked, sideName, play } from './engine.ts'
import { read, write, sound, archive } from './util.ts'
import { puzzles } from './puzzles.ts'
import { useRoom, useActiveSeat } from './room.ts'
import { StudyPanel, PositionDetails } from './Study.tsx'
import {
  type Study,
  openTree,
  inspectPosition,
  exposedTargets,
  extend,
  rewind,
  choices,
} from './study.ts'
import { FocusTools } from './Focus.tsx'
import './board.css'
import './style.css'
import './scene.css'
import './workbench.css'
import './research.css'
import { Library, SaveStudy } from './Library.tsx'
import { restore } from './books.ts'
import { Editor } from './Editor.tsx'
import type { Position } from './position.ts'
import { ReviewDesk, ReportStatus } from './ReviewDesk.tsx'
import { Training } from './Training.tsx'
import { useJournal } from './useJournal.ts'
import { addCard, cardFrom, today } from './training.ts'
import './training.css'
import { useReview } from './useReview.ts'

const titles: Record<string, string> = {
  resume: '棋局进行中',
  salute: '棋礼',
  watch: '分享观战',
  hall: '在线棋馆',
  save: '保存研究',
  draw: '提议和棋',
  offer: '棋友请求',
  position: '局面详情',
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
  const resume = useActiveSeat(live.id, live.room)
  const [restored] = useState<Game>(() => read('active', create()))
  const [local, setLocal] = useState<Game>(() => timeout(restored))
  const [review, inspect] = useState<Game>()
  const current = live.room?.game ?? local
  const g = review ?? current,
    room = review ? undefined : live.room
  const [prefs, setPrefs] = useState<Record<string, boolean>>(() =>
    read('prefs', { sound: true, numbers: true, targets: true, motion: true }),
  )
  live.muted.current = !!prefs.quiet
  const [modal, show] = useState('')
  const [editing, edit] = useState<Position>()
  const [reportIndex, reportAt] = useState<number>()
  const [reportChoice, rememberChoice] = useState(0)

  const [selected, select] = useState(-1),
    [line, suggest] = useState<Move[]>([])
  const [preview, view] = useState(0)
  const hint = line[0]
  const [busy, setBusy] = useState(false)
  const [reversed, reverse] = useState(false)
  const [personal, savePersonal] = useState<Study>()
  const [joint, collaborate] = useState('')
  const synced = joint === g.id && g.result ? room?.shared : undefined
  const tree = useMemo(() => (synced ? reconstruct(g, synced) : personal), [g, synced, personal])
  function setStudy(next?: Study) {
    collaborate('')
    savePersonal(next)
  }
  function discuss(edit: object) {
    live.send({ study: { seq: room?.shared?.seq ?? 0, ...edit } })
  }
  function joinStudy() {
    close()
    reset()
    auto(false)
    seek(null)
    savePersonal(undefined)
    collaborate(g.id)
    if (!room?.shared)
      discuss({ root: Math.max(0, ((!prefs.quiet && room?.praise?.at(-1)) || last) - 1) })
  }
  useEffect(() => {
    if (synced) reset()
  }, [synced])
  const study = tree?.game
  const [focus, setFocus] = useState(false)
  const focusButton = useRef<HTMLButtonElement>(null)
  const [message, say] = useState('')
  const [cursor, seek] = useState<number | null>(null),
    [playing, auto] = useState(false)
  const [pendingPuzzle, pickPuzzle] = useState(0)
  const [closed, dismiss] = useState('')
  const last = g.steps.length - 1,
    index = synced?.root ?? (cursor === null ? last : Math.min(last, cursor))
  const step = study?.steps.at(-1) ?? g.steps[index],
    board = step.board,
    side = study ? turn(study) : sideAt(g, index)
  const analysis = useMemo(
    () =>
      study
        ? inspectPosition(board, side, study.steps.length > index + 1 ? step.move : undefined)
        : undefined,
    [study, index, board, side],
  )
  const puzzle = g.mode === 'puzzle'
  const mine = room?.side ?? g.side,
    flip = (mine === -1) !== reversed
  const waiting = g.mode === 'room' && (!room?.joined || !!live.status)
  const canMove = study
    ? !study.result
    : !preview &&
      !review &&
      cursor === null &&
      !g.result &&
      !waiting &&
      !live.status &&
      (g.mode === 'local' || side === mine)
  const legal = useMemo(
    () => (selected >= 0 && canMove ? moves(board, side, selected) : []),
    [selected, canMove, board, side],
  )
  const exposed = useMemo(
    () => (study && prefs.targets ? exposedTargets(board, legal) : undefined),
    [study, legal, prefs.targets],
  )
  const danger = checked(board, side)
  const active = !current.result && (current.steps.length > 1 || !!live.room)
  const allowStudy = !resume && (!live.id || !!live.room?.game.result)
  const controller = useReview(
    g,
    allowStudy && last > 0 && !!(g.result || review),
    !review && !!g.result && !puzzle,
  )
  const training = useJournal(g, mine, !review && !room?.watching, controller.report)
  const [lesson, practice] = useState<string>()
  const learn = allowStudy && lesson !== undefined
  function leaveTraining() {
    practice(undefined)
  }
  function enterTraining(id = 'today') {
    if (!allowStudy) return
    reset()
    auto(false)
    show('')
    controller.pause()
    practice(id)
  }
  const present = !!synced && !learn && !editing && !live.status
  useEffect(() => {
    if (!present) return
    live.send({ together: true })
    return () => live.send({ together: false })
  }, [present, g.id])
  const inReport = reportIndex !== undefined && !study && controller.available
  function openReport() {
    edit(undefined)
    reset()
    auto(false)
    dismiss(g.id)
    show('')
    controller.start()
    const keyMove = controller.report?.rows.findIndex((row) => row.loss !== null) ?? -1
    rememberChoice(0)
    // While the worker is still traversing the game, start with a ready position.
    const fallback = controller.report?.status === 'done' || cursor !== null ? Math.max(0, index - 1) : 0
    reportAt(keyMove >= 0 ? keyMove : fallback)
  }
  function leaveReport() {
    controller.pause()
    reportAt(undefined)
  }
  function editor() {
    reset()
    auto(false)
    show('')
    edit({ board, side })
  }
  const resultOpen = !!current.result && !review && closed !== current.id && (!live.id || live.room)
  const offer = live.room?.offer
  const incoming = offer && offer.from !== live.room?.side
  function answer(accept = false) {
    live.send({ answer: accept ? 'accept' : 'decline', offerId: offer?.id })
  }
  const dialog =
    live.id && (!live.room || live.fatal)
      ? 'connect'
      : resume
        ? 'resume'
        : incoming
          ? 'offer'
          : modal === 'new' && live.room?.joined && !current.result
            ? 'hall'
            : modal || (resultOpen ? 'result' : '')
  function reset() {
    select(-1)
    suggest([])
    view(0)
    setBusy(false)
    say('')
  }
  const undoDisabled =
    !!review ||
    cursor !== null ||
    last < (g.mode === 'local' || turn(g) !== mine ? 1 : 2) ||
    g.result?.reason === '双方议和' ||
    g.result?.reason === '认输' ||
    g.result?.reason === '超时'
  function exitFocus() {
    setFocus(false)
    requestAnimationFrame(() => focusButton.current?.focus({ preventScroll: true }))
  }
  function toLive() {
    leaveTraining()
    edit(undefined)
    reportAt(undefined)
    setStudy(undefined)
    setFocus(false)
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
    if (dialog === 'resume') return
    if (dialog === 'offer') {
      answer()
      return
    }
    if (dialog === 'connect') {
      live.enter('')
      toLive()
    }
    if (dialog === 'result') {
      dismiss(g.id)
      controller.pause()
    }
    show('')
  }
  function change(k: string) {
    if (k === 'sound' && !prefs.sound) sound()
    setPrefs({ ...prefs, [k]: !prefs[k] })
  }
  useEffect(() => {
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute('content', prefs.night ? '#0c1624' : '#f7efde')
    write('prefs', prefs)
  }, [prefs])
  useEffect(() => {
    write('active', local)
  }, [local])
  useEffect(() => {
    // Reloading an unchanged local game must not re-add a deleted archive.
    if ((live.id && !live.room) || current === restored) return
    if (archive(live.room ? { ...current, side: live.room.side || 1 } : current) === false)
      say('存档失败，请导出棋谱备份')
    if (current.mode === 'puzzle' && current.result?.winner === 1) {
      write('solved', [...new Set([...read<number[]>('solved', []), current.puzzle!])])
    }
  }, [current])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (learn) {
        if (e.key === 'Escape') leaveTraining()
        return
      }
      if (editing || inReport) {
        if (e.key === 'Escape') {
          if (editing) edit(undefined)
          else leaveReport()
        }
        return
      }
      if (e.key === 'Escape') {
        if (selected < 0 && !hint && !busy) {
          if (focus) exitFocus()
          if (study) setStudy(undefined)
        }
        reset()
      }
      if (study || focus) return
      if (e.key === 'ArrowLeft' && index) go(index - 1)
      if (e.key === 'ArrowRight' && index < last) go(index + 1)
    }
    document.addEventListener('keydown', press)
    return () => {
      document.removeEventListener('keydown', press)
    }
  }, [index, last, focus, study, selected, hint, busy, editing, inReport, learn])
  useEffect(() => {
    if (live.id || !local.since || local.result || !local.minutes) return
    const t = setInterval(() => setLocal((game) => timeout(game)), 250)
    return () => clearInterval(t)
  }, [live.id, local.since, local.minutes, local.result])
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
    if (prev.id !== current.id && live.room && prev.mode === 'room' && prev.result) {
      toLive()
      say('已交换先后手，红方先行')
    }
    if (current.result && !prev.result && !review) leaveTraining()
    if (current.result && !prev.result && ['draw', 'resign', 'salute', 'watch'].includes(modal)) show('')
    if (prev.id === current.id && current.steps.length > prev.steps.length) {
      const m = current.steps.at(-1)!.move!
      if (prefs.sound) sound(!!prev.steps.at(-1)!.board[m.to])
      if (!review && !study) reset()
      if (!review && prefs.haptic && (current.mode === 'local' || turn(prev) === mine))
        navigator.vibrate?.(prev.steps.at(-1)!.board[m.to] ? 25 : 10)
    }
  }, [current])
  useEffect(() => {
    if (current.result && !review) {
      if (modal === 'position' || modal === 'save') show('')
      setStudy(undefined)
      setFocus(false)
      reset()
    }
  }, [current.result?.reason, review])
  useEffect(() => {
    if (live.room?.joined && modal === 'invite') {
      show('')
      say('双方已就座 · 红方先行')
    }
  }, [live.room?.joined])
  useEffect(() => {
    if (resume) toLive()
  }, [resume])
  const thinking = useOpponent(local, setLocal, !!live.id || !!resume)
  useForecast({
    busy,
    game: g,
    index: study ? study.steps.length - 1 : index,
    study,
    setBusy,
    suggest,
    say,
  })
  async function start(options: Options, position?: Position) {
    if (live.room?.joined && !live.room.watching && !live.room.game.result) throw Error()
    if (options.mode === 'room') {
      const r = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      })
      if (!r.ok) throw new Error()
      const { id } = await r.json()
      live.enter(id)
      toLive()
      show('invite')
      return
    }
    live.enter('')
    setLocal(create(options, position))
    toLive()
  }
  function enter(id: string) {
    toLive()
    live.enter(id)
  }
  function loadPuzzle(i: number) {
    void start({ ...defaults, mode: 'puzzle', puzzle: i, minutes: 0 })
  }
  function studyMove(move: Move) {
    if (!tree) return
    if (synced) {
      discuss({ move })
      return
    }
    const next = extend(tree, move)
    if (next === tree) return
    if (prefs.sound) sound(!!board[move.to])
    reset()
    setStudy(next)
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
    if (!study && live.status) {
      say(live.status)
      return
    }
    if (!study && (review || cursor !== null)) {
      say('正在回看棋谱')
      return
    }
    if (study?.result) return
    if (!study && g.result) {
      dismiss('')
      return
    }
    if (!study && waiting) {
      show('invite')
      return
    }
    if (!study && room?.watching) {
      say('只读观战 · 可回看棋谱')
      return
    }
    if (!canMove) {
      say(thinking ? '玄策正在思考' : '等待对方落子')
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
    if (study) return studyMove(move)
    reset()
    if (room) live.send({ move })
    else setLocal(makeMove(g, move))
  }
  function run(a: string) {
    if (a === 'quit') {
      enter('')
      return
    }
    if (a === 'end') {
      dismiss('')
      return
    }
    if (a === 'hall' && room?.watching) {
      enter('')
      show('hall')
      return
    }
    if (a === 'invite' && room?.joined) {
      show('hall')
      return
    }
    if (a === 'draw' && offer) {
      answer()
      return
    }
    if (a === 'study' && synced) {
      setStudy(undefined)
      go(last)
      dismiss('')
      return
    }
    if (a === 'study') {
      reset()
      auto(false)
      setStudy(study ? undefined : line.slice(0, preview).reduce(extend, openTree(g, index)))
      return
    }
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
    live.notice ||
    message ||
    (study
      ? ''
      : (!review && live.status) ||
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
                      : ''))
  return (
    <div
      className={[
        'app',
        prefs.night ? 'night' : 'day',
        learn ? 'learning' : editing || inReport ? 'research' : '',
        focus ? 'focused' : '',
        study && !editing && !learn ? 'studying' : '',
        hint && !study ? 'forecasting' : '',
      ].join(' ')}
    >
      {learn ? (
        <>
          <Scene
            prefs={prefs}
            puzzle={false}
            review={false}
            practicing
            learn={leaveTraining}
            show={show}
            toLive={leaveTraining}
            change={change}
            say={say}
            focusButton={focusButton}
          />
          <Training
            openId={lesson}
            store={training}
            prefs={prefs}
            exit={leaveTraining}
            puzzles={() => show('puzzles')}
            timed={!!current.since && !!current.minutes && !current.result}
          />
        </>
      ) : editing ? (
        <Editor
          origin={editing}
          flip={flip}
          numbers={prefs.numbers}
          reverse={() => reverse(!reversed)}
          active={active}
          leave={() => edit(undefined)}
          start={start}
        />
      ) : inReport ? (
        <ReviewDesk
          game={g}
          controller={controller}
          initialIndex={Math.min(last - 1, reportIndex!)}
          initialChoice={reportChoice}
          flip={flip}
          numbers={prefs.numbers}
          reverse={() => reverse(!reversed)}
          leave={leaveReport}
          train={(i, d) => {
            const card = cardFrom(g, i, d, today(), !!review)
            if (!card) return
            training.update((j) => addCard(j, card))
            reportAt(i)
            rememberChoice(0)
            enterTraining(card.id)
          }}
          trial={(i, line, choice) => {
            rememberChoice(choice)
            go(i)
            reportAt(i)
            setStudy(line.reduce(extend, openTree(g, i)))
          }}
        />
      ) : (
        <>
          <Scene
            prefs={prefs}
            puzzle={puzzle}
            learn={allowStudy ? () => enterTraining() : undefined}
            review={!!review}
            show={show}
            toLive={toLive}
            change={change}
            say={say}
            focusButton={focusButton}
            enterFocus={
              !study && !review && cursor === null
                ? () => {
                    reset()
                    auto(false)
                    setFocus(true)
                  }
                : undefined
            }
          />
          <main>
            {focus && (
              <FocusTools
                game={g}
                offset={room?.offset}
                flip={flip}
                exit={exitFocus}
                undo={room || undoDisabled ? undefined : () => run('undo')}
              />
            )}
            <div className="stage">
              <ChessBoard
                board={line.slice(0, preview).reduce(play, board)}
                selected={selected}
                last={preview ? line[preview - 1] : step.move}
                numbers={prefs.numbers}
                flip={flip}
                action={action}
                hint={
                  preview || selected >= 0 || busy || study?.result
                    ? undefined
                    : (hint ?? analysis?.reply)
                }
                threat={!!analysis && !hint}
                exposed={exposed}
                check={!preview && danger ? side : 0}
                legal={prefs.targets ? legal : []}
                canPick={(i) => canMove && board[i] * side > 0}
              />
              {status && (focus || study || !!hint) && (
                <div className="toast" role="status">
                  {status}
                </div>
              )}
            </div>
            {!focus && (
              <aside>
                <Duel
                  studying={!!study}
                  status={hint || study ? '' : status}
                  g={review ? { ...g, since: 0, steps: g.steps.slice(0, index + 1) } : g}
                  flip={flip}
                  offset={room?.offset}
                  room={room}
                  review={!!review}
                  open={() => show(review ? 'games' : puzzle ? 'puzzles' : 'new')}
                />
                {tree && study && analysis ? (
                  <StudyPanel
                    game={study}
                    analysis={analysis}
                    root={index}
                    together={
                      synced
                        ? {
                            last,
                            jump: (root) => discuss({ root }),
                            author: synced.by === mine ? '我' : (room?.opponent ?? '棋友'),
                            online: !!room?.online,
                            together: !!room?.together,
                          }
                        : undefined
                    }
                    selected={selected >= 0}
                    hint={hint}
                    busy={busy}
                    run={run}
                    alternatives={choices(tree)}
                    seek={(i) => {
                      reset()
                      if (synced) discuss({ depth: i - index })
                      else setStudy(rewind(tree, i))
                    }}
                    apply={studyMove}
                    timed={!!current.since && !!current.minutes}
                    targets={prefs.targets}
                  />
                ) : (
                  <>
                    {hint ? (
                      <Forecast line={line} board={board} preview={preview} view={view} close={reset} />
                    ) : (
                      <History
                        praise={prefs.quiet ? undefined : room?.praise}
                        report={controller.available ? openReport : undefined}
                        g={g}
                        index={index}
                        go={go}
                        playing={playing}
                        toggle={() => (playing ? auto(false) : go(index === last ? 0 : index, true))}
                      />
                    )}
                    <Actions
                      run={run}
                      draw={
                        !review && !room?.watching && !g.result && (room || g.mode === 'local')
                          ? offer
                            ? '撤回'
                            : '和棋'
                          : undefined
                      }
                      disableDraw={waiting || (!!room && !room.online) || cursor !== null}
                      disableUndo={undoDisabled}
                      allowStudy={allowStudy}
                      disableStudy={thinking && !review && cursor === null}
                      disableHint={
                        !hint &&
                        (busy ||
                          (live.id !== '' && !current.result) ||
                          (!review && !canMove) ||
                          (!!g.result && index === last))
                      }
                      over={!!g.result || waiting}
                      room={!!room}
                      seated={room?.joined}
                      watching={room?.watching}
                      ended={!!g.result}
                      canShare={!!room?.watch}
                      review={!!review}
                      back={cursor !== null}
                      puzzle={puzzle}
                    />
                  </>
                )}
              </aside>
            )}
          </main>
        </>
      )}
      {dialog && (
        <Modal
          key={dialog}
          fixed={dialog === 'resume'}
          close={close}
          name={titles[dialog] ?? resultText}
        >
          {dialog === 'resume' && (
            <>
              <p>此浏览器有一盘棋尚未结束。回座会接管原页面，棋钟仍在继续。</p>
              <button className="gold" onClick={() => enter(resume)}>
                回到棋桌
              </button>
            </>
          )}
          {dialog === 'position' && analysis && <PositionDetails analysis={analysis} edit={editor} />}
          {dialog === 'save' && tree && (
            <SaveStudy
              study={tree}
              close={() => {
                show('')
                say('已保存到棋谱库')
              }}
            />
          )}
          {dialog === 'new' && (
            <NewGame
              edit={allowStudy ? editor : undefined}
              initial={current}
              start={start}
              active={active}
            />
          )}
          {dialog === 'settings' && <Settings prefs={prefs} change={change} />}
          {dialog === 'watch' && room?.watch && (
            <>
              <p>
                {room.visibility === 2 ? '公开棋桌' : '仅凭观战链接进入'} · 延迟 15 秒 · {room.viewers}{' '}
                人观战
              </p>
              <ShareLink
                label="观战链接"
                url={location.origin + location.pathname + '?watch=' + room.watch}
              />
            </>
          )}
          {dialog === 'salute' && room && (
            <>
              <p>
                {room.opponent} · {room.online ? '同席' : '暂时离线'}
              </p>
              <div className="options">
                {availableNotes(!!g.result, last, turn(g) === mine).map((note) => (
                  <button
                    className="on"
                    key={note}
                    disabled={!room.online}
                    onClick={() => {
                      live.send({ note })
                      close()
                    }}
                  >
                    {note}
                  </button>
                ))}
              </div>
              {!g.result && <p>开局可以致意，轮到你时可赞赏对方刚走的妙手。每八秒一次。</p>}
              <button
                role="switch"
                className="switch"
                aria-checked={!!prefs.quiet}
                onClick={() => change('quiet')}
              >
                静音棋礼
                <i />
              </button>
            </>
          )}
          {dialog === 'hall' && <Hall enter={enter} room={live.room} start={start} />}
          {dialog === 'invite' && room && !room.joined && <Invitation room={room} id={live.id} />}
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
              locked={!allowStudy}
              edit={editor}
              select={(game) => {
                if (game.tree && !allowStudy) return
                toLive()
                inspect(game)
                if (game.tree) setStudy(restore(game))
                else seek(0)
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
          {dialog === 'offer' && offer && (
            <>
              <p>
                {offer.type === 'draw'
                  ? '棋友提议和棋，同意后本局将以和棋结束。计时仍在继续。'
                  : '棋友邀请再来一局，将交换先后手并沿用本局时限。'}
              </p>
              <div className="options">
                <button onClick={() => answer()}>拒绝</button>
                <button className="on" onClick={() => answer(true)}>
                  {offer.type === 'draw' ? '同意和棋' : '接受重赛'}
                </button>
              </div>
            </>
          )}
          {dialog === 'draw' && (
            <>
              <p>
                {room
                  ? '向棋友提议和棋，任一方落子即撤销提议。'
                  : '请双方确认，同意后本局将以和棋结束。'}
              </p>
              <div className="options">
                <button onClick={close}>继续对弈</button>
                <button
                  className="on"
                  disabled={!!room && !room.online}
                  onClick={() => {
                    if (room) live.send({ offer: 'draw' })
                    else {
                      const valid = timeout(g)
                      setLocal(valid.result ? valid : finish(g, 0, '双方议和'))
                    }
                    close()
                  }}
                >
                  {room ? '发送提议' : '双方同意'}
                </button>
              </div>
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
              <p className={room ? 'finish-caption' : ''}>
                {room && !room.watching ? '与 ' + room.opponent + ' · ' : ''}
                {g.result?.reason} · 共 {last} 手
              </p>
              {room && !room.watching && (
                <div className="courtesy">
                  {['承让', '后会有期'].map((note) => (
                    <button key={note} disabled={!room.online} onClick={() => live.send({ note })}>
                      {note}
                    </button>
                  ))}
                </div>
              )}
              {room && !room.watching && last > 0 && (
                <>
                  <button aria-label="共同复盘" className="together" onClick={joinStudy}>
                    <strong>共同复盘</strong>
                    <span>
                      {room.together
                        ? '棋友在席 · 一起摆棋'
                        : room.shared
                          ? room.shared.root
                            ? '继续第 ' + room.shared.root + ' 手后的变化'
                            : '继续开局变化'
                          : !prefs.quiet && room.praise?.length
                            ? '从「' + g.steps[room.praise.at(-1)!].label + '」看起'
                            : '一起摆变化'}
                    </span>
                  </button>
                </>
              )}
              {room && <ShareBook game={{ ...g, side: mine || 1 }} />}
              {room && live.notice && <p role="status">{live.notice}</p>}
              {controller.available && (
                <ReportStatus total={last} controller={controller} open={openReport} />
              )}
              {training.journal.cards.some((c) => c.gameId === g.id) && (
                <p className="practice-saved">已收录到「修习 · 实战再练」</p>
              )}
              {!puzzle && !room?.watching && (
                <button
                  className="gold rematch"
                  disabled={!!room && !room.online}
                  onClick={() => {
                    if (room) {
                      if (offer) answer()
                      else live.send({ offer: 'rematch' })
                    } else
                      void start(
                        { mode: g.mode, side: g.side, level: g.level, minutes: g.minutes },
                        g.custom ? { board: g.steps[0].board, side: g.startSide ?? 1 } : undefined,
                      )
                  }}
                >
                  {room
                    ? offer
                      ? '等待回应 · 撤回邀请'
                      : room.online
                        ? '换先再来一局'
                        : '棋友已离线'
                    : '再来一局'}
                </button>
              )}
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
                    else show(room ? 'hall' : 'new')
                  }}
                >
                  {puzzle ? (winner === 1 ? '下一关' : '重新挑战') : room ? '回棋馆' : '新对局'}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
