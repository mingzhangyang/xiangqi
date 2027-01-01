import { type Board, type Move, initial, parseFen, play, notation } from '../engine/index.ts'
import { puzzles } from './puzzles.ts'

export type BaseTask = {
  id: string
  board: Board
  side: number
  title: string
  topic: string
  prompt: string
}
export type Tactic = BaseTask & { kind: 'mate'; limit: number }
export type Lesson = BaseTask & {
  kind: 'rule' | 'opening'
  answers: Move[]
  explain: string
  setup: Move[]
}

function tactic(id: string, title: string, limit: number, source: string | Board): Tactic {
  return {
    id: 'mate-' + id,
    kind: 'mate',
    title,
    limit,
    side: 1,
    board: typeof source === 'string' ? parseFen(source).board : source,
    topic: limit + ' 步取胜',
    prompt:
      limit === 1
        ? '执红走一步，让黑方无棋可走。将死或困毙都算赢。'
        : '执红在 ' + limit + ' 步内取胜。每走一步，黑方都会尝试化解。',
  }
}

// Keep the older composed diagrams intact. The practice version of 马后炮
// places the black pawn on a reachable file.
export const tactics: Tactic[] = [
  tactic('rook', '单车困毙', 1, '4k4/8R/9/9/9/9/9/9/9/3K5 w'),
  ...puzzles.map(({ title, board, limit }, i) =>
    tactic('classic-' + i, title, limit, i === 2 ? '4k1b2/9/4N4/2p6/P8/7C1/1r7/9/9/4K4 w' : board),
  ),
  tactic('pawn', '兵车合击', 1, '4k4/9/5P3/9/9/R8/9/9/9/3K5 w'),
  tactic('center', '中兵破士', 2, '3aka3/9/4P4/6R2/9/9/9/9/9/4K4 w'),
  tactic('file', '借帅封路', 2, '4k4/9/9/8R/9/9/9/9/9/3K5 w'),
  tactic('wing', '侧翼进车', 2, '4k4/9/9/9/9/9/9/9/9/R2K5 w'),
  tactic('corner', '角马回旋', 3, 'N2ak1b2/4a4/9/9/1R7/9/9/9/9/3K5 w'),
  tactic('guard', '巧破双士', 3, '3ak1b2/4N4/9/9/1R7/9/9/9/9/3K5 w'),
  tactic('pair', '车马联手', 2, '4k4/9/9/6N2/3R5/9/9/9/9/3K5 w'),
]

type Pair = [number, number]
const step = ([from, to]: Pair): Move => ({ from, to })
function rule(
  id: string,
  title: string,
  fen: string,
  answers: Pair[],
  prompt: string,
  explain: string,
): Lesson {
  return {
    id: 'rule-' + id,
    title,
    kind: 'rule',
    topic: '行棋规则',
    ...parseFen(fen),
    answers: answers.map(step),
    prompt,
    explain,
    setup: [],
  }
}
export const rules: Lesson[] = [
  rule(
    'horse',
    '马腿',
    '4k4/9/9/9/9/3p5/4P1p2/4N4/9/3K5 w',
    [[67, 60]],
    '马走日，先直再斜。红马前面有兵挡路，试着吃掉一枚黑卒。',
    '红兵挡住了向前的马腿。马可以先向侧面迈一步，再斜走一步。',
  ),
  rule(
    'screen',
    '炮架',
    '4k4/9/9/9/p5p2/9/P8/9/C5C2/3K5 w',
    [[72, 36]],
    '炮吃子时必须隔一枚棋子。用红炮吃掉一枚黑卒。',
    '隔在炮和目标之间的棋子叫炮架，红黑都可以。炮不吃子时不能越子。',
  ),
  rule(
    'eye',
    '象眼',
    '4k4/9/9/9/9/2p3p2/3N5/4B4/9/3K5 w',
    [[67, 51]],
    '相走田，不能过河。避开被红马堵住的象眼，吃一枚黑卒。',
    '田字中心有棋子，相就过不去。右上方的象眼是空的。',
  ),
  rule(
    'face',
    '将帅照面',
    '4k4/9/9/9/9/9/4Cnp2/9/9/4K4 w',
    [[58, 40]],
    '将帅不能在同一路直接相对。让红炮前进两格，仍挡在将帅之间。',
    '红炮若横走吃卒，就会使将帅照面。沿中路进退仍能挡住黑将。',
  ),
  rule(
    'pawn',
    '过河兵',
    '4k4/9/9/9/3Pp4/9/6Pp1/9/9/3K5 w',
    [[39, 40]],
    '过河的兵可以左右平移。用红兵吃掉旁边的黑卒。',
    '兵过河前只能向前，过河后还能向左右走一步，始终不能后退。',
  ),
  rule(
    'rook',
    '车行直线',
    '4k4/9/9/9/2p6/9/9/2RN2p2/9/3K5 w',
    [[65, 38]],
    '车沿直线走，不能越过棋子。用红车吃卒。',
    '横路有红马挡住，向前的直路畅通。',
  ),
  rule(
    'guard',
    '仕守九宫',
    '4k4/9/9/9/9/9/9/9/4p4/3A1K3 w',
    [[84, 76]],
    '仕在九宫内沿斜线走一格。用红仕吃掉入宫的黑卒。',
    '九宫中央的交叉点连接四个角，是仕防守的关键。',
  ),
  rule(
    'king',
    '帅的应将',
    '4k4/9/9/9/9/9/9/9/3r5/3K5 w',
    [[84, 75]],
    '黑车正在将军。帅只能在九宫内直走一格，试着吃掉黑车。',
    '吃掉将军的棋子是一种应将方法，落点也必须安全。',
  ),
]

// Opening exercises use standard names and our own teaching lines. Each
// question asks for a specific plan, not for the only good opening move.
function opening(
  id: string,
  title: string,
  setup: Pair[],
  answers: Pair[],
  prompt: string,
  explain: string,
): Lesson {
  const line = setup.map(step)
  return {
    id: 'open-' + id,
    kind: 'opening',
    title,
    topic: '开局猜着',
    board: line.reduce(play, initial),
    side: line.length % 2 ? -1 : 1,
    answers: answers.map(step),
    setup: line,
    prompt,
    explain,
  }
}
export const openings: Lesson[] = [
  opening(
    'center',
    '起手中炮',
    [],
    [
      [70, 67],
      [64, 67],
    ],
    '执红把一门炮调到中路，隔兵瞄准黑方中卒。',
    '中炮把压力集中到五路。接下来可跳马、出车，避免只靠一门炮进攻。',
  ),
  opening(
    'same',
    '顺手炮',
    [[70, 67]],
    [[25, 22]],
    '红方已架中炮。执黑从同一侧平炮到中路，形成顺手炮。',
    '双方从棋盘同一侧架起中炮。黑方以中路反击争夺先手。',
  ),
  opening(
    'opposite',
    '列手炮',
    [[70, 67]],
    [[19, 22]],
    '执黑从红中炮原来所在的另一侧架中炮。',
    '双方从相反方向平炮到中路，称为列手炮，也叫逆手炮。',
  ),
  opening(
    'screen',
    '屏风马',
    [
      [70, 67],
      [7, 24],
      [88, 69],
    ],
    [[1, 20]],
    '执黑再出一匹正马，让两马一同保护中卒。',
    '双马护住中卒，形成屏风马。先稳住中路，给两翼出车留出空间。',
  ),
  opening(
    'cart',
    '顺炮出直车',
    [
      [70, 67],
      [25, 22],
      [88, 69],
      [7, 24],
    ],
    [[89, 88]],
    '执红利用右马腾出的位置平车，准备沿二路进车。',
    '马出动后，车平到原来的马位。下一步可沿这条直路争取主动。',
  ),
]
export const lessons = [...rules, ...openings]
export function openingMoves(lesson: Lesson) {
  let board = initial
  return lesson.setup.map((m) => {
    const label = notation(board, m)
    board = play(board, m)
    return label
  })
}

// Final five plies from the numbered games in benchmarks/phase10-fairy.json.
// tests/training.test.ts replays each original to guard against transcription errors.
export type Finish = BaseTask & {
  kind: 'match'
  number: number
  root: Board
  line: Move[]
  notes: string[]
}
function match(number: number, title: string, fen: string, steps: Pair[], notes: string[]): Finish {
  const root = parseFen(fen).board
  const line = steps.map(step)
  return {
    id: 'fairy-' + number,
    kind: 'match',
    topic: '实战收官',
    title,
    number,
    root,
    line,
    notes,
    board: line.slice(0, -1).reduce(play, root),
    side: -1,
    prompt: '执黑找出一步取胜的走法，完成后可回看最后五手。',
  }
}
export const matches: Finish[] = [
  match(
    1,
    '中炮直车进三兵',
    '2C1kab2/9/9/p3N3p/2p3P2/8P/Pc3n1C1/r3c4/2R6/3AKA3 b',
    [
      [55, 61],
      [74, 78],
      [59, 78],
      [85, 76],
      [61, 79],
    ],
    [
      '黑炮横移六格，吃掉红炮，来到边线附近。',
      '红车平到三路，落入黑马攻击范围。',
      '黑马吃车将军，同时为八路黑炮搭好炮架。',
      '红帅上移，与黑马处在同一横线。',
      '八路炮借马将军，黑马封住帅的退路，黑车护住中炮。',
    ],
  ),
  match(
    12,
    '中炮横车对屏风马',
    'r3kab2/9/4b4/p7p/4P3P/2P6/P4C3/9/4Ap1rN/2BAK3c b',
    [
      [79, 88],
      [80, 87],
      [88, 87],
      [76, 86],
      [87, 86],
    ],
    [
      '黑车沉底，沿底线将军。',
      '红马回到三路，挡住车的攻击。',
      '黑车吃马，沿底线继续将军。',
      '红仕回防，挡在车与帅之间。',
      '车再吃仕，黑卒守住了车的落点，红帅无法吃车。',
    ],
  ),
  match(
    21,
    '飞相对左中炮',
    '2b1kab2/r3a4/4c4/p1p5p/6C2/3n2P2/8P/5AC2/r8/4KA2R b',
    [
      [22, 40],
      [89, 88],
      [48, 67],
      [86, 76],
      [72, 81],
    ],
    [
      '黑炮进到中路河口，瞄准九宫。',
      '红车平到二路，底线仍有空隙。',
      '黑马跳到中路，给同路的黑炮做炮架。',
      '红仕补到九宫中心，挡住炮的将军。',
      '前车沉底将军。红仕无法离开中路，否则中炮又会将军。',
    ],
  ),
]
