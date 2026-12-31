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
  const games = read<Game[]>('games', []).filter((a) => a.id !== g.id)
  return write('games', [g, ...games].slice(0, 25))
}
export function download(g: Game) {
  let text = title(g) + '\n'
  for (let i = 1; i < g.steps.length; i += 2)
    text += Math.ceil(i / 2) + '. ' + g.steps[i].label + '    ' + (g.steps[i + 1]?.label ?? '') + '\n'
  if (g.result)
    text +=
      (g.result.winner === 1 ? '红胜' : g.result.winner === -1 ? '黑胜' : '和棋') +
      ' · ' +
      g.result.reason
  const link = document.createElement('a')
  link.download = '弈境-' + title(g) + '.txt'
  link.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }))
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
