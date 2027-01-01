export type Rules = { minutes: number; increment: number; visibility?: number }
export type Listing = Rules & { id: string; opponent: string; result?: string; ply: number }
export type HallData = {
  name: string
  recent: Listing[]
  publicGames: (Rules & { key: string; names: string[]; viewers: number })[]
}
export function pace({ minutes, increment }: Rules) {
  return minutes ? minutes + ' 分钟' + (increment ? ' + ' + increment + ' 秒' : '') : '不限时'
}
export const greetings = ['请多指教', '好棋', '承让', '后会有期'] as const
export function availableNotes(ended: boolean, ply: number, myTurn: boolean) {
  return ended
    ? ['承让', '后会有期']
    : [...(ply <= 2 ? ['请多指教'] : []), ...(ply > 0 && myTurn ? ['好棋'] : [])]
}
