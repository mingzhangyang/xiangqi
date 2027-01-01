import type { Move } from './engine.ts'
import type { Game } from './game.ts'
import { openTree, extend } from './study.ts'

export type Shared = { root: number; line: Move[]; by: number; seq: number }
export function reconstruct(g: Game, s: Shared) {
  return s.line.reduce(extend, openTree(g, s.root))
}
// Only accept edits to the exact shared position the author saw.
export function revise(
  g: Game,
  s: Shared | undefined,
  by: number,
  edit: { seq: number; root?: number; move?: Move; depth?: number },
): Shared | undefined {
  if (!g.result || edit.seq !== (s?.seq ?? 0)) return
  const seq = edit.seq + 1
  const { root, depth, move } = edit
  if (root !== undefined) {
    if (Number.isInteger(root) && root >= 0 && root < g.steps.length) return { root, line: [], by, seq }
    return
  }
  if (!s) return
  if (depth !== undefined && Number.isInteger(depth) && depth >= 0 && depth < s.line.length)
    return { root: s.root, line: s.line.slice(0, depth), by, seq }
  if (!move || s.line.length >= 24) return
  const before = reconstruct(g, s)
  const next = extend(before, { from: move.from, to: move.to })
  if (next !== before) return { root: s.root, line: [...s.line, next.game.steps.at(-1)!.move!], by, seq }
}
