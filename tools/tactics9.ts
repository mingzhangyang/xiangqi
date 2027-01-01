// Run the same attack and defense puzzles through each engine. The independent
// TS solver in tactics.ts is the only judge and never chooses a candidate.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { formatFen, moves, compileEvaluation, compileNetwork, phase5Weights } from '../engine/index.ts'
import { tactics, defensiveTactics } from './tactics.ts'
import { parseUciMove } from './uci.ts'
import { loadEngine } from '../src/wasm.ts'

const wasm = loadEngine(new Uint8Array(readFileSync('src/yijing.wasm')))
const audit = []
for (const nnue of [false, true, 'deep'] as const) {
  const options = nnue
    ? {
        evaluator: compileEvaluation(
          phase5Weights,
          compileNetwork(
            JSON.parse(
              readFileSync(nnue === 'deep' ? 'engine/phase10.json' : 'engine/phase8.json', 'utf8'),
            ),
          ),
        ),
      }
    : {}
  const expected = new Map<string, string>()
  for (const engine of ['ts', 'native', 'wasm']) {
    const run: Parameters<typeof tactics>[1] =
      engine === 'ts'
        ? undefined
        : (b, s, { depth }) => {
            const fen = formatFen(b, s)
            const r =
              engine === 'wasm'
                ? wasm(b, s, depth!, 0, nnue)
                : (() => {
                    const [token, score, done, nodes] = execFileSync(
                      'rust/target/release/examples/measure',
                      [[1, nnue === 'deep' ? 2 : +nnue, depth, 0, fen].join(' ')],
                      {
                        stdio: ['ignore', 'pipe', 'inherit'],
                        encoding: 'utf8',
                      },
                    ).split(' ')
                    return {
                      move: parseUciMove(token, false),
                      score: +score,
                      depth: +done,
                      nodes: +nodes,
                    }
                  })()
            assert.ok(moves(b, s).some((m) => m.from === r.move?.from && m.to === r.move.to))
            const result = JSON.stringify([r.move, r.score, r.depth, r.nodes])
            if (engine === 'native') expected.set(fen, result)
            else assert.equal(result, expected.get(fen))
            return { ...r, defenseExtensions: undefined }
          }
    const attack = tactics(options, run)
    const defense = defensiveTactics(options, run)
    assert.ok(attack.every((r) => r.passed) && defense.every((r) => r.passed), engine + ' ' + nnue)
    audit.push({
      engine,
      nnue,
      attacksPassed: attack.filter((r) => r.passed).length,
      defensesPassed: defense.filter((r) => r.passed).length,
      attack,
      defense,
    })
  }
}
console.log(JSON.stringify(audit, null, 2))
