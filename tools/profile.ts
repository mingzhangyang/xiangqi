import { readFileSync } from 'node:fs'
import { compileEvaluation } from '../engine/index.ts'

export function loadProfile(file?: string) {
  if (!file) return undefined
  const report = JSON.parse(readFileSync(file, 'utf8'))
  if (!report?.weights) throw new Error('Expected a training report with weights')
  return compileEvaluation(report.weights)
}
