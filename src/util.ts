import { type Book, collectGames, encodeBook } from './books.ts'
import { formatFen } from '../engine/index.ts'
import { type Game, title } from './game.ts'
export function read<T>(key: string, initial: T): T {
  try {
    return JSON.parse(localStorage.getItem('yj_' + key) ?? 'null') ?? initial
  } catch {
    return initial
  }
}
export function write(key: string, value: unknown) {
  try {
    localStorage.setItem('yj_' + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function archive(g: Game) {
  if (g.steps.length <= 1 && !g.result) return
  return storeBook(g)
}
export function storeBook(g: Book) {
  return write('games', collectGames(read<Book[]>('games', []), g))
}
export function downloadBook(g: Book) {
  saveFile(encodeBook(g), '弈境-' + (g.name || title(g)) + '.json', 'application/json')
}
export function download(g: Game) {
  let text = title(g) + '\n'
  if (g.custom || g.mode === 'puzzle') text += formatFen(g.steps[0].board, g.startSide ?? 1) + '\n'
  const offset = g.startSide === -1 ? 0 : 1
  for (let i = offset; i < g.steps.length; i += 2)
    text +=
      1 +
      (i - offset) / 2 +
      '. ' +
      (g.steps[i].label ?? '……') +
      '    ' +
      (g.steps[i + 1]?.label ?? '') +
      '\n'
  if (g.result)
    text +=
      (g.result.winner === 1 ? '红胜' : g.result.winner === -1 ? '黑胜' : '和棋') +
      ' · ' +
      g.result.reason
  saveFile('\ufeff' + text, '弈境-' + title(g) + '.txt', 'text/plain;charset=utf-8')
}
function saveFile(text: string, name: string, type: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
let audio: AudioContext | undefined
export function sound(hit = false, unlock = false) {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    if (unlock) return
    const ctx = audio
    for (const freq of hit ? [280, 536, 1904] : [445, 830, 2100]) {
      const osc = ctx.createOscillator(),
        gain = ctx.createGain()
      osc.frequency.value = freq
      osc.frequency.exponentialRampToValueAtTime(freq * 0.68, ctx.currentTime + 0.055)
      gain.gain.value = freq > 1500 ? 0.035 : 0.12
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (hit ? 0.21 : 0.14))
      osc.connect(gain).connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.24)
    }
  } catch {
    /* Audio is optional. */
  }
}
