import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { audit } from '../tools/nnue-audit.ts'

test('the shipped NNUE agrees with independent scalar inference through all phase-seven games and undo', () => {
  const checks = audit()
  const recorded = JSON.parse(
    readFileSync(new URL('../benchmarks/phase8-audit.json', import.meta.url), 'utf8'),
  )
  // Pin only the deterministic checks. Wall-clock timings vary by machine.
  assert.deepEqual(checks, recorded.checks)
  assert.equal(checks.games, 96)
  assert.equal(checks.plies, 12337)
  assert.equal(checks.captures, 1903)
  assert.equal(checks.longest, 374)
  assert.equal(checks.undos, checks.plies)
  assert.ok(checks.nonzero > 0)
  assert.ok(checks.maxAbs > 0 && checks.maxAbs <= 96)
})
