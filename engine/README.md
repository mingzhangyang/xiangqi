# Yijing Engine

自研中国象棋引擎。整个 `engine/` 目录可以单独复制。核心是纯 TypeScript，无第三方运行时依赖，不需要浏览器、React 或棋室服务。Node.js 24 可直接执行，网页通过 Web Worker 调用。

## 分析一局棋

在仓库根目录执行，参数是搜索深度和可选的象棋 FEN。默认从初始局面搜索 4 个半回合。

```sh
node engine/cli.ts 4
node engine/cli.ts 1 '4k4/8R/9/9/9/9/9/9/9/3K5 w'
```

第二条应返回 `i8f8`（车一平四），得分 99999。黑将没被将军，但没有合法着法，按困毙判负。

```ts
import { analyze, iccs, parseFen } from './engine/index.ts'

const { board, side } = parseFen('4k4/8R/9/9/9/9/9/9/9/3K5 w')
const result = analyze(board, side, { depth: 6, maxNodes: 50000 })
if (result.move) console.log(iccs(result.move), result.score, result.depth)
```

- 棋盘为 90 个整数，黑方底线在数组最前面。红方为正，黑方为负，空位为 0。将、士、象、马、车、炮、兵依次为 1 至 7。红走传 1，黑走传 -1。
- FEN 支持马 N/H、象 B/E，红走 w/r，黑走 b。只读前两个字段，校验行宽、棋子和双方将帅数量。调用者应提供合法局面。ICCS 从红方左下角 a0 起算。
- `analyze` 不用开局库和随机扰动。默认深度 4，可设 1 至 64。可选 `maxNodes` 严格限制访问节点数，`timeMs` 是每 128 个节点检查一次的软时限。二者默认不限，高深度建议设置预算。每次独立搜索，`tableSize` 默认 32768 项，传 0 可关闭置换表。
- `depth` 和 `score` 取最后完成的一层，正分有利于行棋方。无历史惩罚时杀棋分为 ±(100000 − 距终局半回合数)。中断时 `stopped` 为真。首层未完成时返回合法备选着、深度 0 和空分数。终局没有着法，得分 -100000。
- `nodes` 统计全部迭代中的递归访问，含未完成层和静态搜索，不计根。另报静态搜索节点 `qNodes`、深度足够的置换表命中 `ttHits`、走子后发生的 β 截断 `cutoffs`、耗时 `elapsedMs` 和每秒节点 `nps`。
- `search(board, side, level, previous, budget)` 保留应用棋力档位与毫秒预算，0 和 1 档含随机扰动，2 档用于实战测试，3 档用于提示。`previous` 为当前局面之前的棋盘 `join()` 字符串数组，根节点对重复局面扣 85 分。网页传最近十个。正式判和由棋局层处理。

## 第二阶段搜索

`analyze`、网页高级档和提示默认启用下列三项。初级和中级保留带随机扰动的原有搜索方式。可向 `analyze` 传入 `{ depth: 5, pvs: false, nullMove: false, lmr: false }` 关闭三项，保留增量评估和防守延伸，作为同版本对照。

| 选项 | 工作方式 | 统计字段 |
| --- | --- | --- |
| `pvs` | 主要变例搜索。首着按当前窗口搜索，后续着法先用零窗口试探，可能改变最佳着法时再用完整窗口确认 | `pvsProbes`、`pvsResearches` |
| `nullMove` | 空步剪枝。仅在己方有车、盘上至少 16 子、仍有合法走法且静态分达到 β 加 70 分时试探，禁止连续空步 | `nullProbes`、`nullCutoffs` |
| `lmr` | 后期着法降深。仅从排序第 5 着起考虑，走后静态分需低于 α 超过 105 分。吃子、将军、杀手着法、置换表推荐着法保留原深度。降一层试探后超过 α 则恢复深度重搜 | `reductions`、`reductionResearches` |

空步和降深仅在剩余至少 3 层的零窗口节点使用。被将军或窗口处于杀棋分区间时均跳过。两者有可能遗漏战术，复盘可同时关闭 `nullMove` 和 `lmr` 做对照。

本轮调参将 `nullMargin` 从 0 提至 70，`lmrMargin` 从 70 提至 105。两者接受非负整数。默认开启的 `defenseExtension` 在常规搜索最后一层检查防守。如果只剩一种走法，或将帅没有合法走法且满足下列任一条件，搜索多看对方一手。

- 全部合法走法不超过 12 种。
- 将帅已离开己方底线。

每条变化最多延伸一次，额外节点不读写常规置换表，仍受时间和节点预算限制。`defenseExtensions` 统计触发次数。初、中级档默认关闭。用 `{ nullMargin: 0, lmrMargin: 70, defenseExtension: false }` 可复现第二阶段的设置。

搜索时只更新起止格、受影响的马腿与连兵、子数和马炮数量差。撤销走子恢复原分。导出的 `evaluate` 保留完整棋盘计算，供外部调用和增量一致性测试。

## 模块边界

| 模块 | 职责 |
| --- | --- |
| rules.ts | 预计算射线、马腿、象眼和九宫走法，生成合法着法、检查将军和困毙、中文记谱 |
| search.ts | 迭代加深、Negamax 与 Alpha-Beta、最多 4 层静态延伸、原地走子与撤销、置换表、杀手着法和历史排序 |
| evaluation.ts | 位置分表、蹩马腿、过河连兵和随剩余子数变化的马炮价值 |
| opening.ts | 网页的首回合候选着法 |
| solver.ts | 限步强制取胜与防守反驳，供残局和战术验算使用 |
| fen.ts | 解析 FEN 和输出 ICCS 坐标 |

置换表按完整棋盘和行棋方索引，存储深度、上下界或精确分、最佳着法。杀棋距离相对当前节点保存。表满后只更新已有键。搜索在私有棋盘上运行，超时退出不会改变调用者局面。

[测试方法和原始记录](../benchmarks/README.md)
