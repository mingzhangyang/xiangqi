import { revise } from './src/shared.ts'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import { type Table, type Seat, apply, table, settle, sit, expired, grace } from './service/table.ts'
import { openStore } from './service/store.ts'

import { matchmaking, type Ticket } from './service/queue.ts'
import { alias, delay, project, type Broadcast } from './service/gallery.ts'
import { availableNotes } from './src/hall.ts'
import { turn } from './src/game.ts'

const viewers = new Map<Broadcast, Map<string, WebSocket>>()
const sent = new WeakMap<Broadcast, string>()
function audience(b?: Broadcast) {
  return b ? (viewers.get(b)?.size ?? 0) : 0
}
function relay(b: Broadcast, force = false) {
  const group = viewers.get(b)
  if (!group) return
  const now = Date.now()
  const stamp =
    b.times.findLastIndex((t) => t <= now - delay) + '/' + !!(b.ended && b.ended <= now - delay)
  if (!force && sent.get(b) === stamp) return
  sent.set(b, stamp)
  const game = project(b, now)
  for (const ws of group.values())
    emit(ws, {
      game,
      now,
      side: 0,
      watching: true,
      names: b.names,
      viewers: group.size,
      joined: true,
      delay,
    })
}
function attendance(t: Table, b: Broadcast) {
  if (t.casts?.[0] === b) for (const s of t.seats) emit(sockets.get(s), { count: audience(b) })
  if (audience(b)) relay(b, true)
  else viewers.delete(b)
}
function stop(b: Broadcast) {
  for (const ws of viewers.get(b)?.values() ?? []) reject(ws, '观战已结束。')
  viewers.delete(b)
}
const queue = matchmaking((a, b) => {
  if (rooms.size >= 500 || active(a.user) || active(b.user)) {
    for (const x of [a, b]) x.send({ error: '暂时无法入座，请返回棋馆。' })
    return
  }
  const t = table(a.user, a.minutes, 0)
  t.matched = true
  t.increment = a.increment
  sit(t, b.user)!.away = Date.now()
  save(t)
  for (const x of [a, b]) x.send({ found: t.id })
})
const { rooms, save, remove } = openStore()
const studying = new WeakMap<WebSocket, string>()
const sockets = new Map<Seat, WebSocket>()
function identity(req: IncomingMessage) {
  const token = req.headers.cookie?.match(/(?:^|; *)yj_session=([a-f0-9]{64})(?:;|$)/)?.[1]
  return token && createHash('sha256').update(token).digest('hex')
}
function sameSite(req: IncomingMessage) {
  try {
    const origin = new URL(req.headers.origin!)
    return process.env.YIJING_ORIGIN
      ? origin.origin === process.env.YIJING_ORIGIN
      : origin.host === req.headers.host && ['http:', 'https:'].includes(origin.protocol)
  } catch {
    return false
  }
}
function active(user: string) {
  return [...rooms.values()].find(
    (t) => !t.game.result && t.seats.length === 2 && t.seats.some((s) => s.user === user),
  )
}
const types: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain',
}
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  const path = req.url?.split('?')[0]
  const user = identity(req)
  if ((path === '/' || path === '/index.html') && !user) {
    const secure =
      req.headers['x-forwarded-proto'] === 'https' || process.env.YIJING_ORIGIN?.startsWith('https://')
        ? '; Secure'
        : ''
    res.setHeader(
      'Set-Cookie',
      'yj_session=' +
        randomBytes(32).toString('hex') +
        '; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000' +
        secure,
    )
  }
  if (path === '/api/seat') {
    return res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ active: user ? (active(user)?.id ?? '') : '' }))
  }
  if (path === '/api/hall' && user) {
    const publicGames = [...rooms.values()]
      .filter((t) => t.visibility === 2)
      .flatMap((t) =>
        (t.casts ?? [])
          .filter((b) => !b.ended || b.ended + delay > Date.now())
          .map((b) => ({
            key: b.key,
            names: b.names,
            viewers: audience(b),
            minutes: b.game.minutes,
            increment: t.increment,
          })),
      )
    const recent = [...rooms.values()]
      .filter((t) => t.seats.some((s) => s.user === user))
      .sort((a, b) => Number(!!a.game.result) - Number(!!b.game.result) || b.updated - a.updated)
      .slice(0, 8)
      .map((t) => {
        const opponent = t.seats.find((s) => s.user !== user)
        const g = t.game
        return {
          id: t.id,
          minutes: g.minutes,
          increment: t.increment,
          opponent: opponent ? alias(opponent.user) : '等待入座',
          ply: g.steps.length - 1,
          result: g.result?.reason,
        }
      })
    return res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ name: alias(user), recent, publicGames }))
  }
  if (path === '/api/rooms' && req.method === 'POST') {
    if (!user || !sameSite(req)) return res.writeHead(403).end()
    if (rooms.size >= 500 || active(user)) return res.writeHead(409).end()
    let minutes, side, increment, visibility
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1024) throw Error()
      }
      ;({ minutes, side, increment = 0, visibility = 0 } = JSON.parse(raw))
      if (
        ![0, 1, 2].includes(visibility) ||
        !(minutes ? [0, 3] : [0]).includes(increment) ||
        ![1, -1, 0].includes(side) ||
        ![0, 5, 15, 30].includes(minutes)
      )
        throw Error()
    } catch {
      return res.writeHead(400).end()
    }
    if (active(user) || queue.has(user)) return res.writeHead(409).end()
    const existing = [...rooms.values()].find((t) => t.seats.length === 1 && t.seats[0].user === user)
    if (existing) retire(existing)
    const t = table(user, minutes, side)
    t.visibility = visibility
    t.increment = increment
    save(t)
    res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: t.id }))
    return
  }
  const file = path === '/' ? '/index.html' : path || ''
  if (!/^\/(assets\/)?[a-zA-Z0-9_-]+\.\w+$/.test(file) || !types[extname(file)]) {
    res.writeHead(404).end()
    return
  }
  try {
    const buf = await readFile('./dist' + file)
    res.writeHead(200, { 'Content-Type': types[extname(file)] })
    res.end(buf)
  } catch {
    res.writeHead(404).end()
  }
})
function emit(ws: WebSocket | undefined, data: object) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data))
}
function reject(ws: WebSocket, error: string) {
  emit(ws, { error })
  ws.close(4000)
}
function retire(t: Table) {
  for (const b of t.casts ?? []) stop(b)
  remove(t)
  for (const seat of t.seats) {
    const ws = sockets.get(seat)
    sockets.delete(seat)
    if (ws) reject(ws, '该棋室已失效。')
  }
}
function snapshot(t: Table, s: Seat) {
  const other = t.seats.find((o) => o !== s)
  emit(sockets.get(s), {
    game: t.game,
    matched: t.matched,
    visibility: t.visibility,
    watch: t.casts?.[0]?.key,
    viewers: audience(t.casts?.[0]),
    praise: t.praise,
    increment: t.increment,
    opponent: other ? alias(other.user) : undefined,
    offer: t.offer,
    rev: t.rev,
    side: s.side,
    shared: t.shared,
    together: !!other && studying.get(sockets.get(other)!) === t.game.id,
    now: Date.now(),
    joined: !!other,
    online: !!other && sockets.has(other),
    deadline: other?.away ? other.away + grace : undefined,
  })
}
function publish(t: Table) {
  save(t)
  for (const s of t.seats) snapshot(t, s)
}

const wss = new WebSocketServer({ server, path: '/live', maxPayload: 1024 })
const pending = new Set<WebSocket>()
wss.on('connection', (ws, req) => {
  const user = identity(req)
  ws.on('error', () => ws.terminate())
  if (!user || !sameSite(req)) return reject(ws, '请允许本站 Cookie 后刷新。')
  let broadcast: Broadcast | undefined
  let ticket: Ticket | undefined
  let room: Table | undefined, seat: Seat | undefined
  const limit = setTimeout(() => ws.close(), 10000)
  ws.on('pong', () => pending.delete(ws))
  let budget = 40,
    at = Date.now()
  ws.on('message', (raw) => {
    if (ws.readyState !== WebSocket.OPEN) return
    if (Date.now() - at >= 1000) {
      budget = 40
      at = Date.now()
    }
    if (--budget < 0) return reject(ws, '操作过快，请刷新。')
    let data
    try {
      data = JSON.parse(raw.toString())
    } catch {
      return ws.close()
    }
    if (!data || typeof data !== 'object') return ws.close()
    if (broadcast) {
      if (data.ping) return emit(ws, { pong: data.ping, now: Date.now() })
      if (data.sync) relay(broadcast, true)
      return
    }
    if (ticket) {
      if (data.cancel) {
        queue.leave(ticket)
        emit(ws, { cancelled: true })
        ws.close()
      } else if (data.ready) queue.ready(ticket, data.ready)
      return
    }
    if (!room) {
      clearTimeout(limit)
      if (data.watch) {
        for (const t of rooms.values()) {
          const b = t.casts?.find((x) => x.key === data.watch)
          if (!b) continue
          if (t.seats.some((s) => s.user === user) || active(user) || queue.has(user))
            return reject(ws, '棋手请从棋馆回座。')
          room = t
          broadcast = b
          const group = viewers.get(b) ?? new Map<string, WebSocket>()
          const previous = group.get(user)
          if (previous) reject(previous, '已在另一个页面观战。')
          group.set(user, ws)
          viewers.set(b, group)
          attendance(t, b)
          return
        }
        return reject(ws, '观战链接已失效或未开放。')
      }
      if (data.queue) {
        const { minutes, increment } = data.queue
        if (active(user) || ![5, 15, 30].includes(minutes) || ![0, 3].includes(increment))
          return reject(ws, '请先返回进行中的棋局。')
        ticket = {
          user,
          minutes,
          increment,
          send: (data) => {
            emit(ws, data)
            if ('found' in data || 'error' in data) ws.close()
          },
        }
        if (!queue.join(ticket)) reject(ws, '已有匹配请求或队列已满。')
        return
      }
      if (queue.has(user)) return reject(ws, '请先取消匹配。')
      const t = rooms.get(data.id)
      if (!t || expired(t, Date.now())) return reject(ws, '该棋室不存在或已失效。')
      if (settle(t)) publish(t)
      const current = active(user)
      if (current && current !== t) return reject(ws, '请先完成进行中的对局。')
      seat = t.seats.find((s) => s.user === user)
      if (!seat) {
        if (t.seats.length === 2) return reject(ws, '棋室已满，请使用原浏览器回座。')
        const host = t.seats[0]
        if (!sockets.has(host) || active(host.user) || queue.has(host.user))
          return reject(ws, '房主暂未就座，请稍后刷新。')
        seat = sit(t, user)!
      }
      room = t
      const previous = sockets.get(seat)
      if (previous) reject(previous, '此席位已在另一个页面打开。')
      sockets.set(seat, ws)
      seat.away = undefined
      publish(t)
      return
    }
    if (!seat || sockets.get(seat) !== ws) return
    if (data.ping) return emit(ws, { pong: data.ping, now: Date.now() })
    if (data.sync) return snapshot(room, seat)
    if (
      room.game.result &&
      (data.offer || data.answer) &&
      room.seats.some((s) => active(s.user) || queue.has(s.user))
    )
      return emit(ws, { info: '棋友已有其他对局或正在匹配。' })
    if (typeof data.together === 'boolean') {
      if (!room.game.result || data.gameId !== room.game.id) return
      if (data.together) studying.set(ws, data.gameId)
      else studying.delete(ws)
      const other = room.seats.find((s) => s !== seat)
      if (other) emit(sockets.get(other), { present: data.together })
      return
    }
    if (data.study) {
      if (!room.game.result || data.gameId !== room.game.id) return
      const next = revise(room.game, room.shared, seat.side, data.study)
      if (!next) {
        emit(ws, { info: '变化已更新或达到 24 手上限' })
        return snapshot(room, seat)
      }
      room.shared = next
      save(room)
      for (const player of room.seats) emit(sockets.get(player), { variation: next })
      return
    }
    if (data.note) {
      const g = room.game,
        ply = g.steps.length - 1,
        other = room.seats.find((s) => s !== seat)
      const now = Date.now()
      if (
        !other ||
        !sockets.has(other) ||
        data.gameId !== g.id ||
        data.rev !== room.rev ||
        !availableNotes(!!g.result, ply, turn(g) === seat.side).includes(data.note)
      )
        return
      if (seat.lastNote && now - seat.lastNote < 8000) return emit(ws, { info: '稍候再致意' })
      seat.lastNote = now
      if (data.note === '好棋') {
        room.praise = [...new Set([...(room.praise ?? []), ply])]
        save(room)
      }
      emit(sockets.get(other), { note: data.note, ply })
      emit(ws, { info: '已致意 · ' + data.note, mark: data.note === '好棋' ? ply : undefined })
      return
    }
    const pendingOffer = room.offer
    if (apply(room, seat, data)) {
      publish(room)
      if (data.answer === 'decline' && pendingOffer && pendingOffer.from !== seat.side) {
        emit(sockets.get(room.seats.find((s) => s !== seat)!), { info: '对方婉拒了提议' })
      }
    } else {
      emit(ws, { info: '操作未生效 · 已同步棋局' })
      snapshot(room, seat)
    }
  })
  ws.on('close', () => {
    if (ticket) queue.leave(ticket)
    pending.delete(ws)
    clearTimeout(limit)
    if (broadcast && room && viewers.get(broadcast)?.get(user) === ws) {
      viewers.get(broadcast)!.delete(user)
      attendance(room, broadcast)
    }
    if (!room || !seat || sockets.get(seat) !== ws) return
    sockets.delete(seat)
    seat.away = Date.now()
    if (room.offer) room.rev++
    room.offer = undefined
    publish(room)
  })
})
setInterval(() => {
  const now = Date.now()
  queue.tick(now)
  for (const b of viewers.keys()) relay(b)
  for (const t of rooms.values()) {
    if (t.casts?.some((b) => b.ended && now - b.ended > 86400000)) {
      t.casts = t.casts.filter((b) => {
        if (!b.ended || now - b.ended <= 86400000) return true
        stop(b)
        return false
      })
      if (t.casts.length) save(t)
    }
    if (expired(t, now)) retire(t)
    else if (settle(t, now)) publish(t)
  }
}, 250).unref()
setInterval(() => {
  for (const ws of wss.clients) {
    if (pending.has(ws)) ws.terminate()
    else if (ws.readyState === 1) {
      pending.add(ws)
      ws.ping()
    }
  }
}, 10000).unref()
server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () =>
  console.log('弈境已启动', server.address()),
)
