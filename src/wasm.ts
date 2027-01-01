import type { Board, Move } from '../engine/index.ts'

type Engine = {
  memory: WebAssembly.Memory
  input(): number
  analyze(side: number, count: number, depth: number, ms: number, nnue: number): number
}

// Instantiate once per worker. Reacquire memory after every call (memory.grow).
export function loadEngine(bytes: Uint8Array<ArrayBuffer>) {
  const module = new WebAssembly.Module(bytes)
  const api = new WebAssembly.Instance(module, { env: { clock: () => performance.now() } })
    .exports as unknown as Engine
  return (
    b: Board,
    side: number,
    depth: number,
    ms = 0,
    nnue: boolean | 'deep' | 'legacy' = false,
    previous: string[] = [],
  ) => {
    const boards = [b, ...previous.slice(-10).map((s) => s.split(',').map(Number))]
    const offset = api.input()
    const input = new Int8Array(api.memory.buffer, offset, 990)
    boards.forEach((cells, i) => {
      if (cells.length !== 90 || cells.some((p) => !Number.isInteger(p) || Math.abs(p) > 7))
        throw new Error('Invalid WASM board')
      input.set(cells, i * 90)
    })
    const mode = nnue === 'deep' ? 2 : nnue === 'legacy' ? 3 : Number(nnue)
    const ptr = api.analyze(side, boards.length - 1, depth, ms, mode)
    if (!ptr) throw new Error('Invalid WASM search')
    const [code, score, completed, nodes] = new Int32Array(api.memory.buffer, ptr, 4)
    const move: Move | undefined = code < 0 ? undefined : { from: Math.floor(code / 90), to: code % 90 }
    return { move, score, depth: completed, nodes, memoryBytes: api.memory.buffer.byteLength }
  }
}
