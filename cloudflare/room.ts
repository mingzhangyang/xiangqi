import { DurableObject } from 'cloudflare:workers'
import { type Table, retention, expired, settle, sit } from '../service/table.ts'
import { nextAlarm, releaseStamp } from '../service/alarms.ts'
import { type Broadcast, record } from '../service/gallery.ts'
import { audienceFrame, playerFrame, command } from '../service/protocol.ts'
import { type Env, hall, frame, respond, send, reject, refused } from './runtime'
import type { IndexUpdate } from './hall'

type Peer = {
  user: string
  watch?: string
  together?: string
  replaced?: boolean
  start: number
  budget: number
}
const peer = (ws: WebSocket) => ws.deserializeAttachment() as Peer

// Only one room writes this SQLite database. Keep long games below the SQL
// row limit. Pending directory updates are replayed on alarm after a failure.
export class ChessRoom extends DurableObject<Env> {
  private sql = this.ctx.storage.sql
  private sent = new Map<string, string>()
  private current?: Table
  private pending?: Table
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS snapshots(kind TEXT,part INTEGER,body TEXT,PRIMARY KEY(kind,part))',
    )
    this.current = this.read('current')
    this.pending = this.read('pending')
    ctx.blockConcurrencyWhile(async () => {
      const replay = !!this.pending
      if (replay) await this.flush()
      const t = this.current
      if (!t) return
      let changed = false
      for (const s of t.seats) {
        if (s.away === undefined && !this.player(s.user)) {
          s.away = Date.now()
          changed = true
        }
      }
      if (changed) {
        t.offer = undefined
        t.rev++
        this.save(t)
      }
      // Do not replace an alarm which is waking a hibernated room.
      if (changed || replay) this.schedule(t)
    })
  }
  private read(kind: string): Table | undefined {
    const raw = this.sql
      .exec('SELECT body FROM snapshots WHERE kind=? ORDER BY part', kind)
      .toArray()
      .map((row) => row.body)
      .join('')
    if (raw) return JSON.parse(raw)
  }
  private write(kind: string, t?: Table) {
    this.sql.exec('DELETE FROM snapshots WHERE kind=?', kind)
    if (t) {
      const raw = JSON.stringify(t)
      for (let i = 0; i < raw.length; i += 400000)
        this.sql.exec('INSERT INTO snapshots VALUES(?,?,?)', kind, i, raw.slice(i, i + 400000))
    }
  }
  private save(t: Table) {
    this.current = t
    this.write('current', t)
  }
  private sockets() {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === 1 && !peer(ws).replaced)
  }
  private player(user: string) {
    return this.sockets().find((ws) => !peer(ws).watch && peer(ws).user === user)
  }
  private viewers(key?: string) {
    return key ? this.sockets().filter((ws) => peer(ws).watch === key) : []
  }
  private publish(t: Table) {
    const count = this.viewers(t.casts?.[0]?.key).length
    for (const s of t.seats) {
      const ws = this.player(s.user)
      if (!ws) continue
      const other = t.seats.find((x) => x !== s)
      const remote = other && this.player(other.user)
      send(ws, playerFrame(t, s, count, !!remote && peer(remote).together === t.game.id))
    }
  }
  private relay(b: Broadcast, now: number) {
    const group = this.viewers(b.key)
    if (!group.length) {
      this.sent.delete(b.key)
      return
    }
    const stamp = releaseStamp(b, now, group.length)
    if (this.sent.get(b.key) === stamp) return
    this.sent.set(b.key, stamp)
    const data = audienceFrame(b, group.length, now)
    for (const ws of group) send(ws, data)
  }
  private async flush() {
    const t = this.pending
    if (!t) return true
    const x: IndexUpdate = {
      id: t.id,
      game: t.game.id,
      host: t.seats[0].user,
      guest: t.seats[1].user,
      result: t.game.result?.reason ?? null,
      updated: t.updated,
      ply: t.game.steps.length - 1,
      streams: (t.casts ?? []).map((b) => ({
        key: b.key,
        names: b.names,
        public: t.visibility === 2,
        ended: b.ended,
        viewers: this.viewers(b.key).length,
      })),
    }
    const ok = await hall(this.env).update(x)
    if (ok) this.save(t)
    this.write('pending')
    this.pending = undefined
    return ok
  }
  private async commit(t: Table, index = false) {
    record(t)
    if (index) {
      this.pending = t
      this.write('pending', t)
      await this.ctx.storage.setAlarm(Date.now() + 5000)
      if (!(await this.flush())) {
        if (this.current) this.schedule(this.current)
        return false
      }
    } else this.save(t)
    this.schedule(t)
    return true
  }
  // Auto-responses keep idle rooms hibernatable. Detect half-open sockets
  // even in an untimed game when the usual close event has not arrived.
  private idleAt(ws: WebSocket) {
    return (
      Math.max(peer(ws).start, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0) + 90000
    )
  }
  private schedule(t: Table) {
    const now = Date.now()
    const sockets = this.sockets()
    const streams = new Set(sockets.flatMap((ws) => peer(ws).watch ?? []))
    // A move, reconnect or RPC may have crossed a release boundary before the
    // alarm ran. Deliver that frame before replacing the previous alarm.
    for (const b of t.casts ?? []) this.relay(b, now)
    const next = nextAlarm(t, now, streams, Math.min(...sockets.map((ws) => this.idleAt(ws))))
    if (Number.isFinite(next)) void this.ctx.storage.setAlarm(next)
    else void this.ctx.storage.deleteAlarm()
  }
  private async clear() {
    this.current = this.pending = undefined
    for (const ws of this.sockets()) reject(ws, '该棋室已失效。')
    // Drop the entire per-room database, including idle SQL metadata.
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }
  cancel() {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (!this.current || this.current.seats.length === 1) await this.clear()
    })
  }
  ply() {
    return (this.current?.game.steps.length ?? 1) - 1
  }
  fetch(req: Request) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const id = new URL(req.url).pathname.slice(1)
      const user = req.headers.get('X-Yijing-User')!
      const watch = req.headers.get('X-Yijing-Watch') ?? undefined
      const lobby = hall(this.env)
      const t = structuredClone(this.current ?? (await lobby.seed(id, user)))
      if (!t || expired(t, Date.now())) return refused('该棋室不存在或已失效。')
      const finished = settle(t)
      let first = false
      const b = watch ? t.casts?.find((b) => b.key === watch) : undefined
      if (watch) {
        if (!b || t.seats.some((s) => s.user === user) || (b.ended && b.ended + retention <= Date.now()))
          return refused('观战链接不可用。')
      } else {
        let seat = t.seats.find((s) => s.user === user)
        if (!seat) {
          if (t.seats.length !== 1) return refused('棋室已满，请使用原浏览器回座。')
          if (!this.player(t.seats[0].user)) return refused('房主暂未就座，请稍后刷新。')
          seat = sit(t, user)!
          first = true
        }
        seat.away = undefined
      }
      const previous = this.sockets().find((ws) => peer(ws).user === user && peer(ws).watch === watch)
      if (previous) {
        previous.serializeAttachment({ ...peer(previous), replaced: true })
        reject(previous, watch ? '已在另一个页面观战。' : '此席位已在另一个页面打开。')
      }
      const [client, ws] = Object.values(new WebSocketPair())
      ws.serializeAttachment({ user, watch, start: Date.now(), budget: 40 })
      this.ctx.acceptWebSocket(ws)
      if (watch) this.sent.delete(watch)
      if (!(await this.commit(t, finished || first || !!watch || (!this.current && !!t.matched)))) {
        ws.serializeAttachment({ ...peer(ws), replaced: true })
        reject(ws, '棋手已有其他对局或正在匹配。')
        return respond(client)
      }
      this.publish(t)
      return respond(client)
    })
  }
  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const a = peer(ws)
      if (!a || a.replaced || ws.readyState !== 1 || !this.current) return
      const now = Date.now()
      if (now - a.start >= 1000) {
        a.start = now
        a.budget = 40
      }
      if (--a.budget < 0) return reject(ws, '操作过快，请刷新。')
      ws.serializeAttachment(a)
      const m = frame(ws, raw)
      if (!m || m.id || m.watch) return
      if (typeof m.ping === 'number') return send(ws, { pong: m.ping, now })
      const t = structuredClone(this.current)
      if (expired(t, now)) return this.clear()
      if (settle(t, now)) {
        await this.commit(t, true)
        this.publish(t)
      }
      if (a.watch) {
        const b = t.casts?.find((b) => b.key === a.watch)
        if (m.sync && b) send(ws, audienceFrame(b, this.viewers(b.key).length))
        return
      }
      const seat = t.seats.find((s) => s.user === a.user)
      if (!seat || this.player(a.user) !== ws) return
      const other = t.seats.find((s) => s !== seat)
      const remote = other && this.player(other.user)
      if (m.sync)
        return send(
          ws,
          playerFrame(
            t,
            seat,
            this.viewers(t.casts?.[0]?.key).length,
            !!remote && peer(remote).together === t.game.id,
          ),
        )
      const before = t.game
      const change = command(t, seat, m)
      if (change.together !== undefined)
        ws.serializeAttachment({ ...a, together: change.together ? t.game.id : undefined })
      if (change.publish || change.persist) {
        const index = before.id !== t.game.id || (!!t.game.result && !!change.publish)
        if (!(await this.commit(t, index))) return send(ws, { info: '棋友已有其他对局或正在匹配。' })
      }
      if (change.publish) this.publish(t)
      if (change.self) send(ws, change.self)
      if (change.other) send(remote, change.other)
      if (change.refresh) this.publish(t)
    })
  }
  webSocketClose(ws: WebSocket) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const a = peer(ws)
      if (ws.readyState === 2) ws.close()
      const t = this.current
      if (!a || !t || a.replaced) return
      ws.serializeAttachment({ ...a, replaced: true })
      const finished = settle(t)
      if (!a.watch) {
        const seat = t.seats.find((s) => s.user === a.user)
        if (!seat || this.player(a.user)) return
        seat.away = Date.now()
        if (t.offer) t.rev++
        t.offer = undefined
      }
      await this.commit(t, finished || !!a.watch)
      this.publish(t)
    })
  }
  webSocketError(ws: WebSocket) {
    return this.webSocketClose(ws)
  }
  alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (this.pending) await this.flush()
      const t = this.current
      if (!t) return
      const now = Date.now()
      if (expired(t, now)) return this.clear()
      const finished = settle(t, now)
      let attendance = false
      for (const ws of this.sockets()) {
        if (this.idleAt(ws) > now) continue
        const a = peer(ws)
        ws.serializeAttachment({ ...a, replaced: true })
        ws.close(4001, 'heartbeat')
        if (!a.watch) {
          const seat = t.seats.find((s) => s.user === a.user)
          if (seat) seat.away = now
          if (t.offer) t.rev++
          t.offer = undefined
        }
        attendance = true
      }
      const size = t.casts?.length
      if (t.casts)
        t.casts = t.casts.filter((b) => {
          if (b.ended && b.ended + retention <= now) {
            this.sent.delete(b.key)
            for (const ws of this.viewers(b.key)) reject(ws, '观战已结束。')
            return false
          }
          return true
        })
      if (finished || attendance || size !== t.casts?.length) {
        await this.commit(t, t.seats.length === 2)
        this.publish(t)
      } else this.schedule(t)
    })
  }
}
