# Yijing 1.0 · Rust 核心

`src/lib.rs` 是唯一的 Rust 引擎入口。Native 用标准输入输出收发命令，浏览器在独立 Worker 中同步调用相同的走法生成、评估、置换表和搜索。无 Cargo 第三方依赖。编译时需要仓库中的 `engine/endgame-data.ts`、`engine/phase8.json` 和 `engine/phase10.json`。生成的可执行文件和 WASM 均已内置这三份数据。Fairy-Stockfish 仅在独立比赛中作为外部进程运行。

## 构建

在仓库根目录使用 Rust 1.91.1、Node.js 24、Python 3。

```sh
rustup target add wasm32-unknown-unknown
cargo build --locked --release --manifest-path rust/Cargo.toml
printf 'uci\nisready\nposition startpos moves h2e2 h9g7\ngo depth 4\n' | rust/target/release/yijing
npm run wasm
npm ci
npm run offline
```

普通网页构建直接使用仓库中的 `src/yijing.wasm`。修改 Rust 源码后先执行 `npm run wasm`，再构建网页。部署网站使用 `dist/`，独立 HTML 为 `dist/Yijing.html`。本地验证和外部对测参见[阶段报告](../benchmarks/phase10.md)。

## 协议

支持 UCI 和 UCCI 的以下常用命令。均采用 ICCS（红方左下角 a0，黑方右下角 i9）。接入棋谱软件时选择中国象棋模式，勿使用国际象棋的 1–8 或多变体的 1–10 坐标。引擎收到 `go` 后异步计算。等待 `bestmove` 再发下一局面，`stop`、新局面、切换选项和 `quit` 会中断当前任务。

```text
uci
setoption name Threads value 2
setoption name Hash value 32
setoption name Eval value deep
ucinewgame
isready
position startpos moves b0c2 h9g7
go movetime 1000
```

```text
ucci
setoption usemillisec true
setoption hashsize 16
setoption threads 1
setoption eval classic
setoption newgame
isready
position fen 4k4/8R/9/9/9/9/9/9/9/3K5 w - - 0 1
go depth 3
```

- `Eval` 的四个选项均使用 1.0 搜索。`classic` 为新版经典评估，`legacy` 为 0.9 经典评估，`nnue` 和 `deep` 分别在 0.9 评估上叠加第八、十阶段的神经修正。仍接受旧命令 `setoption name NNUE value true` 和 `setoption nnue true`，关闭时恢复 `classic`。Rust 调用方将原 `Limits.nnue` 改为 `Limits.eval`，对应 `search::Eval` 枚举。
- 引擎默认 1 个线程，16 MiB 置换表，经典评估。线程数 1–32，表大小 1–512 MiB。UCI 可用 `setoption name Clear Hash`。同一局内复用表，切换模型时由不同键空间区分。
- `position startpos` 或 `position fen ...` 可跟 `moves`。FEN 接受 N/B 或 H/E，红方 w/r，黑方 b。检查盘面形状、棋子编码、将帅数量及所附着法。请传入合法局面，FEN 中的步数不用于恢复历史。非法走法会报告错误并保持上一次有效局面。
- 支持 `go depth N`（1–64 个半回合）、`go nodes N`、`go movetime N`（毫秒）、`go infinite`、`isready`、`stop`、`quit`。支持 UCI `searchmoves` 以及 UCCI `banmoves`（新局面清除）。无合法着时分别返回 `bestmove 0000` 或 `nobestmove`。不支持 ponder、MultiPV 或外部模型热加载。
- UCI 比赛时钟使用 `wtime btime winc binc movestogo`，红方对应白方，单位毫秒。UCCI 读 `time increment movestogo`，默认秒，开启 usemillisec 后为毫秒。按剩余时间除以剩余着数（缺省 30），加一半增量，预留最多 20 毫秒。时间是软上限，线程启动和协议 I/O 另计。
- 单次搜索结束时输出 info，含完成深度、分数、节点、耗时、NPS 和主变化。正分有利于行棋方，UCI 用 cp 或 mate，UCCI 用整数。置换表命中可能截短主变化。中断时只采用最近完整迭代，首层未完成时返回合法备选着、深度 0 和占位分 0。

## 实现边界

棋盘使用和 TypeScript 相同的 90 格有符号编码。调用 `Board::make` 前须先由 `generate` 验证，撤销要按栈顺序。64 位 Zobrist 键含行棋方，按目标格反查吃子来源。Rust 通过预计算子位与线段表单次扫描计算经典评估，NNUE 在走子前由父层派生两视角累加器。第八阶段模型在 x86-64 使用 SSE2 做截断、两视角相减和点积，`--features scalar` 用于消融，其他平台保留可移植实现。第十阶段的第二隐藏层采用可移植定点运算，两个视角共享参数，各自截断后再求差。

迭代加深配合 PVS、静态搜索、空着、LMR、防守延伸、短杀复查、SEE、杀手着和历史启发。置换表以 64 字节对齐，每桶四项，原子版本号与写入标志保护键值。按完整 64 位键查找，不逐格校验，存在小概率碰撞。搜索遇到第三次重复计和，不写入已受该和局影响的界值。历史并未完整编码进表键，跨历史复用仍有局限。Native 从最后一次吃子开始保留历史，网页沿用最近十个局面。六十回合未吃子等最终裁决由外部对局层处理。

Native 的 Lazy SMP 助手各自改变根着顺序、独立维护走子栈和历史，通过置换表共享结果。主线程完结时停止助手，汇总所有节点。每个任务使用新的停止标志。限制节点数时只开单线程保证总数。多线程节点可能重复，完成深度和首着可能因调度而变。

WASM 由 `env.clock` 导入单调毫秒时钟。每次通过 `input()` 返回的指针写入 90 个有符号字节和至多十个按时间排序的历史棋盘，然后调用 `analyze(side, count, depth, ms, mode)`。模式 0、1、2、3 分别对应 `classic`、`nnue`、`deep`、`legacy`。返回指针指向四个 i32，依次为着法（起点 × 90 + 终点，-1 表示没有着法）、分数、深度、节点数。无效输入返回空指针，下一次调用前复制输出。以 `src/wasm.ts` 为参考。WASM 使用 4 MiB 冷表、单线程、无共享内存要求。
