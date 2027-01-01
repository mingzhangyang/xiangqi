import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import { type Game, create, makeMove, turn, timeout, finish } from './src/game.ts'

import { negotiate, type Offer } from './src/offers.ts'

type Seat = { token: string; side: number; ws?: WebSocket }
type Room = { game: Game; offer?: Offer; seats: Seat[]; updated: number }
const rooms = new Map<string, Room>()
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
  const path = req.url?.split('?')[0]
  if (path === '/api/rooms' && req.method === 'POST') {
    if (rooms.size >= 500) {
      res.writeHead(503).end()
      return
    }
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1024) throw Error()
      }
      const { side, minutes } = JSON.parse(raw)
      if (![1, -1].includes(side) || ![0, 5, 15, 30].includes(minutes)) throw Error()
      const game = create({ mode: 'room', minutes, side, level: 1 })
      const token = randomUUID()
      rooms.set(game.id, { game, seats: [{ token, side }], updated: Date.now() })
      res.writeHead(201, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ id: game.id, token }))
    } catch {
      res.writeHead(400).end()
    }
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
function publish(room: Room) {
  for (const s of room.seats) {
    if (s.ws?.readyState === WebSocket.OPEN)
      s.ws.send(
        JSON.stringify({
          game: room.game,
          offer: room.offer,
          side: s.side,
          token: s.token,
          now: Date.now(),
          joined: room.seats.length === 2,
          online: !!room.seats.find((o) => o !== s)?.ws,
        }),
      )
  }
}
const wss = new WebSocketServer({ server, path: '/live', maxPayload: 1024 })
wss.on('connection', (ws) => {
  let room: Room | undefined, seat: Seat | undefined
  const limit = setTimeout(() => {
    if (!seat) ws.close()
  }, 10000)
  function reject(error: string) {
    ws.send(JSON.stringify({ error }))
    ws.close()
  }
  ws.on('error', () => ws.terminate())
  ws.on('message', (raw) => {
    try {
      const data = JSON.parse(raw.toString())
      if (!seat) {
        room = rooms.get(data.id)
        if (!room) return reject('该棋室不存在或已失效。')
        seat = room.seats.find((s) => s.token === data.token)
        if (!seat) {
          if (room.seats.length >= 2) return reject('该棋室已满。请在原标签页重连。')
          seat = { side: -room.game.side, token: randomUUID() }
          room.seats.push(seat)
        }
        if (seat.ws) {
          seat.ws.send(JSON.stringify({ error: '此席位已在另一个页面打开。' }))
          seat.ws.close()
        }
        seat.ws = ws
        publish(room)
        return
      }
      if (!room || seat.ws !== ws || room.seats.length < 2 || data.gameId !== room.game.id) return
      let game = timeout(room.game)
      if (game === room.game && (data.offer || data.answer)) {
        if (!room.seats.every((s) => s.ws?.readyState === WebSocket.OPEN)) return
        const next = negotiate(room, seat.side, data)
        if (next === room) return
        if (next.game.id !== game.id) for (const player of room.seats) player.side = -player.side
        room.game = next.game
        room.offer = next.offer
        room.updated = Date.now()
        publish(room)
        return
      }
      if (!game.result) {
        if (data.resign) game = finish(game, -seat.side, '认输')
        else if (data.move && turn(game) === seat.side) {
          const { from, to } = data.move
          game = makeMove(game, { from, to })
        }
      }
      if (game === room.game) return
      room.offer = undefined
      room.game = game
      room.updated = Date.now()
      publish(room)
    } catch {
      ws.close()
    }
  })
  ws.on('close', () => {
    clearTimeout(limit)
    if (room && seat?.ws === ws) {
      seat.ws = undefined
      room.offer = undefined
      room.updated = Date.now()
      publish(room)
    }
  })
})
setInterval(() => {
  for (const [id, room] of rooms) {
    if (Date.now() - room.updated > 3_600_000 && !room.seats.some((s) => s.ws)) {
      rooms.delete(id)
      continue
    }
    const game = timeout(room.game)
    if (game !== room.game) {
      room.offer = undefined
      room.game = game
      publish(room)
    }
  }
}, 500).unref()
setInterval(() => {
  for (const socket of wss.clients) if (socket.readyState === 1) socket.ping()
}, 25000).unref()
server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () =>
  console.log('弈境已启动', server.address()),
)
