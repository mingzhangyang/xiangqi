import { network } from './room.ts'
import {
  Swords,
  Landmark,
  Sun,
  Moon,
  Focus,
  BookOpen,
  GraduationCap,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Settings as Cog,
} from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'
export function Scene({
  prefs,
  puzzle,
  learn,
  practicing,
  review,
  show,
  toLive,
  change,
  say,
  focusButton,
  enterFocus,
}: {
  prefs: Record<string, boolean>
  puzzle: boolean
  learn?: () => void
  practicing?: boolean
  review: boolean
  show: (name: string) => void
  toLive: () => void
  change: (key: string) => void
  say: (message: string) => void
  focusButton: RefObject<HTMLButtonElement | null>
  enterFocus?: () => void
}) {
  const [full, setFull] = useState(false)
  useEffect(() => {
    const fullscreen = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', fullscreen)
    return () => document.removeEventListener('fullscreenchange', fullscreen)
  }, [])
  return (
    <>
      <div className="world" />
      {prefs.night && prefs.motion && (
        <div className="sparks" aria-hidden>
          {Array.from({ length: 32 }, (_, i) => (
            <i
              key={i}
              style={{
                left: ((i * 97) % 101) + '%',
                bottom: ((i * 43) % 53) + '%',
                animationDelay: -i * 2.73 + 's',
                animationDuration: 9 + (i % 9) + 's',
              }}
            />
          ))}
        </div>
      )}
      <header>
        <div className="logo">
          <img src="/mark.svg" alt="" />
          弈境<span>象棋</span>
        </div>
        <nav>
          <button
            className={!puzzle && !review && !practicing ? 'on' : ''}
            onClick={() => (review || practicing ? toLive() : show('new'))}
          >
            <Swords />
            对弈
          </button>
          {network && (
            <button onClick={() => show('hall')}>
              <Landmark />
              棋馆
            </button>
          )}
          <button
            className={practicing || (puzzle && !review) ? 'on' : ''}
            disabled={!learn}
            title={learn ? '修习' : '好友对局结束后可修习'}
            onClick={learn}
          >
            <GraduationCap />
            修习
          </button>
          <button className={review ? 'on' : ''} onClick={() => show('games')}>
            <BookOpen />
            棋谱库
          </button>
        </nav>
        <div className="controls">
          {enterFocus && (
            <button
              className="focus-trigger"
              ref={focusButton}
              title="专注模式"
              aria-label="专注模式"
              onClick={enterFocus}
            >
              <Focus />
              <span>专注</span>
            </button>
          )}
          <button
            className="icon theme"
            title={prefs.night ? '切换至松风' : '切换至月夜'}
            onClick={() => change('night')}
          >
            {prefs.night ? <Sun /> : <Moon />}
          </button>
          <button
            className="icon"
            title={prefs.sound ? '静音' : '开启声音'}
            onClick={() => change('sound')}
          >
            {prefs.sound ? <Volume2 /> : <VolumeX />}
          </button>
          <button
            className="icon expand"
            title={full ? '退出全屏' : '全屏'}
            onClick={async () => {
              try {
                if (full) await document.exitFullscreen()
                else await document.documentElement.requestFullscreen()
              } catch {
                say('当前浏览器不支持全屏')
              }
            }}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
          <button className="icon" title="设置" onClick={() => show('settings')}>
            <Cog />
          </button>
        </div>
      </header>
    </>
  )
}
