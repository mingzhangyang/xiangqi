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
- `analyze` 不用开局库和随机扰动。默认深度 4，可设 1 至 64。可选 `maxNodes` 严格限制访问节点数，`timeMs` 是软时限，临近截止时会增加检查频率。二者默认不限，高深度建议设置预算。每次独立搜索，`tableSize` 默认 32768 项，传 0 可关闭置换表。
- `depth` 和 `score` 取最后完成的一层，正分有利于行棋方。无历史惩罚时杀棋分为 ±(100000 − 距终局半回合数)。中断时 `stopped` 为真。首层未完成时返回合法备选着、深度 0 和空分数。终局没有着法，得分 -100000。
- `nodes` 统计全部迭代中的递归访问，含未完成层和静态搜索，不计根。另报静态搜索节点 `qNodes`、深度足够的置换表命中 `ttHits`、走子后发生的 β 截断 `cutoffs`、耗时 `elapsedMs` 和每秒节点 `nps`。
- `search(board, side, level, previous, budget)` 保留应用棋力档位与毫秒预算，0 和 1 档含随机扰动，2 档用于实战测试，3 档用于提示。`previous` 为当前局面之前的棋盘 `join()` 字符串数组，除根局面已由残局库完整求解的情况外，根节点对重复局面扣 85 分。网页传最近十个。正式判和由棋局层处理。

## 第五阶段搜索

### 增量哈希与置换表

搜索局面用 32 位 Zobrist 哈希选桶。走子和撤销时只更新起止格涉及的子，行棋方单独进入索引，空步无需改棋盘。命中时逐格比对 90 个有符号棋子编码和行棋方。即使两个不同局面的哈希完全相同，也不会采用对方的分数或着法。

每桶最多四项，末桶按 `tableSize` 余量分配。棋盘快照每 256 项分配一页。桶满后新条目只有在深度足够时才替换较浅条目，同深度优先淘汰上下界。静态搜索和额外的防守延伸不读写常规置换表。`ttEntries` 是已占用槽数，`ttReplacements` 统计换入其他局面的次数。

### 短杀复查

`analyze` 与网页高级、提示档默认开启 `mateGuard`。在第 2、3 层完成前，检查首选着走出后对手能否在两步内强制将死或困毙。考虑非将军的准备着，以及所有合法应手。若能证明有杀，按真实终局距离给该着计分，重搜本层以找回可能被原分数截断的其他选择。同一次搜索中重复出现的首选着只验一次。仅剩一种走法或已得出杀棋分时跳过。

`guardNodes` 统计复查所访问的节点，已计入 `nodes`，同样受节点和时间限制。`guardRefutations` 统计被证实会遭短杀的候选着。设置 `mateGuard: false` 可单独关闭复查。预算不足时可能在复查完成前退出，只返回上一完整层或合法备选着。复查的结论只覆盖当前两步杀，未纳入棋局历史的判和规则。

### 静态搜索与时间管理

静态搜索在未被将军时，若已有合法吃子就能排除困毙，省去额外的走法检查。若直接采用静态分或没有合法吃子，仍检查是否有其他走法。常规搜索和静态搜索都对同分着法保持原生成顺序。

默认 `timeManagement: true`。平时每 128 节点检查时间，剩余不到 3 毫秒时每 16 节点检查，不到 0.5 毫秒时逐节点检查。从第 3 层起，若首选着与上一层相同且剩余时间不足刚完成一层耗时的一半，则提前结束。传 `timeManagement: false` 恢复固定 128 节点轮询，并关闭提前结束。垃圾回收和系统调度仍可能导致超时。

`completedNodes` 是完成最后一层时的累计节点数，与 `nodes` 之差是未完成层消耗的节点数。`stopReason` 为 `nodes`、`time`、`forecast` 或 `null`，分别表示节点预算耗尽、到达时限、预计不足以完成下一层、正常结束。见[第五阶段实测](../benchmarks/phase5.md)。

## 第四阶段换子与残局

`analyze`、网页高级档和提示默认启用 `see` 和 `endgame`。传入 `{ see: false, endgame: false, mateGuard: false }` 可对照第三阶段的功能设置。置换表策略已改变，严格跨版本比较使用对应提交的引擎。

### 静态交换评估

`staticExchange(board, move)` 接受合法吃子着法，返回先吃一方的子力净收益，非法或非吃子着法会抛出 `RangeError`。计算限于同一落点上的连续回吃，双方均可停止。每次吃子后重新检查炮架、马腿、象眼、将帅照面和其他自陷被将的情况。按基础子力分比较所有合法回吃，不计位置分、其他落点的将军和后续攻势。

例如，在 `4k4/4r4/9/9/R3p4/9/9/9/9/3K5 w` 中，红车走 `a5e5` 吃卒后会被黑车回吃，交换分为 70 − 645 = −575。

搜索只需判断是否亏子。优先保留上轮首着或置换表推荐着。对其他以大换小的候选吃子，若交换分为负，将它排到安静着法后面。保留弃子攻杀的搜索机会，吃子本身不因该分数被剪掉或降深。仅生成吃子的静态搜索节点沿用原排序。`seeProbes` 统计判定次数，`seeDemotions` 统计后移次数，`nodes` 不包含内部回吃枚举。

### 三子残局库

`probeEndgame(board, side)` 支持双方各有将帅，另有一方仅多一车、马、炮或兵卒，也支持双方只剩将帅。按行棋方视角返回 `outcome`（`win`、`draw`、`loss`）和 `plies`（最优应对下到将死或困毙的半回合数，和棋为 `null`）。超出范围返回 `undefined`。命令行命中时显示 `endgame`。

```sh
node engine/cli.ts 1 '4k4/9/9/9/9/9/P8/9/9/3K5 w'
```

这个单兵例子红方可在 19 个半回合内取胜，分数 99981。根局面已入库时，搜索完成一层即可选出最快取胜、守和或最久抵抗的着法。其他局面在搜索中进入库内也会直接取值。`endgameHits` 统计搜索节点命中次数，命中前照常检查节点与时间预算。

表由本项目规则逆向推导，无法强制取胜的循环按和棋处理。表中不含重复历史、无吃子计数或赛事长将长捉责任，实际判和仍由棋局层处理。见[第四阶段测试与生成方法](../benchmarks/phase4.md)。

## 第三阶段局面评估

`explainEvaluation(board, side)` 返回当前棋盘的静态分解。命令行的 `staticEvaluation` 也显示这些字段。正数有利于指定一方。作为分值参考，兵的基础子力分为 70。搜索后选出的首着及其分数分别见 `bestmove` 和 `score`。

| 字段 | 计分依据 |
| --- | --- |
| `base` | 子力、位置表、蹩马腿、过河连兵和随剩余子数变化的马炮价值 |
| `safety` | 将帅离开底线和中路的风险，中路士象掩护，深入敌宫附近的马兵，以及车炮照将、牵制和空头炮 |
| `coordination` | 车、炮沿有效线路保护己方车、马、炮 |
| `threats` | 车、炮对敌方其他棋子的直接攻击，按目标子力区分 |
| `mobility` | 车沿横线和纵线直达的空格数，每格 2 分 |
| `total` | 以上五项之和，与 `evaluate(board, side)` 一致 |

静态攻防按线路和炮架计算。受牵制的子有时无法实际回吃，是否能兑现威胁由搜索判断。用 `evaluate(board, side, false)` 仅计算基础项。在 `analyze` 中使用 `{ strategy: false, mateGuard: false, defenseMode: 'classic', see: false, endgame: false }` 可对照 `739e932`。

搜索时缓存全盘 10 条横线和 9 条纵线的分数，每步重新计算起止格涉及的 3 或 4 条线，并更新受影响的子力、马腿、连兵和九宫相关分值。撤销走子时从栈中恢复。对外的静态分解独立从每个车、炮沿四个方向扫描，可用于核对增量计算。

## 搜索与防守延伸

`analyze`、网页高级档和提示默认启用下列三项。初级和中级保留带随机扰动的原有搜索方式。可向 `analyze` 传入 `{ depth: 5, pvs: false, nullMove: false, lmr: false }` 关闭三项，保留增量评估和防守延伸，作为同版本对照。

| 选项 | 工作方式 | 统计字段 |
| --- | --- | --- |
| `pvs` | 主要变例搜索。首着按当前窗口搜索，后续着法先用零窗口试探，可能改变最佳着法时再用完整窗口确认 | `pvsProbes`、`pvsResearches` |
| `nullMove` | 空步剪枝。仅在己方有车、盘上至少 16 子、仍有合法走法且静态分达到 β 加 70 分时试探，禁止连续空步 | `nullProbes`、`nullCutoffs` |
| `lmr` | 后期着法降深。仅从排序第 5 着起考虑，走后静态分需低于 α 超过 105 分。吃子、将军、杀手着法、置换表推荐着法保留原深度。降一层试探后超过 α 则恢复深度重搜 | `reductions`、`reductionResearches` |

空步和降深仅在剩余至少 3 层的零窗口节点使用。被将军或窗口处于杀棋分区间时均跳过。两者有可能遗漏战术，复盘可同时关闭 `nullMove` 和 `lmr` 做对照。

空步剪枝和后期着法降深的余量分别为 `nullMargin` 和 `lmrMargin`，均接受非负整数。复现第二阶段提交 `4198c43` 的设置可传 `{ see: false, endgame: false, strategy: false, mateGuard: false, nullMargin: 0, lmrMargin: 70, defenseExtension: false }`。

常规搜索最后一层会检查是否需要多看对方一手。用 `defenseMode` 选择触发条件。

| 模式 | 延伸条件 |
| --- | --- |
| `classic` | 只剩一种合法走法，或将帅无法走动且满足「全局合法走法不超过 12 种」和「将帅已离开己方底线」中的至少一项 |
| `checks` | 保留上述条件，另在被将军且恰有两种合法应将时延伸 |
| `palace`（默认） | 保留上述条件，另在将帅离开己方底线且全局合法走法不超过 12 种时延伸，即使将帅能动也适用 |

每条变化最多延伸一次，额外节点不读写常规置换表，仍受时间和节点预算限制。`defenseExtensions` 统计触发次数。`defenseExtension: false` 关闭全部防守延伸，初、中级档默认关闭。详见[第三阶段实测与漏防实例](../benchmarks/phase3.md)。

## 模块边界

| 模块 | 职责 |
| --- | --- |
| rules.ts | 预计算射线、马腿、象眼和九宫走法，生成合法着法、检查将军和困毙、中文记谱 |
| search.ts | 迭代加深、Negamax 与 Alpha-Beta、最多 4 层静态延伸、原地走子与撤销、置换表、杀手着法和历史排序 |
| evaluation.ts | 位置分表、蹩马腿、过河连兵和随剩余子数变化的马炮价值 |
| strategy.ts | 九宫安全、车炮攻防线路、子力协同与车的活动范围 |
| table.ts | 增量哈希、完整局面比对和置换表替换 |
| guard.ts | 浅层首选着的两步杀复查 |
| exchange.ts | 同一落点的合法回吃和子力交换分 |
| endgame.ts、endgame-data.ts | 将帅与单一进攻子的残局查询和预生成表 |
| opening.ts | 网页的首回合候选着法 |
| solver.ts | 限步强制取胜与防守反驳，供残局和战术验算使用 |
| fen.ts | 解析和输出 FEN，输出 ICCS 坐标 |
| weights.ts | 第五阶段默认权重和第六阶段候选权重 |
| nnue.ts、phase8.json | 可选的增量神经网络推理和自博弈训练模型 |

置换表存储深度、上下界或精确分、最佳着法。杀棋距离相对当前节点保存。搜索在私有棋盘上运行，超时退出不会改变调用者局面。

[测试方法和原始记录](../benchmarks/README.md)

## 自定义评估权重

默认仍使用 `phase5Weights`。第六阶段提供 20 项整数权重，包括兵种价值、位置、马腿、联兵、车炮活动范围和攻防关系。仅评估分随配置变化，静态交换和剪枝阈值仍按原有子价计算。通过 `compileEvaluation` 一次性生成位置表和车炮线路表，随后可供多个搜索复用。请勿修改已编译的数组。

```ts
import { initial, analyze, explainEvaluation, compileEvaluation, phase6Weights } from './engine/index.ts'

const evaluator = compileEvaluation(phase6Weights)
const terms = explainEvaluation(initial, 1, evaluator)
const result = analyze(initial, 1, { depth: 4, evaluator })
```

`evaluate(board, side, strategy, evaluator)` 和 `search(board, side, level, previous, budget, evaluator)` 的最后一个参数也可选。读取本地训练报告时传入 `compileEvaluation(report.weights)`。只有离线采集外部标签需要 UCI 程序。训练、搜索、前端和自博弈均可脱离该程序运行。

`formatFen(board, side)` 生成含布局和行棋方的两字段 FEN，用 N 和 B 表示马、象。它不保存时钟及重复局面历史。完整的训练棋谱和重放过程见[自博弈数据说明](../benchmarks/phase7.md)。


## 第八阶段 · 试用增量神经网络

单独复制整个 `engine/` 即可使用，模型文件随目录一起复制。需要 Node.js 24，推理无外部依赖。命令行不带开关时保持原有评分。下列命令分别载入随附模型和指定文件，输出中 `nnue` 表示是否启用，`staticEvaluation.neural` 是当前局面按行棋方视角得到的修正分。

```sh
node engine/cli.ts 4 --nnue
node engine/cli.ts 4 --network engine/phase8.json
```

在程序中把模型 JSON 解析成对象，只需在加载时编译一次。下例使用 Node.js，浏览器端也可以直接把解析后的对象交给 `compileNetwork`。模型不经过网络下载。

```ts
import { readFileSync } from 'node:fs'
import {
  analyze, compileEvaluation, compileNetwork, explainEvaluation, initial, phase5Weights,
} from './engine/index.ts'

const spec = JSON.parse(readFileSync('engine/phase8.json', 'utf8'))
const network = compileNetwork(spec)
const evaluator = compileEvaluation(phase5Weights, network)
const terms = explainEvaluation(initial, 1, evaluator)
const analysis = analyze(initial, 1, { depth: 4, evaluator })
```

- `compileNetwork` 校验文件版本、张量长度、整数范围并复制权重。损坏的文件会抛出异常。多个搜索可复用同一网络，各自维护独立的累加器和撤销栈。
- `neuralScore(board, side, network)` 全盘计算神经修正分，限幅 ±96。搜索在原评估上加这个分数。初始局面对称，修正分为 0。关掉 `strategy` 会同时停用线路评价和神经网络。对局历史惩罚、短杀复查与残局表保持原有规则。
- `yijing-nnue-v1` 是弈境自己的 JSON 格式。模型包含 `hidden`、按特征行存储的 `input`、`bias` 和 `output`。隐藏宽度为 1 至 64，输入权重和偏置为 ±4096 以内的整数，输出权重为 ±8192 以内的整数。训练脚本、特征编号及数值尺度见[第八阶段报告](../benchmarks/phase8.md)。

## 第十阶段 · 双隐藏层 NNUE

`node engine/cli.ts 4 --network engine/phase10.json` 使用 TypeScript 搜索和新网络。`--nnue` 仍选择第八阶段。要使用 1.0 的新搜索和经典评估，参见 [Rust 接口](../rust/README.md)。两个实现都把神经修正加到训练时所用的 0.9 经典评分上。

`compileNetwork` 也接受 `DeepNetworkSpec`。其 `schema` 为 `yijing-nnue-v2`，`hidden` 为 16，`dense` 为 8。两视角共用 700×16 输入权重、16 个偏置、按输出行排列的 8×16 个 `weights`、8 个 `bias2` 和 8 个 `output`。第二层的权重上限为 ±4096，偏置上限为 ±1048576，其余范围同 v1。

第一层在走子和吃子时增量更新，整数累加器保持原值。推理先将每个视角的 16 个激活截断到 [0,256]。第二层对每个输出做点积并加偏置，截断到 [0,65536] 后加 128 再右移 8 位。两个视角的差乘输出权重求和，除以 4096，半整数向远离零方向舍入，限幅 ±96。最终按行棋方调整符号。参见[训练与验证](../benchmarks/phase10.md)。
