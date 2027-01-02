import type { Hall } from './hall'
import type { ChessRoom } from './room'

export interface Env {
  ASSETS: Fetcher
  HALL: DurableObjectNamespace<Hall>
  ROOMS: DurableObjectNamespace<ChessRoom>
}
export function hall(env: Env) {
  return env.HALL.getByName('yijing-v1')
}

export function respond(client: WebSocket) {
  return new Response(null, { status: 101, webSocket: client })
}
export function send(socket: WebSocket | undefined, frame: object) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(frame))
}
export function reject(ws: WebSocket, error: string) {
  send(ws, { error })
  ws.close(4000)
}
export function refused(reason: string) {
  const [client, server] = Object.values(new WebSocketPair())
  server.accept()
  reject(server, reason)
  return respond(client)
}
export function frame(ws: WebSocket, raw: string | ArrayBuffer) {
  if (
    typeof raw === 'string' &&
    raw.length <= 1024 &&
    new TextEncoder().encode(raw).byteLength <= 1024
  ) {
    try {
      const body = JSON.parse(raw)
      if (body && typeof body === 'object' && !Array.isArray(body))
        return body as Record<string, unknown>
    } catch {}
  }
  reject(ws, '无效消息')
}
