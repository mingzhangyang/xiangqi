// Exercise the deployed worker without WebAssembly, including a non-book
// response on the highest difficulty. No DOM or development server required.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const file = readdirSync('dist/assets').find((f) => /^worker-.*\.js$/.test(f))
const source = readFileSync('dist/assets/' + file, 'utf8')
let result
const self = {
  postMessage: (value) => {
    result = value
  },
}
runInNewContext(source, { self, atob, performance, WebAssembly: undefined })
const b = Array(90).fill(0)
b[4] = -1
b[17] = 5
b[84] = 1
for (const engine of ['wasm', 'nnue', 'deep']) {
  result = undefined
  await self.onmessage({ data: { b, side: 1, previous: [], level: 2, engine } })
  assert.equal(result.backend, 'ts')
  assert.equal(result.move.from, 17)
  assert.equal(result.move.to, 14)
}
console.log('Worker fallback OK')
