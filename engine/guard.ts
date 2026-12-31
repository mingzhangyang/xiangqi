import { type Board, type Move, hasMove, moves, play } from './rules.ts'

// Repeated refutations often involve the same attack. Reorder only moves
// found in the new legal list, since a defense may have broken the line.
function prefer(list: Move[], preferred?: Move) {
  if (!preferred) return
  for (let i = 1; i < list.length; i++) {
    const m = list[i]
    if (m.from === preferred.from && m.to === preferred.to) {
      list[i] = list[0]
      list[0] = m
      return
    }
  }
}

// Verify a candidate against every opponent threat over the next three
// plies, including quiet moves and stalemate. Never modify the search board.
export class MateGuard {
  private threat?: Move
  private finish?: Move

  loss(board: Board, side: number, candidate: Move, visit: () => void) {
    visit()
    const b = play(board, candidate)
    const attacks = moves(b, -side)
    prefer(attacks, this.threat)
    let forced = false
    for (const attack of attacks) {
      visit()
      const after = play(b, attack)
      if (forced) {
        // A shorter mate still takes precedence over an existing proof.
        if (!hasMove(after, side)) return 2
        continue
      }
      const defenses = moves(after, side)
      if (!defenses.length) return 2
      forced = defenses.every((reply) => {
        visit()
        const last = play(after, reply)
        const replies = moves(last, -side)
        prefer(replies, this.finish)
        for (const m of replies) {
          visit()
          const { from, to } = m
          const victim = last[to]
          last[to] = last[from]
          last[from] = 0
          const terminal = !hasMove(last, side)
          last[from] = last[to]
          last[to] = victim
          if (terminal) {
            this.finish = m
            return true
          }
        }
        return false
      })
      if (forced) this.threat = attack
    }
    return forced ? 4 : 0
  }
}
