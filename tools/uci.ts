// A local, trusted UCI executable. No shell, network, or engine code in the app.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { iccs, type Move } from '../engine/index.ts'

// Dedicated Xiangqi engines generally use ICCS. Fairy-Stockfish's UCI
// protocol uses ranks 1..10, including two-digit ranks on the back row.
export function uciMove(move: Move, oneBased: boolean) {
  const token = iccs(move)
  return oneBased ? token.replace(/\d/g, (n) => String(Number(n) + 1)) : token
}

export function parseUciMove(token: string, oneBased: boolean): Move {
  const match = /^([a-i])(10|[0-9])([a-i])(10|[0-9])$/.exec(token)
  if (!match) throw new Error('Invalid UCI bestmove: ' + token)
  const square = (file: string, rank: string) => {
    const r = Number(rank) - Number(oneBased)
    if (r < 0 || r > 9) throw new Error('Out-of-range UCI rank: ' + token)
    return (9 - r) * 9 + file.charCodeAt(0) - 97
  }
  return { from: square(match[1], match[2]), to: square(match[3], match[4]) }
}

export class UciSession {
  private send: (command: string) => void
  private failure?: Error
  private pending?: {
    accept: (line: string) => boolean
    resolve: (line: string) => void
    reject: (e: Error) => void
  }
  private oneBased = false
  private name = ''
  private variant?: string
  private threads = false

  constructor(send: (command: string) => void) {
    this.send = send
  }

  receive(raw: string) {
    const line = raw.trim()
    const waiting = this.pending
    if (waiting && waiting.accept(line)) waiting.resolve(line)
  }

  fail(error: Error) {
    this.failure = error
    this.pending?.reject(error)
  }

  private async ask(command: string, accept: (line: string) => boolean, timeout = 10000) {
    if (this.failure) throw this.failure
    if (this.pending) throw new Error('Concurrent UCI requests')
    const response = new Promise<string>((resolve, reject) => {
      this.pending = { accept, resolve, reject }
    })
    const timer = setTimeout(
      () => this.fail(new Error('UCI timeout on ' + command.split(' ')[0])),
      timeout,
    )
    try {
      this.send(command)
      return await response
    } finally {
      clearTimeout(timer)
      this.pending = undefined
    }
  }

  async initialize(profile?: string) {
    let evalOption: string | undefined
    await this.ask('uci', (line) => {
      if (line.startsWith('id name ')) this.name = line.slice(8).trim()
      if (/^option name UCI_Variant /i.test(line)) this.variant = line
      if (/^option name Eval type combo /i.test(line)) evalOption = line
      if (/^option name Threads /i.test(line)) this.threads = true
      return line === 'uciok'
    })
    if (!this.name) throw new Error('Missing UCI engine name')
    const commands = []
    if (this.variant) {
      if (!/\bvar xiangqi\b/i.test(this.variant)) throw new Error('UCI engine lacks the xiangqi variant')
      commands.push('setoption name UCI_Variant value xiangqi')
    }
    if (profile !== undefined) {
      if (
        !/^(legacy|classic|deep|nnue)$/.test(profile) ||
        !evalOption?.split(' var ').slice(1).includes(profile)
      )
        throw new Error('Unsupported Eval option: ' + profile)
      commands.push('setoption name Eval value ' + profile)
    }
    if (this.threads) commands.push('setoption name Threads value 1')
    this.oneBased = /fairy-stockfish/i.test(this.name)
    await this.ask([...commands, 'isready'].join('\n'), (s) => s === 'readyok')
    return this.name
  }

  async newGame() {
    await this.ask('ucinewgame\nisready', (s) => s === 'readyok')
  }

  private position(history: Move[]) {
    const tail = history.length
      ? ' moves ' + history.map((m) => uciMove(m, this.oneBased)).join(' ')
      : ''
    return 'position startpos' + tail
  }

  // Fixed depth, fresh hash for every label. Only accept a principal, exact score.
  async label(history: Move[], depth: number) {
    if (!Number.isSafeInteger(depth) || depth < 1) throw new Error('Invalid depth')
    await this.newGame()
    let score: number | undefined
    const line = await this.ask(this.position(history) + '\ngo depth ' + depth, (s) => {
      const d = /\bdepth (\d+)\b/.exec(s)
      const value = /\bscore (cp|mate) (-?\d+)\b/.exec(s)
      const pv = /\bmultipv (\d+)\b/.exec(s)
      if (d && +d[1] === depth && value && (!pv || +pv[1] === 1) && !/upperbound|lowerbound/.test(s)) {
        const n = Number(value[2])
        score = value[1] === 'mate' ? Math.sign(n) * 10000 : n
      }
      return s.startsWith('bestmove ')
    })
    if (score === undefined)
      throw new Error('Missing exact UCI score at depth ' + depth + ' for ' + this.position(history))
    return { score, move: parseUciMove(line.split(/\s+/)[1], this.oneBased) }
  }

  // For retrospective analysis of our own games. A forced root move gets
  // the same horizon, history and fresh TT as its alternative.
  async review(history: Move[], depth: number, only?: Move) {
    if (!Number.isSafeInteger(depth) || depth < 1) throw new Error('Invalid depth')
    await this.newGame()
    const suffix = only ? ' searchmoves ' + uciMove(only, this.oneBased) : ''
    let result: { depth: number; score: number; pv: string } | undefined
    const line = await this.ask(this.position(history) + '\ngo depth ' + depth + suffix, (s) => {
      const info = /^info depth (\d+) score (cp|mate) (-?\d+) .* pv (.+)$/.exec(s)
      if (info && (+info[1] === depth || info[2] === 'mate')) {
        result = {
          depth: +info[1],
          score: info[2] === 'mate' ? 10000 * Math.sign(+info[3]) : +info[3],
          pv: info[4],
        }
      }
      return s.startsWith('bestmove ')
    })
    const move = line.split(/\s+/)[1]
    if (!result || result.pv.split(' ')[0] !== move || (only && uciMove(only, this.oneBased) !== move))
      throw new Error('Unexpected review result ' + line)
    return result
  }

  async choose(history: Move[], timeMs: number) {
    const line = await this.ask(
      this.position(history) + '\ngo movetime ' + timeMs,
      (s) => s.startsWith('bestmove '),
      timeMs + 5000,
    )
    return parseUciMove(line.split(/\s+/)[1], this.oneBased)
  }
}

export class UciOpponent extends UciSession {
  private child: ChildProcessWithoutNullStreams

  constructor(file: string) {
    const child = spawn(file, [], { stdio: 'pipe' })
    super((command) => child.stdin.write(command + '\n'))
    this.child = child
    child.stderr.resume()
    child.on('error', (err) => this.fail(err))
    child.stdin.on('error', (err) => this.fail(err))
    child.on('close', (code) => this.fail(new Error('UCI engine exited: ' + code)))
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('line', (raw) => this.receive(raw))
  }

  close() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return
    this.child.stdin.end('quit\n')
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 1000)
    timer.unref()
    this.child.once('close', () => clearTimeout(timer))
  }
}
