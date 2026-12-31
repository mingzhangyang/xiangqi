import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseFen, phase5Weights } from '../engine/index.ts'
import { dataset, splits, type Sample } from './dataset.ts'
import { calibrate, example, fit, measure } from './model.ts'
import type { Archive } from './selfplay.ts'

function features(rows: Sample[]) {
  return rows.map(({ fen, wdl }) => {
    const { board, side } = parseFen(fen)
    return example(board, side, (1 + wdl) / 2)
  })
}

const hash = (data: string) => createHash('sha256').update(data).digest('hex')
export function jsonl(rows: Sample[]) {
  return rows.map((r) => JSON.stringify(r) + '\n').join('')
}

export function learn(data: Archive, replay = false) {
  const { stats, rows } = dataset(data, replay)
  const train = features(rows.train)
  const weights = fit(train)
  const scales = { prior: calibrate(train, phase5Weights), candidate: calibrate(train, weights) }
  const results = Object.fromEntries(
    splits.map((split) => {
      const samples = rows[split],
        inputs = split === 'train' ? train : features(samples)
      return [
        split,
        {
          games: new Set(samples.map((s) => s.gameId)).size,
          openings: new Set(samples.map((s) => data.games[s.gameId - 1].opening)).size,
          sha256: hash(jsonl(samples)),
          prior: measure(inputs, phase5Weights),
          candidate: measure(inputs, weights),
          calibratedPrior: measure(inputs, phase5Weights, scales.prior),
          calibratedCandidate: measure(inputs, weights, scales.candidate),
        },
      ]
    }),
  )
  const report = {
    schema: data.schema,
    engine: data.engine,
    config: data.config,
    source: hash(JSON.stringify(data)),
    stats,
    scales,
    weights,
    results,
  }
  return { rows, report }
}

if (import.meta.main) {
  const [archive, out, mode] = process.argv.slice(2)
  if (!archive || !out || (mode !== undefined && mode !== '--verify'))
    throw new Error('Usage: node tools/learn.ts games.json directory [--verify]')
  const verify = mode === '--verify'
  const data: Archive = JSON.parse(readFileSync(archive, 'utf8'))
  const { rows, report } = learn(data, verify)
  if (!verify) mkdirSync(out, { recursive: true })
  function output(file: string, contents: string) {
    const path = join(out, file)
    if (verify) {
      if (readFileSync(path, 'utf8') !== contents) throw new Error('Dataset mismatch: ' + file)
    } else writeFileSync(path, contents)
  }
  for (const split of splits) output(split + '.jsonl', jsonl(rows[split]))
  output('report.json', JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
}
