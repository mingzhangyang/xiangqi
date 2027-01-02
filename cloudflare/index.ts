import { createHash, randomBytes } from 'node:crypto'
import { options } from '../service/protocol.ts'
import { type Env, admit, hall, refused } from './runtime'
export { Hall } from './hall'
export { ChessRoom } from './room'

function json(value: object, status = 200) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}
// HTTP/2 requests may omit Content-Length. Enforce the limit on bytes read.
async function readOptions(req: Request) {
  const reader = req.body?.getReader()
  if (!reader) return
  const bytes = new Uint8Array(1024)
  let at = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.length + at > bytes.length) {
        void reader.cancel()
        return
      }
      bytes.set(value, at)
      at += value.length
    }
    return options(JSON.parse(new TextDecoder().decode(bytes.subarray(0, at))))
  } catch {
    return
  }
}
async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname
  const token = req.headers.get('Cookie')?.match(/(?:^|; *)yj_session=([a-f0-9]{64})(?:;|$)/)?.[1]
  if (path === '/' || path === '/index.html') {
    const asset = await env.ASSETS.fetch(new URL('/', url).href)
    const headers = new Headers(asset.headers)
    headers.set('Cache-Control', 'private, no-store')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.set('X-Content-Type-Options', 'nosniff')
    if (!token)
      headers.set(
        'Set-Cookie',
        'yj_session=' +
          randomBytes(32).toString('hex') +
          '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000' +
          (url.protocol === 'https:' ? '; Secure' : ''),
      )
    return new Response(asset.body, { status: asset.status, headers })
  }
  if (path !== '/live' && !path.startsWith('/api/')) return env.ASSETS.fetch(req)
  const ws = path === '/live' && req.headers.get('Upgrade')?.toLowerCase() === 'websocket'
  if ((path === '/live' || req.method !== 'GET') && req.headers.get('Origin') !== url.origin)
    return json({}, 403)
  if (!token) return ws ? refused('请允许本站 Cookie 后刷新。') : json({}, 403)
  const user = createHash('sha256').update(token).digest('hex')
  const lobby = hall(env)
  if (ws) {
    // Never forward client-supplied identity headers or a cleartext session cookie to an object.
    const headers = new Headers({ Upgrade: 'websocket', 'X-Yijing-User': user })
    if (url.searchParams.get('queue') === '1')
      return admit(lobby.fetch('https://internal/queue', { headers }))
    const key = url.searchParams.get('watch')
    const id = key ? await lobby.watch(key, user) : url.searchParams.get('room')
    if (!id || !/^[A-F0-9]{12}$/.test(id)) return refused('该棋室不存在或已失效。')
    if (!(await lobby.canEnter(user, id))) return refused('该棋室已失效或已有进行中的对局。')
    if (key) headers.set('X-Yijing-Watch', key)
    return admit(env.ROOMS.getByName(id).fetch('https://internal/' + id, { headers }))
  }
  if (path === '/api/seat' && req.method === 'GET') return json({ active: await lobby.active(user) })
  if (path === '/api/hall' && req.method === 'GET') {
    const { data, activeId } = await lobby.list(user)
    const active = data.recent.find((g) => g.id === activeId)
    if (active) active.ply = await env.ROOMS.getByName(active.id).ply()
    return json(data)
  }
  if (path === '/api/rooms' && req.method === 'POST') {
    if (!req.headers.get('content-type')?.startsWith('application/json')) return json({}, 415)
    const config = await readOptions(req)
    if (!config) return json({}, 400)
    const result = await lobby.invite(user, config)
    if (!result) return json({}, 409)
    if (result.old) await env.ROOMS.getByName(result.old).cancel()
    return json({ id: result.id }, 201)
  }
  return json({}, 404)
}
export default { fetch: handle } satisfies ExportedHandler<Env>
