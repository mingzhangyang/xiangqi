import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import { type Table, type Seat, apply, table, settle, sit, expired, grace } from './service/table.ts'
import { openStore } from './service/store.ts'

import { matchmaking, type Ticket } from './service/queue.ts'
function alias(user: string) {
  return (
    '松竹梅兰溪云湖江'[parseInt(user[0], 16) % 8] +
    '风雨雪月舟山石泉'[parseInt(user[1], 16) % 8] +
    user.slice(2, 4).toUpperCase()
  )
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
const sockets = new Map<Seat, WebSocket>()
function identity(req: IncomingMessage) {
  const token = req.headers.cookie?.match(/(?:^|; *)yj_session=([a-f0-9]{64})(?:;|$)/)?.[1]
  return token && createHash('sha256').update(token).digest('hex')
}
function sameSite(req: IncomingMessage) {
  try {
    return new URL(req.headers.origin!).host === req.headers.host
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
  if (path === '/' && !user) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
    res.setHeader(
      'Set-Cookie',
      'yj_session=' +
        randomBytes(32).toString('hex') +
        '; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000' +
        secure,
    )
  }
  if (path === '/api/hall' && user) {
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
      .end(JSON.stringify({ name: alias(user), recent }))
  }
  if (path === '/api/rooms' && req.method === 'POST') {
    if (!user || !sameSite(req)) return res.writeHead(403).end()
    if (rooms.size >= 500 || active(user)) return res.writeHead(409).end()
    let minutes, side, increment
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1024) throw Error()
      }
      ;({ minutes, side, increment = 0 } = JSON.parse(raw))
      if (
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
    increment: t.increment,
    opponent: other ? alias(other.user) : undefined,
    offer: t.offer,
    rev: t.rev,
    side: s.side,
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
    if (room.game.result && room.seats.some((s) => active(s.user) || queue.has(s.user)))
      return reject(ws, '棋手已有进行中的对局。')
    if (apply(room, seat, data)) publish(room)
    else snapshot(room, seat)
  })
  ws.on('close', () => {
    if (ticket) queue.leave(ticket)
    pending.delete(ws)
    clearTimeout(limit)
    if (!room || !seat || sockets.get(seat) !== ws) return
    sockets.delete(seat)
    seat.away = Date.now()
    room.offer = undefined
    room.rev++
    publish(room)
  })
})
setInterval(() => {
  const now = Date.now()
  queue.tick(now)
  for (const t of rooms.values()) {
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
