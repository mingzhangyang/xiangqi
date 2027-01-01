import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import * as engine from '../engine/index.ts'

type Profile = {
  evaluator?: engine.Evaluator
  network?: engine.NetworkSpec | engine.DeepNetworkSpec
  candidateNetwork?: { schema: string; hidden: number; sha256: string }
}

// A single read binds the compiled candidate and the file fingerprint reported
// by the tournament. Keep raw tensors only for replayable self-play archives.
export function readProfile(file?: string): Profile {
  if (!file) return {}
  const bytes = readFileSync(file)
  const data = JSON.parse(bytes.toString('utf8'))
  if (data?.schema === 'yijing-nnue-v1' || data?.schema === 'yijing-nnue-v2') {
    const network = engine.compileNetwork(data)
    return {
      evaluator: engine.compileEvaluation(engine.phase5Weights, network),
      network: data,
      candidateNetwork: {
        schema: data.schema,
        hidden: data.hidden,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    }
  }
  if (!data?.weights) throw new Error('Expected a training report with weights or a Yijing NNUE model')
  return { evaluator: engine.compileEvaluation(data.weights) }
}

// Keep the previous evaluator-only helper for existing local scripts.
export function loadProfile(file?: string) {
  return readProfile(file).evaluator
}
