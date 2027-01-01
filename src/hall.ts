export type Rules = { minutes: number; increment: number }
export type Listing = Rules & { id: string; opponent: string; result?: string; ply: number }
export type HallData = { name: string; recent: Listing[] }
export function pace({ minutes, increment }: Rules) {
  return minutes ? minutes + ' 分钟' + (increment ? ' + ' + increment + ' 秒' : '') : '不限时'
}
