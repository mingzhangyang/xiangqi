import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  X,
  Cpu,
  Users,
  Link2,
  ChevronRight,
  Check,
  Download,
  Trophy,
  ScrollText,
  LoaderCircle,
} from 'lucide-react'
import { type Game, type Options, modes, levels, title } from './game.ts'
import { puzzles } from './puzzles.ts'
import { sideName } from './engine.ts'
import { read, download } from './util.ts'

export function Modal({
  name,
  close,
  children,
}: {
  name: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      aria-label={name}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialog">
        <div className="modal-title">
          <h2>{name}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function NewGame({
  initial,
  start,
  active,
}: {
  initial: Options
  start: (o: Options) => Promise<void>
  active: boolean
}) {
  const [o, set] = useState<Options>({
    mode: initial.mode === 'puzzle' ? 'ai' : initial.mode,
    side: initial.side,
    level: initial.level,
    minutes: initial.mode === 'puzzle' ? 15 : initial.minutes,
  })
  const offline =
    document.documentElement.hasAttribute('data-offline') ||
    location.protocol === 'file:' ||
    import.meta.env.DEV
  const [pending, wait] = useState(false)
  const [error, fail] = useState('')
  const update = (patch: Partial<Options>) => set({ ...o, ...patch })
  return (
    <>
      <div className="options types">
        {(
          [
            ['ai', Cpu],
            ['local', Users],
            ['room', Link2],
          ] as const
        )
          .filter(([mode]) => !offline || mode !== 'room')
          .map(([mode, I]) => (
            <button className={o.mode === mode ? 'on' : ''} key={mode} onClick={() => update({ mode })}>
              <I />
              {modes[mode]}
            </button>
          ))}
      </div>
      {o.mode === 'ai' && (
        <>
          <h4>棋力等级</h4>
          <div className="options">
            {levels.map((l, level) => (
              <button
                key={l}
                className={o.level === level ? 'on' : ''}
                onClick={() => update({ level })}
              >
                {l}
              </button>
            ))}
          </div>
        </>
      )}
      {o.mode !== 'local' && (
        <>
          <h4>执子选择</h4>
          <div className="options">
            {[1, -1, 0].map((s) => (
              <button key={s} className={o.side === s ? 'on' : ''} onClick={() => update({ side: s })}>
                {s === 1 ? '执红先行' : s === -1 ? '执黑后行' : '随机'}
              </button>
            ))}
          </div>
        </>
      )}
      <h4>每方时限</h4>
      <div className="options">
        {[0, 5, 15, 30].map((minutes) => (
          <button
            key={minutes}
            className={o.minutes === minutes ? 'on' : ''}
            onClick={() => update({ minutes })}
          >
            {minutes ? minutes + ' 分钟' : '不限时'}
          </button>
        ))}
      </div>
      {o.mode === 'room' && <p>创建棋室后，将邀请链接发给能访问本站的好友。</p>}
      {active && <p>开始后将离开当前对局，已走的棋步会存入棋谱库。</p>}
      {error && <p>{error}</p>}
      <button
        className="gold"
        disabled={pending}
        onClick={async () => {
          wait(true)
          try {
            await start({
              ...o,
              side: o.mode === 'local' ? 1 : o.side || (Math.random() < 0.5 ? 1 : -1),
            })
          } catch {
            fail('暂时无法创建棋室，请检查服务器连接。')
            wait(false)
          }
        }}
      >
        {pending ? <LoaderCircle /> : o.mode === 'room' ? '创建棋室' : '开始对弈'}
      </button>
    </>
  )
}
export function PuzzleList({ choose }: { choose: (i: number) => void }) {
  const solved = read<number[]>('solved', [])
  return (
    <>
      <p>执红先行，在限定步数内取胜。黑方会寻找能抵挡攻势的应手。</p>
      <div className="list">
        {puzzles.map((p, i) => (
          <button key={p.title} onClick={() => choose(i)}>
            <em>0{i + 1}</em>
            <strong>{p.title}</strong>
            {solved.includes(i) && <Trophy size={17} />}
            <small>{p.limit} 步杀</small>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    </>
  )
}
export function Library({ select }: { select: (g: Game) => void }) {
  const list = read<Game[]>('games', [])
  return list.length ? (
    <>
      <p>本机保留最近 25 局，选择棋局可逐手回放。</p>
      <div className="list">
        {list.map((g) => (
          <div key={g.id}>
            <button onClick={() => select(g)}>
              <ScrollText />
              <span>
                {title(g)}
                <small>
                  {g.steps.length - 1} 手 ·{' '}
                  {g.result ? (g.result.winner ? sideName(g.result.winner) + '胜' : '和棋') : '未完'}
                </small>
              </span>
            </button>
            <button aria-label="导出棋谱" className="icon" onClick={() => download(g)}>
              <Download size={17} />
            </button>
          </div>
        ))}
      </div>
    </>
  ) : (
    <div className="blank">
      <ScrollText />
      <p>还没有棋谱。落下第一子后，本局将自动保存在这里。</p>
    </div>
  )
}
export function Invite({ joined }: { joined: boolean }) {
  const [copied, set] = useState(false)
  return (
    <>
      <p>
        {joined
          ? '好友已入座。刷新当前页面可重新连接棋室。'
          : '等待好友入座。请把链接发给好友，红方先行。'}
      </p>
      <input readOnly value={location.href} onFocus={(e) => e.target.select()} />
      <button
        className="gold"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(location.href)
            set(true)
          } catch {
            document.querySelector('input')?.select()
          }
        }}
      >
        {copied ? (
          <>
            <Check />
            已复制
          </>
        ) : (
          <>
            <Link2 />
            复制邀请链接
          </>
        )}
      </button>
    </>
  )
}
export function Settings({
  prefs,
  change,
}: {
  prefs: Record<string, boolean>
  change: (k: string) => void
}) {
  return (
    <>
      {Object.entries({
        night: '月夜山居 · 深色主题',
        sound: '落子音效',
        ...('vibrate' in navigator ? { haptic: '落子振动' } : {}),
        numbers: '棋盘路数',
        targets: '合法落点',
        ...(prefs.night ? { motion: '背景流萤' } : {}),
      }).map(([k, name]) => (
        <button
          key={k}
          role="switch"
          aria-checked={!!prefs[k]}
          className="switch"
          onClick={() => change(k)}
        >
          {name}
          <i />
        </button>
      ))}
      <details>
        <summary>对局规则</summary>
        <p>
          红方先行，落下第一子后开始计时。每方独立计时，超时判负。不限时对局显示累计用时。回看棋谱不暂停对局。
        </p>
        <p>
          将死或困毙对手即胜。简化和棋规则为同一局面三次出现，或连续六十回合未吃子。暂不单独裁定长将、长捉。
        </p>
        <p>好友棋室限两席，需双方能访问同一服务器。请在原标签页刷新重连，服务器重启后棋室失效。</p>
      </details>
    </>
  )
}
