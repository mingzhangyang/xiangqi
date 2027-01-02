import { useState, useEffect, useRef } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { ChevronRight, Link2, Copy, Share2, Swords, Users, Check, LogIn, ArrowLeft } from 'lucide-react'
import { connect, type Room } from './room.ts'
import { type HallData, type Rules, pace } from './hall.ts'
import { formatTime, defaults, type Options } from './game.ts'
import './hall.css'

type Props = {
  room?: Room
  enter: (id: string) => void
  start: (o: Options & Rules) => Promise<void>
}
const unreachable = '无法连接棋馆，请检查网络和本站 Cookie。'
export function Hall({ room, enter, start }: Props) {
  const [data, load] = useState<HallData>()
  const [error, fail] = useState('')
  const [code, type] = useState('')
  const [privateRoom, choose] = useState(false)
  const [minutes, time] = useState(15)
  const [increment, add] = useState(0)
  const [visibility, permit] = useState(0)
  const [side, pick] = useState(0)
  const [pending, wait] = useState(false)
  const [search, setSearch] = useState('')
  const [elapsed, count] = useState(0)
  const socket = useRef<WebSocket | null>(null)
  const rules = { minutes, increment, visibility }
  useEffect(() => {
    const ac = new AbortController()
    async function fetchHall() {
      try {
        const r = await fetch('/api/hall', { signal: ac.signal })
        if (!r.ok) throw Error()
        load(await r.json())
        fail((e) => (e === unreachable ? '' : e))
      } catch {
        if (!ac.signal.aborted) fail(unreachable)
      }
    }
    // A hall left open in a background tab should not keep asking the server.
    function refresh() {
      if (!document.hidden) void fetchHall()
    }
    void fetchHall()
    const timer = setInterval(refresh, 12000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      ac.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      socket.current?.close()
      socket.current = null
    }
  }, [])
  useEffect(() => {
    if (!search) return
    function offline() {
      socket.current?.close()
      socket.current = null
      setSearch('')
      fail('网络已断开，已停止匹配。恢复后请检查是否已入座。')
    }
    window.addEventListener('offline', offline)
    const now = Date.now()
    const timer = setInterval(() => count(Date.now() - now), 1000)
    return () => {
      clearInterval(timer)
      window.removeEventListener('offline', offline)
    }
  }, [!!search])
  function match() {
    const ws = connect()
    socket.current = ws
    count(0)
    fail('')
    setSearch('正在连接')
    let cancelling = false
    ws.onopen = () => ws.send(JSON.stringify({ queue: rules }))
    ws.onmessage = (e) => {
      if (socket.current !== ws) return
      const msg = JSON.parse(e.data)
      if (msg.found) {
        socket.current = null
        enter(msg.found)
        return
      }
      if (msg.cancelled || msg.error) {
        socket.current = null
        setSearch('')
        fail(msg.error ?? '')
      } else if (msg.waiting) setSearch('静候棋友')
      else if (msg.check && !cancelling) ws.send(JSON.stringify({ ready: msg.check }))
    }
    ws.onclose = () => {
      if (socket.current !== ws) return
      socket.current = null
      setSearch('')
      fail('连接中断。请查看最近棋局，或重新匹配。')
    }
    return () => {
      cancelling = true
    }
  }
  const cancel = useRef<() => void>(undefined)
  if (search)
    return (
      <section className="seeking">
        <div className="boat" />
        <h3 role="status">{search}</h3>
        <p>{pace(rules)} · 随机执子</p>
        <time role="timer">{formatTime(elapsed)}</time>
        {elapsed >= 30000 && <p>暂未遇到同一时限的棋友。可以继续等，或取消后换个时限、邀请好友。</p>}
        <button
          className="gold"
          onClick={() => {
            cancel.current?.()
            const ws = socket.current
            if (ws?.readyState === 1) {
              ws.send(JSON.stringify({ cancel: true }))
              setSearch('正在取消')
            } else {
              ws?.close()
              socket.current = null
              setSearch('')
            }
          }}
        >
          取消匹配
        </button>
      </section>
    )
  const resume = data?.recent.find((g) => !g.result && g.opponent !== '等待入座')
  return (
    <section className="hall">
      <div className="hall-caption">
        <span>棋逢知己</span>
        <span>{data?.name && '我 · ' + data.name}</span>
      </div>
      {resume ? (
        <>
          <p>
            与 {resume.opponent} 的对局还在继续 · 第 {resume.ply} 手
          </p>
          <button className="gold" onClick={() => enter(resume.id)}>
            回到棋桌
          </button>
        </>
      ) : (
        <>
          <div className="hall-tabs">
            <button
              aria-pressed={!privateRoom}
              onClick={() => {
                choose(false)
                if (!minutes) time(15)
              }}
            >
              <Swords />
              快速匹配
            </button>
            <button aria-pressed={privateRoom} onClick={() => choose(true)}>
              <Users />
              邀请好友
            </button>
          </div>
          <h4>每方时限</h4>
          <div className="options">
            {(privateRoom ? [5, 15, 30, 0] : [5, 15, 30]).map((m) => (
              <button
                key={m}
                className={m === minutes ? 'on' : ''}
                onClick={() => {
                  time(m)
                  if (!m) add(0)
                }}
              >
                {m ? m + ' 分钟' : '不限时'}
              </button>
            ))}
          </div>
          {privateRoom && (
            <>
              <h4>我执</h4>
              <div className="options">
                {[0, 1, -1].map((v, i) => (
                  <button className={side === v ? 'on' : ''} key={v} onClick={() => pick(v)}>
                    {['随机', '红先', '黑后'][i]}
                  </button>
                ))}
              </div>
              <h4>观战权限 · 延迟 15 秒</h4>
              <div className="options">
                {['不开放', '凭链接', '公开'].map((v, i) => (
                  <button key={v} className={visibility === i ? 'on' : ''} onClick={() => permit(i)}>
                    {v}
                  </button>
                ))}
              </div>
            </>
          )}
          {minutes > 0 && (
            <button
              className="switch"
              role="switch"
              aria-checked={!!increment}
              onClick={() => add(increment ? 0 : 3)}
            >
              每手加 3 秒<i />
            </button>
          )}
          <button
            className="gold"
            disabled={!data || pending}
            onClick={async () => {
              if (!privateRoom) {
                cancel.current = match()
                return
              }
              wait(true)
              try {
                await start({ ...defaults, ...rules, mode: 'room', side })
              } catch {
                fail('创建失败，请检查连接或回到进行中的棋局。')
                wait(false)
              }
            }}
          >
            {privateRoom ? (
              <>
                <Link2 />
                创建棋室
              </>
            ) : (
              <>
                <Swords />
                开始匹配
              </>
            )}
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const id = code
                .trim()
                .replace(/^.*[?&]room=/, '')
                .split(/[&#]/)[0]
                .replace(/\s/g, '')
                .toUpperCase()
              if (!/^[A-F0-9]{12}$/.test(id)) return fail('请填写 12 位房间号或邀请链接。')
              enter(id)
            }}
          >
            <input
              aria-label="房间号或邀请链接"
              placeholder="房间号或邀请链接"
              value={code}
              onChange={(e) => type(e.target.value)}
            />
            <button disabled={!code.trim()}>
              <LogIn />
              入座
            </button>
          </form>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!resume && !!data?.publicGames.length && (
        <>
          <h4>公开棋桌 · 延迟 15 秒</h4>
          {data.publicGames.map((g) => (
            <button key={g.key} className="hall-row" onClick={() => enter('watch:' + g.key)}>
              <b>{g.names.join(' 对 ')}</b>
              <small>{pace(g)}</small>
              <span>观战 · {g.viewers}</span>
            </button>
          ))}
        </>
      )}
      {!resume && !!data?.recent.length && (
        <>
          <h4>最近棋桌 · 24 小时内</h4>
          {data.recent.map((g) => (
            <button key={g.id} className="hall-row" onClick={() => enter(g.id)}>
              <b>{g.opponent}</b>
              <small>{pace(g)}</small>
              <span>{g.result || '回座'}</span>
              <ChevronRight />
            </button>
          ))}
        </>
      )}
      {room && !resume && (
        <button className="hall-row" onClick={() => enter('')}>
          <ArrowLeft />
          返回本机对局
        </button>
      )}
    </section>
  )
}

export function ShareLink({ url, label }: { url: string; label: string }) {
  const [feedback, set] = useState('')
  const field = useRef<HTMLInputElement>(null)
  return (
    <>
      <div className="qr">
        <QRCodeSVG value={url} marginSize={4} size={156} fgColor="#163e37" title={label + '二维码'} />
      </div>
      <div className="options">
        <button
          className="on"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              set('已复制')
            } catch {
              set('请长按复制')
              requestAnimationFrame(() => field.current?.select())
            }
          }}
        >
          {feedback === '已复制' ? <Check /> : <Copy />}
          {feedback || '复制' + label}
        </button>
        {typeof navigator.share === 'function' && (
          <button
            onClick={async () => {
              try {
                await navigator.share({ title: '弈境 · ' + label, url })
              } catch (e) {
                if ((e as Error).name !== 'AbortError') set('请长按复制')
              }
            }}
          >
            <Share2 />
            分享
          </button>
        )}
      </div>
      {feedback === '请长按复制' && (
        <input readOnly ref={field} value={url} onFocus={(e) => e.target.select()} />
      )}
    </>
  )
}
export function Invitation({ room, id }: { room: Room; id: string }) {
  return (
    <div className="invitation">
      <h3>静候好友入座</h3>
      <p>
        我执{room.side === 1 ? '红' : '黑'} · {pace({ ...room.game, increment: room.increment })} ·
        坐定起钟
      </p>
      <code>{id.match(/.{4}/g)?.join(' ')}</code>
      <ShareLink url={location.origin + location.pathname + '?room=' + id} label="邀请链接" />
      <p>
        {room.visibility === 2
          ? '公开观战 · 延迟 15 秒'
          : room.visibility === 1
            ? '凭专属链接观战'
            : '不开放观战'}{' '}
        · 空席保留一小时
        <br />
        房间号与二维码仅发给对手
      </p>
    </div>
  )
}
