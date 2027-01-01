import { useEffect, useMemo, useState } from 'react'
import { type Game } from './game.ts'
import { createEngineWorker } from './engineClient.ts'
import { type Decision } from './review.ts'

type Report = {
  key: string
  rows: Decision[]
  engine: string
  status: 'running' | 'paused' | 'done' | 'error'
}
export function useReview(game: Game, available: boolean, automatic: boolean) {
  const key = useMemo(
    () =>
      game.id +
      '|' +
      game.steps
        .slice(1)
        .map((s) => s.move!.from * 90 + s.move!.to)
        .join(','),
    [game],
  )
  const [data, setData] = useState<Report>()
  const report = available && data?.key === key ? data : undefined
  const status = report?.status
  function start() {
    if (!available || status === 'done' || status === 'running') return
    setData(report ? { ...report, status: 'running' } : { key, rows: [], engine: '', status: 'running' })
  }
  function pause() {
    setData((prev) => (prev?.status === 'running' ? { ...prev, status: 'paused' } : prev))
  }
  useEffect(() => {
    if (!available) {
      setData(undefined)
      return
    }
    if (automatic && !status) start()
  }, [key, available, automatic])
  useEffect(() => {
    if (status !== 'running') return
    const fail = () => setData((prev) => (prev?.key === key ? { ...prev, status: 'error' } : prev))
    let worker: Worker
    try {
      worker = createEngineWorker()
    } catch {
      fail()
      return
    }
    worker.onerror = fail
    worker.onmessage = ({ data: message }) => {
      if (message.error) return fail()
      setData((prev) => {
        if (!prev || prev.key !== key || prev.status !== 'running' || message.index !== prev.rows.length)
          return prev
        const rows = [...prev.rows, message.decision]
        return {
          ...prev,
          rows,
          engine: message.backend,
          status: rows.length === game.steps.length - 1 ? 'done' : 'running',
        }
      })
    }
    worker.postMessage({ review: game, from: report!.rows.length, engine: 'wasm' })
    return () => worker.terminate()
  }, [key, status])
  return { report, start, pause, available }
}
export type ReviewController = ReturnType<typeof useReview>
