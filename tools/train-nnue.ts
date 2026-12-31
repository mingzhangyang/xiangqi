import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dataset, splits } from './dataset.ts'
import { encode, fitNetwork, measureNetwork, settings } from './nnue-fit.ts'
import type { Archive } from './selfplay.ts'

const hash = (data: string) => createHash('sha256').update(data).digest('hex')

export function train(source: string) {
  const data: Archive = JSON.parse(source)
  const { rows, stats } = dataset(data)
  const training = rows.train.map(encode)
  const validation = rows.validation.map(encode)
  const fitted = fitNetwork(training, validation)
  const model = JSON.stringify(fitted.spec) + '\n'
  // Held-out games enter the computation only after final model selection.
  const sets = { train: training, validation, test: rows.test.map(encode) }
  const results = Object.fromEntries(
    splits.map((name) => [
      name,
      {
        openings: new Set(rows[name].map((row) => data.games[row.gameId - 1].opening)).size,
        games: new Set(rows[name].map((row) => row.gameId)).size,
        ...measureNetwork(sets[name], fitted),
      },
    ]),
  )
  const report = {
    schema: fitted.spec.schema,
    modelSha256: hash(model),
    modelBytes: Buffer.byteLength(model),
    source: {
      sha256: hash(source),
      engine: data.engine,
      schema: data.schema,
      config: data.config,
      stats,
    },
    settings,
    optimizer: 'Adam',
    selection: 'minimum validation floating-point WDL cross-entropy',
    selectedEpoch: fitted.selected,
    validationCrossEntropy: fitted.history,
    results,
  }
  return { model, report }
}

if (import.meta.main) {
  const [input, output, ...extra] = process.argv.slice(2)
  if (!input || !output || extra.length || resolve(input) === resolve(output))
    throw new Error('Usage: node tools/train-nnue.ts games.json network.json')
  const { model, report } = train(readFileSync(input, 'utf8'))
  writeFileSync(output, model)
  console.log(JSON.stringify(report, null, 2))
}
