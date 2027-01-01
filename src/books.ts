import { formatFen, iccs, parseFen, type Move } from '../engine/index.ts'
import { type Game, create, defaults, makeMove, title, levels, finish } from './game.ts'
import { type Study, openTree, tryMove } from './study.ts'
import { validatePosition } from './position.ts'
import { puzzles } from './puzzles.ts'

type TreeData = { nodes: [number, string][]; cursor: number }
export type Book = Game & { name?: string; star?: boolean; tree?: TreeData; updated?: number }

export function collectGames(list: Book[], game: Book) {
  const old = list.find((b) => b.id === game.id)
  const current = {
    ...game,
    updated: Date.now(),
    star: game.star ?? old?.star,
    name: game.name ?? old?.name,
  }
  let recent = 0
  return [current, ...list.filter((b) => b.id !== game.id)].filter((b) => b.star || ++recent <= 25)
}

// Parent indices refer only to earlier nodes. Zero is the end of the recorded main line.
export function snapshot(study: Study, name: string): Book {
  const origin = study.parents[0] ?? study.game
  const queue = [origin],
    nodes: TreeData['nodes'] = []
  for (let i = 0; i < queue.length; i++)
    for (const child of study.branches.get(queue[i]) ?? []) {
      queue.push(child)
      nodes.push([i, iccs(child.steps.at(-1)!.move!)])
    }
  if (nodes.length > 1000) throw Error('单份研究最多保存 1000 个变化节点')
  return {
    ...origin,
    id: create().id,
    name: name.trim().slice(0, 48) || '局面研究',
    star: true,
    tree: { nodes, cursor: queue.indexOf(study.game) },
  }
}

function coordinates(code: string): Move {
  if (typeof code !== 'string' || !/^[a-i][0-9][a-i][0-9]$/.test(code)) throw Error('ICCS 坐标有误')
  const square = (i: number) => code.charCodeAt(i) - 97 + (9 - Number(code[i + 1])) * 9
  return { from: square(0), to: square(2) }
}

export function restore(book: Book): Study {
  const root = openTree(book, book.steps.length - 1)
  if (!book.tree) return root
  const { nodes, cursor } = book.tree
  if (
    !Array.isArray(nodes) ||
    nodes.length > 1000 ||
    !Number.isInteger(cursor) ||
    cursor < 0 ||
    cursor > nodes.length
  )
    throw Error('变化索引有误')
  const games = [root.game],
    parents: number[] = [-1]
  const seen = new Set<string>()
  for (const entry of nodes) {
    if (!Array.isArray(entry) || entry.length !== 2) throw Error('变化数据有误')
    const [index, code] = entry
    if (!Number.isInteger(index) || index < 0 || index >= games.length) throw Error('变化起点有误')
    const parent = games[index]
    const next = tryMove(parent, coordinates(code))
    if (next === parent || seen.has(index + code)) throw Error('变化中含非法或重复走法')
    seen.add(index + code)
    const children = root.branches.get(parent) ?? []
    children.push(next)
    root.branches.set(parent, children)
    games.push(next)
    parents.push(index)
  }
  const path: Game[] = []
  for (let i = parents[cursor]; i >= 0; i = parents[i]) path.push(games[i])
  return { ...root, game: games[cursor], parents: path.reverse() }
}

export function encodeBook(g: Book) {
  return JSON.stringify({
    version: 1,
    format: 'yijing',
    name: g.name ?? title(g),
    fen: formatFen(g.steps[0].board, g.startSide ?? 1),
    mode: g.mode,
    level: g.level,
    puzzle: g.puzzle,
    minutes: g.minutes,
    side: g.side,
    moves: g.steps.slice(1).map((s) => iccs(s.move!)),
    clocks: g.steps.map((s) => s.clock),
    result: g.result,
    tree: g.tree,
  })
}

export function decodeBook(text: string): Book {
  if (text.length > 512000) throw Error('棋谱文件过大')
  let data
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw Error('请选择弈境 JSON 棋谱文件')
  }
  if (
    data?.version !== 1 ||
    data.format !== 'yijing' ||
    !Array.isArray(data.moves) ||
    data.moves.length > 2000 ||
    typeof data.fen !== 'string' ||
    data.fen.length > 160
  )
    throw Error('不支持的棋谱版本或格式')
  const position = parseFen(data.fen)
  const error = validatePosition(position.board, position.side)
  // Keep old composed diagrams portable even if a pawn was placed off its file.
  if (error && !puzzles.some((p) => position.side === 1 && p.board.join() === position.board.join()))
    throw Error(error)
  const mode = data.mode
  if (
    !['ai', 'local', 'room', 'puzzle'].includes(mode) ||
    ![1, -1].includes(data.side) ||
    ![0, 5, 15, 30].includes(data.minutes) ||
    !Number.isInteger(data.level) ||
    !levels[data.level]
  )
    throw Error('棋局设置有误')
  if (
    mode === 'puzzle' &&
    (!Number.isInteger(data.puzzle) ||
      position.side !== 1 ||
      puzzles[data.puzzle]?.board.join() !== position.board.join())
  )
    throw Error('残局与题目不符')
  let game = create(
    {
      ...defaults,
      mode,
      puzzle: mode === 'puzzle' ? data.puzzle : undefined,
      side: data.side,
      level: data.level,
      minutes: 0,
    },
    position,
  )
  for (const code of data.moves) {
    const next = makeMove(game, coordinates(code), 0)
    if (next === game) throw Error('第 ' + game.steps.length + ' 手不合法')
    game = next
  }
  if (data.result !== undefined) {
    if (!data.result || typeof data.result !== 'object') throw Error('对局结果有误')
    const { reason, winner } = data.result
    if (
      (reason === '未能在限定步数内取胜' && (mode !== 'puzzle' || winner !== -1)) ||
      (reason === '超时' && !data.minutes) ||
      ![-1, 0, 1].includes(winner) ||
      typeof reason !== 'string' ||
      reason.length > 30 ||
      (game.result
        ? winner !== game.result.winner || reason !== game.result.reason
        : !['认输', '超时', '断线超时', '双方离线', '双方议和', '未能在限定步数内取胜'].includes(
            reason,
          ) || (winner === 0) !== ['双方议和', '双方离线'].includes(reason))
    )
      throw Error('对局结果有误')
    game = finish(game, winner, reason, 0)
  }
  if (!Array.isArray(data.clocks) || data.clocks.length !== game.steps.length)
    throw Error('用时数据有误')
  game.steps.forEach((step, i) => {
    const times = data.clocks[i]
    if (
      !Array.isArray(times) ||
      times.length !== 2 ||
      !times.every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw Error('用时数据有误')
    step.clock = times
  })
  if (data.tree !== undefined && (!data.tree || typeof data.tree !== 'object'))
    throw Error('变化数据有误')
  const tree: TreeData | undefined = data.tree
    ? { nodes: data.tree.nodes, cursor: data.tree.cursor }
    : undefined
  const book = {
    ...game,
    minutes: data.minutes,
    name: typeof data.name === 'string' ? data.name.slice(0, 48) : title(game),
    star: true,
    tree,
    updated: Date.now(),
  }
  if (data.tree) restore(book)
  return book
}
