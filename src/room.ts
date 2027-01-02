import type { Shared } from './shared.ts'
import { useState, useEffect, useRef } from 'react'
import type { Game } from './game.ts'
import type { Offer } from './offers.ts'
export const network =
  !document.documentElement.hasAttribute('data-offline') &&
  location.protocol !== 'file:' &&
  !import.meta.env.DEV
export type Room = {
  together?: boolean
  shared?: Shared
  watching?: boolean
  visibility?: number
  names?: string[]
  watch?: string
  viewers?: number
  delay?: number
  praise?: number[]
  matched?: boolean
  increment: number
  opponent?: string
  offer?: Offer
  game: Game
  side: number
  joined: boolean
  online: boolean
  offset: number
  deadline?: number
  rev: number
}
export function connect(id = '') {
  const route = id
    ? id.startsWith('watch:')
      ? 'watch=' + encodeURIComponent(id.slice(6))
      : 'room=' + encodeURIComponent(id)
    : 'queue=1'
  return new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live?' + route,
  )
}
export function useRoom() {
  const params = new URLSearchParams(location.search)
  const muted = useRef(false)
  const [id, setId] = useState(
    network ? (params.get('watch') ? 'watch:' + params.get('watch') : params.get('room') || '') : '',
  )
  const [status, setStatus] = useState('')
  const [fatal, fail] = useState(false)
  // A new object restarts the timer even when the same text repeats.
  const [current, setNotice] = useState({ text: '' })
  const notice = current.text
  const announce = (text: string) => setNotice({ text })
  const [room, setRoom] = useState<Room>()
  const socket = useRef<WebSocket | null>(null)
  function enter(next: string) {
    if (next === id) return
    history.replaceState(
      null,
      '',
      location.pathname +
        (next.startsWith('watch:')
          ? '?watch=' + encodeURIComponent(next.slice(6))
          : next
            ? '?room=' + encodeURIComponent(next)
            : ''),
    )
    announce('')
    setStatus('')
    fail(false)
    setId(next)
    setRoom(undefined)
  }
  useEffect(() => {
    if (!current.text) return
    const t = setTimeout(() => announce(''), 2600)
    return () => clearTimeout(t)
  }, [current])
  useEffect(() => {
    if (!id) return
    let alive = true,
      retry: number,
      attempt = 0,
      last = 0,
      received = false,
      offset: number | undefined
    function open() {
      if (!alive) return
      clearTimeout(retry)
      if (!navigator.onLine) {
        setStatus('网络已断开')
        return
      }
      setStatus(received ? '正在重连…' : '正在连接棋室…')
      if (received) attempt = Math.max(1, attempt)
      offset = undefined
      const ws = connect(id)
      socket.current = ws
      last = Date.now()
      ws.onopen = () => {
        ws.send(JSON.stringify(id.startsWith('watch:') ? { watch: id.slice(6) } : { id }))
        ws.send(JSON.stringify({ ping: Date.now() }))
      }
      ws.onmessage = (e) => {
        if (!alive || socket.current !== ws) return
        last = Date.now()
        if (e.data === 'pong') return
        const data = JSON.parse(e.data)
        if (data.error) {
          alive = false
          fail(true)
          setStatus(data.error)
          return
        }
        if (data.present !== undefined) {
          setRoom((r) => r && { ...r, together: data.present })
          return
        }
        if (data.variation) {
          setRoom((r) => r && { ...r, shared: data.variation })
          return
        }
        if (data.count !== undefined) {
          setRoom((r) => r && { ...r, viewers: data.count })
          return
        }
        if (data.note || data.info) {
          if (data.note && muted.current) return
          announce(data.info || '对方 · ' + data.note)
          const mark = data.mark || (data.note === '好棋' && data.ply)
          if (mark) setRoom((r) => r && { ...r, praise: [...(r.praise ?? []), mark] })
          return
        }
        if (data.pong) {
          offset = data.now - (last + data.pong) / 2
          setRoom((r) => r && { ...r, offset: offset! - (r.delay ?? 0) })
          return
        }
        if (received && attempt) announce('已重连 · 局面已同步')
        received = true
        attempt = 0
        setRoom({ ...data, offset: (offset ?? data.now - last) - (data.delay ?? 0) })
        setStatus('')
      }
      ws.onclose = (e) => {
        if (!alive || socket.current !== ws) return
        // Notices outrank the connection status, so an old one must not hide it.
        announce('')
        if (e.code === 4000) {
          alive = false
          fail(true)
          setStatus('连接已结束，请刷新')
          return
        }
        setStatus(navigator.onLine ? '连接中断，正在重连…' : '网络已断开')
        retry = window.setTimeout(open, Math.min(8000, 600 * 2 ** attempt++))
      }
    }
    function offline() {
      if (!alive) return
      socket.current?.close()
      announce('')
      setStatus('网络已断开')
    }
    function resume() {
      if (!alive || !navigator.onLine) return
      const ws = socket.current
      if (!ws || ws.readyState >= 2 || Date.now() - last > 16000) {
        ws?.close()
        open()
      } else if (ws.readyState === 1) {
        ws.send(JSON.stringify({ ping: Date.now() }))
        ws.send(JSON.stringify({ sync: true }))
      }
    }
    function visible() {
      if (!document.hidden) resume()
    }
    open()
    const timer = setInterval(() => {
      if (!alive) return
      const ws = socket.current
      if (ws && Date.now() - last > 16000) ws.close()
      else if (ws?.readyState === 1) ws.send('ping')
    }, 5000)
    window.addEventListener('online', resume)
    window.addEventListener('offline', offline)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', visible)
    return () => {
      alive = false
      clearTimeout(retry)
      clearInterval(timer)
      socket.current?.close()
      window.removeEventListener('online', resume)
      window.removeEventListener('offline', offline)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [id])
  function send(message: object) {
    if (!status && socket.current?.readyState === 1)
      socket.current.send(JSON.stringify({ ...message, gameId: room?.game.id, rev: room?.rev }))
    else announce('未发送，请等待同步')
  }
  return { muted, id, room, enter, send, status, fatal, notice }
}

// A new tab should offer recovery without silently taking the seat.
// Storage events carry no room identifiers or authentication data.
export function useActiveSeat(id: string, room?: Room) {
  const [current, remember] = useState('')
  const playing = room?.joined && !room.watching && !room.game.result
  useEffect(() => {
    if (!network) return
    if (playing || room?.game.result) {
      try {
        localStorage.setItem('yj_seat_event', String(Date.now()))
      } catch {}
    }
    if (playing) {
      remember('')
      return
    }
    let disposed = false,
      sequence = 0
    async function check() {
      const n = ++sequence
      try {
        const response = await fetch('/api/seat')
        if (!response.ok) return
        const { active } = await response.json()
        if (!disposed && n === sequence) remember(active)
      } catch {
        /* Leave the local board usable if the service is unreachable. */
      }
    }
    function sync(e: StorageEvent) {
      if (e.key === 'yj_seat_event') void check()
    }
    void check()
    const timer = window.setInterval(() => {
      if (!document.hidden) void check()
    }, 60000)
    window.addEventListener('storage', sync)
    window.addEventListener('focus', check)
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener('storage', sync)
      window.removeEventListener('focus', check)
    }
  }, [id, playing, room?.game.id, !!room?.game.result])
  return !playing && current !== id ? current : ''
}
