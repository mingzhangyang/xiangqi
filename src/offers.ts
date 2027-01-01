import { type Game, create, finish } from './game.ts'

export type Offer = { id: string; from: number; type: 'draw' | 'rematch' }
type Match = { game: Game; offer?: Offer }
type Request = { offer?: unknown; answer?: unknown; offerId?: unknown }

// Each decision refers to one specific offer, even after reconnecting.
export function negotiate(match: Match, side: number, request: Request): Match {
  const { game, offer } = match
  if (!offer) {
    const type = game.result ? 'rematch' : 'draw'
    if (request.offer !== type) return match
    return { game, offer: { type, from: side, id: crypto.randomUUID() } }
  }
  if (request.offerId !== offer.id) return match
  if (request.answer === 'decline') return { game }
  if (request.answer !== 'accept' || side === offer.from) return match
  if (offer.type === 'draw') return { game: finish(game, 0, '双方议和') }
  return { game: create({ mode: 'room', level: game.level, minutes: game.minutes, side: -game.side }) }
}
