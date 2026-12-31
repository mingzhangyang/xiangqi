import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileNetwork, formatFen } from '../engine/index.ts'
import { encode, fitNetwork, measureNetwork, settings } from '../tools/nnue-fit.ts'
import { line } from '../tools/positions.ts'

// Synthetic labels on two opening branches. Black is to move in training,
// Red after the reply in validation, so learning must transfer across turns.
function sample(sequence: string, split: 'train' | 'validation' | 'test', wdl: number) {
  const { board, side } = line(sequence)
  return encode({ split, fen: formatFen(board, side), wdl, score: 420 * wdl })
}
const train = [sample('c3c4', 'train', 1), sample('h2e2', 'train', -1)]
const validation = [sample('c3c4 h9g7', 'validation', -1), sample('h2e2 h9g7', 'validation', 1)]

test('sparse training is reproducible and quantization preserves learning on both turns', () => {
  const model = fitNetwork(train, validation)
  const repeat = fitNetwork(train, validation)
  assert.deepEqual(repeat.spec, model.spec)
  assert.deepEqual(repeat.history, model.history)
  assert.equal(model.history.length, settings.epochs)
  assert.equal(model.selected, model.history.indexOf(Math.min(...model.history)) + 1)
  assert.ok(model.history.at(-1)! < model.history[0])
  for (const rows of [train, validation]) {
    const metrics = measureNetwork(rows, model)
    assert.ok(metrics.floating.crossEntropy < metrics.prior.crossEntropy)
    assert.ok(metrics.quantized.mse < metrics.prior.mse)
    assert.ok(metrics.quantization.maxAbsoluteError < 2)
  }
  // Updating only the output layer cannot satisfy this check.
  const flipped = fitNetwork(
    train.map((row) => ({ ...row, target: 1 - row.target, search: 1 - row.search })),
    validation,
  )
  assert.notDeepEqual(flipped.spec.input, model.spec.input)
  assert.notDeepEqual(flipped.spec.output, model.spec.output)
})

test('the trainer never accepts test rows for gradients or epoch selection', () => {
  const held = sample('h0g2', 'test', 0)
  for (const [training, selection] of [
    [[], validation],
    [train, []],
    [validation, train],
    [[...train, held], validation],
    [train, [held]],
  ])
    assert.throws(() => fitNetwork(training, selection), /separate nonempty/)
})

test('the frozen report identifies exact network and game archive bytes', () => {
  const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url))
  const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
  const report = JSON.parse(read('benchmarks/phase8-training.json').toString())
  const bytes = read('engine/phase8.json')
  assert.equal(report.modelSha256, sha256(bytes))
  assert.equal(report.modelBytes, bytes.length)
  assert.equal(report.source.sha256, sha256(read('benchmarks/phase7-games.json')))
  assert.deepEqual(report.settings, settings)
  assert.equal(compileNetwork(JSON.parse(bytes.toString())).hidden, settings.hidden)
  const losses: number[] = report.validationCrossEntropy
  assert.equal(losses.length, settings.epochs)
  assert.equal(report.selectedEpoch, losses.indexOf(Math.min(...losses)) + 1)
  assert.equal(report.results.validation.floating.crossEntropy, Math.min(...losses))
})
