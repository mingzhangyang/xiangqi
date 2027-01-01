import { useState } from 'react'
import { Download, Share2 } from 'lucide-react'
import { type Game } from './game.ts'
import { encodeBook } from './books.ts'
import { downloadBook } from './util.ts'

export function ShareBook({ game }: { game: Game }) {
  const [done, set] = useState('')
  async function share() {
    const text = encodeBook(game)
    const files = [new File([text], '弈境棋谱.json', { type: 'application/json' })]
    try {
      if (navigator.canShare?.({ files })) await navigator.share({ title: '弈境 · 棋谱', files })
      else {
        await navigator.clipboard.writeText(text)
        set('已复制 JSON')
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') downloadBook(game)
    }
  }
  return (
    <div className="book-share">
      <button onClick={() => downloadBook(game)}>
        <Download />
        保存棋谱
      </button>
      <button onClick={share}>
        <Share2 />
        {done || '分享棋谱'}
      </button>
    </div>
  )
}
