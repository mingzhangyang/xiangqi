// New starting positions for the longer rematch. Choose four plies before
// either competing binary runs. The book and seed are separate from training.
import { line, validationOpenings } from './positions.ts'
import { prefix } from './selfplay.ts'

export function continuations() {
  return validationOpenings.map(({ name }, i) => ({
    name: name + '（变例）',
    ...line(prefix({ seed: 100271 }, i, validationOpenings).prefix.join(' ')),
  }))
}
