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

  async initialize() {
    await this.ask('uci', (line) => {
      if (line.startsWith('id name ')) this.name = line.slice(8).trim()
      if (/^option name UCI_Variant /i.test(line)) this.variant = line
      if (/^option name Threads /i.test(line)) this.threads = true
      return line === 'uciok'
    })
    if (!this.name) throw new Error('Missing UCI engine name')
    const commands = []
    if (this.variant) {
      if (!/\bvar xiangqi\b/i.test(this.variant)) throw new Error('UCI engine lacks the xiangqi variant')
      commands.push('setoption name UCI_Variant value xiangqi')
    }
    if (this.threads) commands.push('setoption name Threads value 1')
    this.oneBased = /fairy-stockfish/i.test(this.name)
    await this.ask([...commands, 'isready'].join('\n'), (s) => s === 'readyok')
    return this.name
  }

  async newGame() {
    await this.ask('ucinewgame\nisready', (s) => s === 'readyok')
  }

  async choose(history: Move[], timeMs: number) {
    const tail = history.length
      ? ' moves ' + history.map((m) => uciMove(m, this.oneBased)).join(' ')
      : ''
    const line = await this.ask(
      'position startpos' + tail + '\ngo movetime ' + timeMs,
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
