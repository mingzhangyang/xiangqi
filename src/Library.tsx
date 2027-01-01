import { useState, useRef, useEffect } from 'react'
import { Star, Search, Upload, Download, ScrollText, GitBranch, LayoutGrid, Trash2 } from 'lucide-react'
import { type Book, snapshot, decodeBook } from './books.ts'
import { title } from './game.ts'
import { type Study } from './study.ts'
import { sideName } from './engine.ts'
import { read, storeBook, downloadBook, write } from './util.ts'

const list = () => read<Book[]>('games', [])
const quota = '本机存储空间不足或不可用，请先导出备份。'
const filters = ['全部', '收藏', '研究', '对局']
function result(g: Book) {
  if (g.tree) return g.tree.nodes.length + ' 手变化'
  if (!g.result) return '未完'
  return g.result.winner ? sideName(g.result.winner) + '胜' : '和棋'
}
export function Library({
  select,
  edit,
  locked,
}: {
  select: (book: Book) => void
  edit: () => void
  locked: boolean
}) {
  const [books, refresh] = useState(list)
  const [filter, set] = useState('全部')
  const [query, find] = useState('')
  const [message, say] = useState('')
  const [remove, confirm] = useState('')
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const update = () => refresh(list())
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  const filtered = books.filter(
    (g) =>
      (filter === '全部' ||
        (filter === '收藏' && g.star) ||
        (filter === '研究' && g.tree) ||
        (filter === '对局' && !g.tree)) &&
      [g.name, title(g), result(g), g.result?.reason, g.steps.map((s) => s.label).join('')]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  function update(next: Book[]) {
    if (!write('games', next)) say(quota)
    else {
      refresh(next)
      confirm('')
      say('')
    }
  }
  return (
    <>
      <label className="search-book">
        <Search />
        <input
          type="search"
          aria-label="搜索棋谱"
          placeholder="搜索名称、着法或胜负"
          value={query}
          onChange={(e) => find(e.target.value)}
        />
      </label>
      <div className="book-filters">
        {filters.map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => set(f)}>
            {f}
          </button>
        ))}
      </div>
      <div className="list books">
        {filtered.map((g) => (
          <div key={g.id}>
            {remove === g.id ? (
              <>
                <span>删除此份本机棋谱？</span>
                <button onClick={() => confirm('')}>取消</button>
                <button onClick={() => update(list().filter((b) => b.id !== g.id))}>确认删除</button>
              </>
            ) : (
              <>
                <button disabled={locked && !!g.tree} onClick={() => select(g)}>
                  {g.tree ? <GitBranch /> : <ScrollText />}
                  <span>
                    {g.name || title(g)}
                    <small>
                      {g.updated && new Date(g.updated).toLocaleDateString('zh-CN') + ' · '}
                      {!g.tree && g.steps.length - 1 + ' 手 · '}
                      {result(g)}
                    </small>
                  </span>
                </button>
                <button
                  className="icon"
                  aria-label={g.star ? '取消收藏' : '收藏棋谱'}
                  aria-pressed={!!g.star}
                  onClick={() =>
                    update(list().map((b) => (b.id === g.id ? { ...b, star: !b.star } : b)))
                  }
                >
                  <Star fill={g.star ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="icon"
                  title="导出 JSON 棋谱"
                  aria-label="导出 JSON 棋谱"
                  onClick={() => downloadBook(g)}
                >
                  <Download />
                </button>
                <button className="icon" aria-label="删除棋谱" onClick={() => confirm(g.id)}>
                  <Trash2 />
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      {!filtered.length && (
        <p className="blank">
          {books.length ? '没有符合条件的棋谱。' : '落下第一子后，本局将自动保存在这里。'}
        </p>
      )}
      <p role="status">
        {message ||
          (locked
            ? '好友对弈中，暂不能打开研究分支。'
            : '本机保留最近 25 局，收藏另存。导入与导出使用弈境 JSON 格式。')}
      </p>
      <div className="options">
        <button onClick={() => file.current?.click()}>
          <Upload />
          导入棋谱
        </button>
        {!locked && (
          <button onClick={edit}>
            <LayoutGrid />
            摆棋 · FEN
          </button>
        )}
      </div>
      <input
        type="file"
        ref={file}
        hidden
        accept=".json,application/json"
        onChange={async (e) => {
          const selected = e.target.files?.[0]
          e.target.value = ''
          if (!selected) return
          try {
            if (selected.size > 512000) throw Error('棋谱文件过大')
            const book = decodeBook(await selected.text())
            if (!storeBook(book)) return say(quota)
            refresh(list())
            find('')
            set('全部')
            say('已导入并收藏 ' + book.name)
          } catch (error) {
            say('无法导入 · ' + (error instanceof Error ? error.message : '请检查文件'))
          }
        }}
      />
    </>
  )
}

export function SaveStudy({ study, close }: { study: Study; close: () => void }) {
  const [name, rename] = useState((study.game.steps.at(-1)?.label ?? '局面') + '研究')
  const [message, say] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        try {
          if (!storeBook(snapshot(study, name))) return say(quota)
          close()
        } catch (error) {
          say(error instanceof Error ? error.message : '保存失败')
        }
      }}
    >
      <input
        aria-label="研究名称"
        maxLength={48}
        value={name}
        onChange={(e) => rename(e.target.value)}
      />
      <p role="status">{message || '将起始棋谱、所有试走分支和当前进度另存到本机棋谱库。'}</p>
      <button className="gold" disabled={!name.trim()}>
        <Star />
        保存并收藏
      </button>
    </form>
  )
}
