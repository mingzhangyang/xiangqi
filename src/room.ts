import { useState, useEffect, useRef } from 'react'
import type { Game } from './game.ts'
import type { Offer } from './offers.ts'
export type Room = {
  offer?: Offer
  game: Game
  side: number
  joined: boolean
  online: boolean
  offset: number
}
export function useRoom() {
  const [id, setId] = useState(new URLSearchParams(location.search).get('room') || '')
  const [status, setStatus] = useState('')
  const [room, setRoom] = useState<Room>()
  const socket = useRef<WebSocket | null>(null)
  function enter(next: string) {
    history.replaceState(null, '', location.pathname + (next ? '?room=' + next : ''))
    setStatus('')
    setId(next)
    setRoom(undefined)
  }
  useEffect(() => {
    if (!id) return
    let alive = true,
      retry: number
    function connect() {
      setStatus('正在连接棋室…')
      const ws = new WebSocket(
        (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live',
      )
      socket.current = ws
      ws.onopen = () => ws.send(JSON.stringify({ id, token: sessionStorage.getItem('seat_' + id) }))
      ws.onmessage = (e) => {
        if (!alive) return
        const data = JSON.parse(e.data)
        if (data.error) {
          alive = false
          setStatus(data.error)
          return
        }
        sessionStorage.setItem('seat_' + id, data.token)
        setRoom({ ...data, offset: data.now - Date.now() })
        setStatus('')
      }
      ws.onclose = () => {
        if (alive) {
          setStatus('连接中断，正在重连…')
          retry = window.setTimeout(connect, 2000)
        }
      }
    }
    connect()
    return () => {
      alive = false
      clearTimeout(retry)
      socket.current?.close()
    }
  }, [id])
  function send(message: object) {
    if (socket.current?.readyState === 1)
      socket.current.send(JSON.stringify({ ...message, gameId: room?.game.id }))
  }
  return { id, room, enter, send, status }
}
