import test from 'node:test'
import assert from 'node:assert/strict'
import { UciSession, parseUciMove, uciMove } from '../tools/uci.ts'

test('UCI coordinates round-trip ICCS and Fairy-Stockfish ranks 1 to 10', () => {
  for (const shifted of [true, false])
    for (let from = 0; from < 90; from++) {
      const m = { from, to: 89 - from }
      assert.deepEqual(parseUciMove(uciMove(m, shifted), shifted), m)
    }
  assert.equal(uciMove({ from: 7, to: 24 }, true), 'h10g8')
  for (const token of ['0000', '(none)', 'i10a8', 'a1j1', 'a2a3p', 'a02a03']) {
    assert.throws(() => parseUciMove(token, false))
  }
  assert.throws(() => parseUciMove('a0a1', true))
})

test('a local UCI engine receives a fresh game, the entire opening and the time budget', async () => {
  const sent: string[] = []
  const uci = new UciSession((command) => {
    const lines = command.split('\n')
    sent.push(...lines)
    if (command === 'uci') {
      uci.receive('id name Fairy-Stockfish fixture')
      uci.receive('option name UCI_Variant type combo default chess var chess var xiangqi')
      uci.receive('option name Threads type spin default 2')
      uci.receive('uciok')
    }
    if (lines.includes('isready')) uci.receive('readyok')
    if (lines.at(-1)?.startsWith('go ')) {
      uci.receive('info depth 3')
      uci.receive('bestmove h1g3 ponder i10h10')
    }
  })
  assert.equal(await uci.initialize(), 'Fairy-Stockfish fixture')
  await uci.newGame()
  assert.deepEqual(
    await uci.choose(
      [
        { from: 70, to: 67 },
        { from: 7, to: 24 },
      ],
      60,
    ),
    { from: 88, to: 69 },
  )
  assert.deepEqual(sent, [
    'uci',
    'setoption name UCI_Variant value xiangqi',
    'setoption name Threads value 1',
    'isready',
    'ucinewgame',
    'isready',
    'position startpos moves h3e3 h10g8',
    'go movetime 60',
  ])
})

test('unsupported variants and early UCI exits fail the match', async () => {
  const chess = new UciSession(() => {
    chess.receive('id name fixture')
    chess.receive('option name UCI_Variant type combo default chess var chess')
    chess.receive('uciok')
  })
  await assert.rejects(chess.initialize(), /lacks the xiangqi variant/)
  const opponent = new UciSession(() => {})
  const ready = opponent.initialize()
  opponent.fail(new Error('UCI engine exited'))
  await assert.rejects(ready, /exited/)
  await assert.rejects(opponent.newGame(), /exited/)
})

test('fixed-depth labels reject bounds, stale depths and secondary lines', async () => {
  let exact = 'info depth 6 score cp -111'
  const engine = new UciSession((command) => {
    if (command.includes('isready')) engine.receive('readyok')
    if (command.endsWith('go depth 6')) {
      engine.receive(exact)
      engine.receive('info depth 5 score cp 123')
      engine.receive('info depth 6 multipv 2 score cp 321')
      engine.receive('info depth 6 score cp 555 lowerbound')
      engine.receive('bestmove h0g2')
    }
  })
  assert.equal((await engine.label([], 6)).score, -111)
  exact = 'info depth 6 score mate 4'
  assert.equal((await engine.label([], 6)).score, 10000)
  exact = ''
  await assert.rejects(engine.label([], 6), /Missing exact/)
})

test('the arena must select an advertised evaluation mode before requesting a game', async () => {
  const sent: string[] = []
  const uci = new UciSession((command) => {
    sent.push(command)
    if (command === 'uci') {
      uci.receive('id name fixture')
      uci.receive('option name Eval type combo default classic var classic var deep')
      uci.receive('uciok')
    }
    if (command.endsWith('isready')) uci.receive('readyok')
  })
  await uci.initialize('deep')
  assert.equal(sent.at(-1), 'setoption name Eval value deep\nisready')
  await assert.rejects(uci.initialize('nnue'), /Unsupported Eval/)
  await assert.rejects(uci.initialize('classic\nquit'), /Unsupported Eval/)
})

test('a loss review accepts early mate but never a different move or a partial layer', async () => {
  const sent: string[] = []
  let info = 'info depth 4 score mate 2 time 10 nodes 300 nps 30000 pv h0g2 h9g7'
  const uci = new UciSession((command) => {
    sent.push(command)
    if (command.endsWith('isready')) uci.receive('readyok')
    if (command.includes('go depth ')) {
      uci.receive(info)
      uci.receive('bestmove h0g2')
    }
  })
  const move = parseUciMove('h0g2', false)
  assert.deepEqual(await uci.review([], 6, move), { depth: 4, score: 10000, pv: 'h0g2 h9g7' })
  assert.deepEqual(sent, ['ucinewgame\nisready', 'position startpos\ngo depth 6 searchmoves h0g2'])
  await assert.rejects(uci.review([], 6, parseUciMove('b0c2', false)), /Unexpected review/)
  info = info.replace('mate 2', 'cp 20')
  await assert.rejects(uci.review([], 6), /Unexpected review/)
})
