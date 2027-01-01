import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileNetwork, formatFen } from '../engine/index.ts'
import { encode } from '../tools/nnue-fit.ts'
import { line } from '../tools/positions.ts'
import { fitDeep, inputKey, measureDeep, settings } from '../tools/train10.ts'

const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url))
const phase8 = compileNetwork(JSON.parse(read('engine/phase8.json').toString()))

function sample(sequence: string, split: 'train' | 'validation' | 'test', wdl: number) {
  const { board, side } = line(sequence)
  return encode({ split, fen: formatFen(board, side), wdl, score: 420 * wdl })
}

const train = [sample('c3c4', 'train', 1), sample('h2e2', 'train', -1)]
const validation = [sample('c3c4 h9g7', 'validation', -1), sample('h2e2 h9g7', 'validation', 1)]

test('deep training updates both layers and selects reproducible integer predictions', () => {
  const model = fitDeep(train, validation)
  assert.deepEqual(model.spec, fitDeep(train, validation).spec)
  const metrics = measureDeep(validation, model, phase8)
  assert.equal(metrics.quantized.crossEntropy, Math.min(...model.history))
  assert.ok(metrics.quantized.crossEntropy < metrics.prior.crossEntropy)
  assert.ok(metrics.quantization.maxAbsoluteError < 2)
  const inverse = fitDeep(
    train.map((row) => ({ ...row, target: 1 - row.target, search: 1 - row.search })),
    validation,
  )
  assert.notDeepEqual(model.spec.input, inverse.spec.input)
  assert.notDeepEqual(model.spec.weights, inverse.spec.weights)
  assert.notDeepEqual(model.spec.output, inverse.spec.output)
})

test('fit rejects held-out rows and folded features crossing the split boundary', () => {
  const held = sample('b0c2', 'test', 0)
  assert.throws(() => fitDeep([...train, held], validation), /separate nonempty/)
  assert.throws(() => fitDeep(train, [held]), /separate nonempty/)
  const mirror = sample('g3g4', 'validation', -1)
  assert.equal(inputKey(mirror), inputKey(train[0]))
  assert.equal(inputKey(mirror), inputKey({ ...mirror, own: mirror.other, other: mirror.own }))
  assert.throws(() => fitDeep(train, [mirror]), /Repeated NNUE input/)
})

test('training report binds both archives, v1 and v2 to the selected checkpoint', () => {
  const report = JSON.parse(read('benchmarks/phase10-training.json').toString())
  const sha = (file: string) => createHash('sha256').update(read(file)).digest('hex')
  assert.deepEqual(report.settings, settings)
  assert.equal(report.sources.length, 2)
  for (const source of report.sources) assert.equal(source.sha256, sha(source.file))
  assert.equal(report.modelSha256, sha('engine/phase10.json'))
  assert.equal(report.phase8Sha256, sha('engine/phase8.json'))
  const losses: number[] = report.validationCrossEntropy
  assert.equal(report.selectedEpoch, 1 + losses.indexOf(Math.min(...losses)))
  assert.equal(report.results.validation.quantized.crossEntropy, Math.min(...losses))
  assert.equal(losses.length, Math.min(settings.epochs, report.selectedEpoch + settings.patience))
  const { train, validation, test } = report.results
  assert.deepEqual([train.openings, validation.openings, test.openings], [16, 4, 4])
})
