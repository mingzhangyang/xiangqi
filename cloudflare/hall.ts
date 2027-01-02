import { DurableObject } from 'cloudflare:workers'
import { type Env, frame, send, reject, respond, refused } from './runtime'
import { table, sit, grace, retention, inviteLifetime, type Table } from '../service/table.ts'
import { alias, delay } from '../service/gallery.ts'
import { matchmaking, type Ticket, type Rules } from '../service/queue.ts'
import type { HallData } from '../src/hall.ts'
import type { options } from '../service/protocol.ts'

type Entry = { user: string; queuedAt: number; rules?: Rules }
type Row = {
  id: string
  host: string
  guest: string | null
  minutes: number
  increment: number
  result: string | null
  ply: number
  game: string
  seed: string | null
  expires: number
}
export type IndexUpdate = {
  id: string
  game: string
  host: string
  guest: string
  result: string | null
  updated: number
  ply: number
  streams: { key: string; names: string[]; public: boolean; ended?: number; viewers: number }[]
}

// One serialized admission point for both matchmaking and invites. Gameplay
// never transits this object. Sockets and their metadata survive hibernation.
export class Hall extends DurableObject<Env> {
  private sql = this.ctx.storage.sql
  private tickets = new Map<WebSocket, Ticket>()
  private queue = matchmaking((a, b) => {
    if (!this.free(a.user) || !this.free(b.user) || this.full()) {
      for (const t of [a, b]) t.send({ error: '暂时无法入座，请返回棋馆。' })
      return
    }
    const t = table(a.user, a.minutes, 0)
    t.increment = a.increment
    t.matched = true
    sit(t, b.user)!.away = Date.now()
    this.create(t)
    for (const p of [a, b]) p.send({ found: t.id })
  })
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS desks(
 id TEXT PRIMARY KEY,host TEXT,guest TEXT,game TEXT,minutes INTEGER,increment INTEGER,
 result TEXT,ply INTEGER,updated INTEGER,expires INTEGER,seed TEXT);
 CREATE INDEX IF NOT EXISTS hosts ON desks(host);
 CREATE INDEX IF NOT EXISTS guests ON desks(guest);
 CREATE TABLE IF NOT EXISTS streams(key TEXT PRIMARY KEY,desk TEXT,names TEXT,public INTEGER,until INTEGER,expires INTEGER,viewers INTEGER);
 CREATE INDEX IF NOT EXISTS stream_desks ON streams(desk);
 CREATE INDEX IF NOT EXISTS desk_expiry ON desks(expires);
 CREATE INDEX IF NOT EXISTS stream_expiry ON streams(expires)`)
    const sockets = ctx.getWebSockets().map((ws) => ({ ws, a: ws.deserializeAttachment() as Entry }))
    for (const { ws, a } of sockets.sort((x, y) => x.a.queuedAt - y.a.queuedAt)) {
      if (a.rules && ws.readyState === 1) this.enqueue(ws, a, a.rules)
    }
    if (this.tickets.size) this.schedule()
  }
  private full() {
    return (
      Number(this.sql.exec('SELECT COUNT(*) n FROM desks WHERE expires>?', Date.now()).one().n) >= 500
    )
  }
  active(user: string): string {
    return String(
      this.sql
        .exec(
          'SELECT id FROM desks WHERE (host=? OR guest=?) AND guest IS NOT NULL AND result IS NULL AND expires>? LIMIT 1',
          user,
          user,
          Date.now(),
        )
        .toArray()[0]?.id ?? '',
    )
  }
  private free(user: string) {
    return !this.active(user) && !this.queue.has(user)
  }
  private create(t: Table) {
    // A matched pair may lose both connections before either opens the new desk.
    const expires = t.updated + (t.matched ? grace : inviteLifetime)
    this.sql.exec(
      'INSERT INTO desks VALUES (?,?,?,?,?,?,NULL,0,?,?,?)',
      t.id,
      t.seats[0].user,
      t.seats[1]?.user ?? null,
      t.game.id,
      t.game.minutes,
      t.increment,
      t.updated,
      expires,
      JSON.stringify(t),
    )
    this.schedule()
  }
  invite(user: string, config: NonNullable<ReturnType<typeof options>>) {
    if (!this.free(user) || this.full()) return null
    const old = this.sql.exec('SELECT id FROM desks WHERE host=? AND guest IS NULL', user).toArray()[0]
      ?.id as string | undefined
    const t = table(user, config.minutes, config.side)
    t.increment = config.increment
    t.visibility = config.visibility
    if (old) this.sql.exec('DELETE FROM desks WHERE id=?', old)
    this.create(t)
    return { id: t.id, old }
  }
  private get(id: string) {
    return this.sql
      .exec<Row>('SELECT * FROM desks WHERE id=? AND expires>?', id, Date.now())
      .toArray()[0]
  }
  seed(id: string, user: string): Table | null {
    const r = this.get(id)
    if (!r?.seed || (r.host !== user && r.guest !== user)) return null
    return JSON.parse(r.seed)
  }
  canEnter(user: string, id: string) {
    const active = this.active(user)
    return !!this.get(id) && (!active || active === id) && !this.queue.has(user)
  }
  // A retry with the same room and game is idempotent. A fresh reservation
  // tests both players in the same turn, without yielding to another request.
  update(x: IndexUpdate): boolean {
    const r = this.get(x.id)
    if (!r || r.host !== x.host || (r.guest && r.guest !== x.guest)) return false
    if (!r.guest || r.game !== x.game) {
      if ((r.guest && !r.result) || !this.free(x.host) || !this.free(x.guest)) return false
    }
    const expires = x.result ? x.updated + retention : Number.MAX_SAFE_INTEGER
    this.sql.exec(
      'UPDATE desks SET guest=?,game=?,result=?,ply=?,updated=?,expires=?,seed=NULL WHERE id=?',
      x.guest,
      x.game,
      x.result,
      x.ply,
      x.updated,
      expires,
      x.id,
    )
    for (const b of x.streams) {
      this.sql.exec(
        'INSERT OR REPLACE INTO streams VALUES (?,?,?,?,?,?,?)',
        b.key,
        x.id,
        JSON.stringify(b.names),
        Number(b.public),
        b.ended ? b.ended + delay : Number.MAX_SAFE_INTEGER,
        b.ended ? b.ended + retention : Number.MAX_SAFE_INTEGER,
        b.viewers,
      )
    }
    this.schedule()
    return true
  }
  watch(key: string, user: string) {
    if (!/^[a-f0-9]{40}$/.test(key) || !this.free(user)) return null
    return this.sql
      .exec('SELECT desk FROM streams WHERE key=? AND expires>?', key, Date.now())
      .toArray()[0]?.desk as string | undefined
  }
  list(user: string): { data: HallData; activeId?: string } {
    const now = Date.now()
    const rows = this.sql
      .exec<Row>(
        'SELECT * FROM desks WHERE (host=? OR guest=?) AND expires>? ORDER BY (guest IS NOT NULL AND result IS NULL) DESC, updated DESC LIMIT 8',
        user,
        user,
        now,
      )
      .toArray()
    const activeId = rows.find((r) => r.guest && !r.result)?.id
    const recent = rows.map((r) => ({
      id: r.id,
      minutes: r.minutes,
      increment: r.increment,
      ply: r.ply,
      result: r.result ?? undefined,
      opponent: r.guest ? alias(r.host === user ? r.guest : r.host) : '等待入座',
    }))
    const publicGames = this.sql
      .exec<{ key: string; names: string; viewers: number; minutes: number; increment: number }>(
        'SELECT key,names,viewers,minutes,increment FROM streams JOIN desks ON desks.id=streams.desk WHERE public=1 AND until>? AND desks.expires>? LIMIT 100',
        now,
        now,
      )
      .toArray()
      .map((r) => ({ ...r, names: JSON.parse(r.names) }))
    return { activeId, data: { name: alias(user), recent, publicGames } }
  }
  fetch(req: Request) {
    const user = req.headers.get('X-Yijing-User')!
    if (!this.free(user)) return refused('请先返回进行中的对局或取消原匹配。')
    const [client, ws] = Object.values(new WebSocketPair())
    ws.serializeAttachment({ user, queuedAt: Date.now() })
    this.ctx.acceptWebSocket(ws)
    this.schedule()
    return respond(client)
  }
  private enqueue(ws: WebSocket, a: Entry, rules: Rules) {
    const ticket: Ticket = {
      ...rules,
      user: a.user,
      send: (msg) => {
        send(ws, msg)
        if ('found' in msg || 'error' in msg) {
          this.tickets.delete(ws)
          ws.serializeAttachment({ ...a, rules: undefined })
          ws.close()
        }
      },
    }
    if (!this.free(a.user) || !this.queue.join(ticket)) return reject(ws, '已有匹配请求或队列已满。')
    this.tickets.set(ws, ticket)
    ws.serializeAttachment({ ...a, rules })
  }
  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const m = frame(ws, raw)
    if (!m || ws.readyState !== 1) return
    const t = this.tickets.get(ws)
    if (m.cancel) {
      this.webSocketClose(ws)
      send(ws, { cancelled: true })
      ws.close()
    } else if (t) {
      if (typeof m.ready === 'string') this.queue.ready(t, m.ready)
    } else {
      const { minutes, increment } = (m.queue ?? {}) as Rules
      if (![5, 15, 30].includes(minutes) || ![0, 3].includes(increment))
        return reject(ws, '匹配规则无效。')
      this.enqueue(ws, ws.deserializeAttachment(), { minutes, increment })
    }
    this.schedule()
  }
  webSocketClose(ws: WebSocket) {
    const t = this.tickets.get(ws)
    if (t) this.queue.leave(t)
    this.tickets.delete(ws)
    if (ws.readyState === 2) ws.close()
    this.schedule()
  }
  webSocketError(ws: WebSocket) {
    this.webSocketClose(ws)
  }
  private schedule() {
    let next = Math.min(
      Number(this.sql.exec('SELECT MIN(expires) n FROM desks').one().n ?? Infinity),
      Number(this.sql.exec('SELECT MIN(expires) n FROM streams').one().n ?? Infinity),
    )
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue
      const a = ws.deserializeAttachment() as Entry
      next = Math.min(
        next,
        this.tickets.get(ws)?.pair?.until ?? Infinity,
        a.rules ? Infinity : a.queuedAt + 10000,
      )
    }
    if (next < Number.MAX_SAFE_INTEGER) void this.ctx.storage.setAlarm(next)
    else void this.ctx.storage.deleteAlarm()
  }
  alarm() {
    const now = Date.now()
    this.queue.tick(now)
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Entry
      if (!a.rules && ws.readyState === 1 && now - a.queuedAt >= 10000) {
        this.webSocketClose(ws)
        reject(ws, '等待已结束，请重新匹配。')
      }
    }
    this.sql.exec('DELETE FROM desks WHERE expires<=?', now)
    this.sql.exec('DELETE FROM streams WHERE expires<=? OR desk NOT IN (SELECT id FROM desks)', now)
    this.schedule()
  }
}
