import { readFileSync } from 'node:fs'
import { line } from './positions.ts'

export type Archive = '31125ca' | 'd300fab' | '739e932' | '4198c43' | '7688e76' | 'd9172c5'

type Match =
  'phase5-fairy-validation' | 'phase3-validation' | 'phase4-fairy-validation' | 'phase4-fairy-classic'

// Timed Yijing losses with an avoidable mate in two. Ply includes the opening.
export const phase4Defenses = [
  ['d300fab', 1, 58],
  ['phase4-fairy-classic', 1, 48],
  ['phase4-fairy-validation', 9, 32],
  ['phase4-fairy-validation', 26, 45],
  ['phase4-fairy-validation', 44, 58],
] as const

export function records(source: Archive | Match): string[][] {
  const name = source.startsWith('phase') ? source : 'arena-' + source
  const file = new URL('../benchmarks/' + name + '.json', import.meta.url)
  const { games } = JSON.parse(readFileSync(file, 'utf8')) as { games: { moves: string }[] }
  return games.map((game) => game.moves.split(' '))
}

export function replay(tokens: string[], ply: number) {
  if (ply < 1 || ply >= tokens.length) throw new Error('Expected a position before the end of the game')
  return line(tokens.slice(0, ply).join(' '))
}
