# Yijing Engine 棋力测试

测试分成三部分。先确认规则与战术正确，再比较固定深度的搜索成本，最后用相同预算换色对局。所有命令从仓库根目录运行，使用 Node.js 24，无需安装前端依赖。

## 规则与战术

```sh
npm test
node tools/bench.ts 4 3 > /tmp/yijing-bench.json
```

- 初始局面 perft 前四层应为 44、1920、79666、3290240。还要验证困毙、应将、置换表开关、预算中断、棋盘还原与红黑对称性。
- [战术集](../tools/tactics.ts)使用 6 道内置残局、1 道困毙和 2 道顺炮实战残局，旋转换色后共 18 例。先由普通搜索在最多 2N−1 层找出首着，再由独立的限步求解算法检查所有合法防守，接受同样能赢的不同首着。两个算法共用规则层。
- 对 PR 和主分支提交，[工作流](../.github/workflows/engine.yml)运行测试并保存基准 JSON，战术漏解会失败。云端耗时受机器和负载影响，不设跨机器毫秒阈值。

## 固定深度搜索

`node tools/bench.ts [深度] [奇数次测量]` 预热一次，再按[固定顺序](../tools/positions.ts)逐局清空置换表。结果取整套耗时的中位数那一轮。无时限、随机扰动、开局库和历史记录。战术验算耗时另计。

首轮使用 Node.js v24.22.3，同一云端环境，深度 4，预热后测量 3 次。[新版原始数据](depth4.json)如下表所示。

| 局面 | d9172c5 节点 | 新版节点 | 两版首着 |
| --- | ---: | ---: | --- |
| 初始局面 | 47544 | 19861 | b2c2 |
| 中炮对屏风马 | 55864 | 37007 | b0c2 |
| 仙人指路 | 63398 | 12278 | h7h3 |
| 飞相局 | 4571 | 4149 | b2b9 |
| 顺炮 | 174974 | 48087 | d8d4 |
| 合计 | 346351 | 121382 | 5 个一致 |

新版少访问 65.0% 的节点。原版三次合计耗时分别为 1459.4、1466.2、1513.4 毫秒，新版为 365.4、327.6、279.6 毫秒。中位数从 1466.2 毫秒降至 327.6 毫秒。评估函数和搜索都发生了变化，不能把总差异归于某一项优化。单独关闭新版置换表，初始局面 4 层节点数从 19861 增至 31900，分数与首着一致。

原版没有固定深度接口。下面的命令在临时副本中只改深度上限和计数输出，保留原版搜索逻辑。复测时以节点数为主，用时会变化。

```sh
base=$(mktemp -d)
git archive d9172c5 src package.json | tar -x -C "$base"
sed -e 's/\[2, 4, 7, 6\]\[level\]/4/' \
    -e 's/^  return best$/  return {move: best, nodes: count}/' \
    "$base/src/search.ts" > "$base/src/measured.ts"
node --input-type=module - "$base" <<'JS'
import { positions } from './tools/positions.ts'
import { iccs } from './engine/index.ts'
const { search } = await import(process.argv[2] + '/src/measured.ts')
for (let i = 0; i < 4; i++) {
  let total = 0, ms = 0
  for (const {name, board, side} of positions) {
    const start = performance.now()
    const {move, nodes} = search(board, side, 2, [], Infinity)
    ms += performance.now() - start
    total += nodes
    console.log(name, iccs(move), nodes)
  }
  console.log(total, ms)
}
JS
```

## 换色实战

```sh
ref=$(mktemp -d)
git archive d9172c5 src package.json | tar -x -C "$ref"
node tools/arena.ts "$ref/src/search.ts" 60 240 > /tmp/yijing-arena.json
```

参数依次为可信对照版本的模块路径、每手毫秒预算、开局后半回合上限。后续可直接传另一个工作树的 `engine/index.ts`。双方使用高级档，分别预热，每个开局各执红黑一次。程序按应用规则检查每一步。三次重复或 60 回合未吃子判和，尚未实现赛事长将、长捉责任判定。达到步数上限单列未完局，不计入得分率。耗时为软限制，JSON 保留双方实耗、完整 ICCS 棋谱和终局原因。

[首轮 8 盘记录](arena-d9172c5.json)中，`color` 是新版执色，1 为红，-1 为黑。

| 开局 | 新版执红 | 新版执黑 |
| --- | --- | --- |
| 中炮对屏风马 | 和 | 和 |
| 仙人指路 | 和 | 胜 |
| 飞相局 | 胜 | 胜 |
| 顺炮 | 负 | 负 |

共 3 胜 3 和 2 负，得分率为 (3 + 3 × 0.5) / 8 = 56.25%。仅四对开局，时限很短，无法证明棋力提升或推算可靠 Elo。两盘失利在距终局 5 个半回合时已有强制杀法，已从进攻方视角加入回归集。这能验证引擎能否把握杀机，仍需在更早的局面定位防守失误。

后续实验应固定版本、运行环境和用时，每次单独更改一个搜索策略或评估项。扩大独立开局集并留出未参与调参的局面，按开局配对统计得分和置信区间。正式比较还需加入外部对手、较长时限和赛事裁决规则。
