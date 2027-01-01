import { record } from './gallery.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { type Table, expired, settle } from './table.ts'

// Single writer. Synchronous commits precede all broadcasts.
export function openStore(path = process.env.YIJING_DB || 'data/hall.sqlite', now = Date.now()) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, body TEXT NOT NULL)',
  )
  const put = db.prepare('INSERT OR REPLACE INTO rooms VALUES (?,?)')
  const drop = db.prepare('DELETE FROM rooms WHERE id=?')
  const rooms = new Map<string, Table>()
  function save(t: Table) {
    record(t)
    put.run(t.id, JSON.stringify(t))
    rooms.set(t.id, t)
  }
  function remove(t: Table) {
    drop.run(t.id)
    rooms.delete(t.id)
  }
  for (const row of db.prepare('SELECT body FROM rooms').all()) {
    const t: Table = JSON.parse(String(row.body))
    for (const s of t.seats) s.away ??= now
    t.offer = undefined
    t.rev++
    settle(t, now)
    if (expired(t, now)) remove(t)
    else save(t)
  }
  return { rooms, save, remove, close: () => db.close() }
}
