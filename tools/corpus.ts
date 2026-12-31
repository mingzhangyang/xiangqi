import { readFileSync } from 'node:fs'
import { line } from './positions.ts'

export type Archive = '7688e76' | 'd9172c5'

export function records(source: Archive): string[][] {
  const file = new URL('../benchmarks/arena-' + source + '.json', import.meta.url)
  const { games } = JSON.parse(readFileSync(file, 'utf8')) as { games: { moves: string }[] }
  return games.map((game) => game.moves.split(' '))
}

export function replay(tokens: string[], ply: number) {
  if (ply < 1 || ply >= tokens.length) throw new Error('Expected a position before the end of the game')
  return line(tokens.slice(0, ply).join(' '))
}
