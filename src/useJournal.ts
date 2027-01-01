import { useCallback, useEffect, useRef, useState } from 'react'
import { type Game } from './game.ts'
import { type ReviewController } from './useReview.ts'
import { read, write } from './util.ts'
import { emptyJournal, type Journal, addCard, autoCard, today } from './training.ts'

const key = 'training_v1'
function load() {
  const j = read<Journal>(key, emptyJournal())
  return Array.isArray(j.cards) && Array.isArray(j.entries) && j.plan
    ? { ...j, observations: j.observations ?? [] }
    : emptyJournal()
}

export function useJournal(game: Game, mine: number, live: boolean, report: ReviewController['report']) {
  const [journal, setJournal] = useState(load)
  const current = useRef(journal)
  const [warning, warn] = useState('')
  const update = useCallback((change: (j: Journal) => Journal) => {
    const next = change(current.current)
    if (next === current.current) return
    current.current = next
    setJournal(next)
    warn(write(key, next) ? '' : '本机存储不可用，修习记录仅在本次打开时有效。')
  }, [])
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === 'yj_' + key && !warning) {
        current.current = load()
        setJournal(current.current)
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [warning])
  const progress = useRef({ key: '', count: 0 })
  useEffect(() => {
    if (!live || !game.result || !report) return
    const start = progress.current.key === report.key ? progress.current.count : 0
    const day = today()
    update((j) => {
      for (let i = start; i < report.rows.length; i++) {
        const c = autoCard(game, i, report.rows[i], day, mine)
        if (c) j = addCard(j, c, true)
      }
      return j
    })
    progress.current = { key: report.key, count: report.rows.length }
  }, [game, mine, live, report, update])
  return { journal, update, warning }
}
export type TrainingStore = ReturnType<typeof useJournal>
