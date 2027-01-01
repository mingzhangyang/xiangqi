# 弈境 · 中国象棋

一款面向桌面和触屏浏览器的中文象棋应用。产品体验参考了 [Cloud Chess Room](https://github.com/mingzhangyang/chess) 的房间邀请、人机和复盘流程。界面、象棋规则、搜索和棋室服务均为本项目实现。

## 应用体验

[弈境 2030 · 设计与验证](docs/product.md)记录产品架构、阶段目标和浏览器回归方式。

- 默认使用「松风」日景，在设置中切换「月夜山居」。顶部专注按钮可收起对局以外的内容。键盘焦点在棋盘内时，方向键移动焦点，空格或回车选子、落子。按 Esc 取消选择或退出专注。
- 「试走」允许从实战、回看或 AI 预演中的当前局面探索多条变化。实战继续计时。选择「回起点」可以换招或续走之前的分支。退出后清空试走内容。点击静态分查看评估分解并复制 FEN。
- 同屏双方可以议和。好友房可发出、拒绝或撤回提议，结束后可以在同一链接换先重赛。每盘独立保存。新版前端和服务端请同时部署。

## Yijing Engine 1.0 · 自研象棋引擎

[第十阶段报告](benchmarks/phase10.md)记录搜索与经典评估升级、双隐藏层 NNUE 训练和换色赛。Native 与网页 WASM 在每手 60 毫秒的各 48 盘比赛中，对 0.9 均取得 70.83% 的得分率。外战仍有明显差距，未标定等级分。

高级对弈与提示默认使用 1.0 WASM 经典搜索。加 `?engine=deep` 可试用第十阶段模型，加 `?engine=nnue` 选择第八阶段模型，加 `?engine=ts` 切回 TypeScript。初中级和残局解题继续使用 TypeScript。

[引擎源码与接口](engine/README.md)可独立运行，使用 Node.js 24 即可分析棋局。[Rust 共享核心](rust/README.md)提供 Native 和 WASM 两个版本。

```sh
node engine/cli.ts 4
node engine/cli.ts 4 --network engine/phase10.json
node engine/cli.ts 1 '4k4/8R/9/9/9/9/9/9/9/3K5 w'
npm test
npm run bench
```

[棋力测试和首轮数据](benchmarks/README.md)包括固定深度搜索、双向战术题和跨版本换色对局。[第三阶段报告](benchmarks/phase3.md)记录将帅安全、子力协同与短杀防守的改动，附两轮共 96 盘棋谱和独立开局验证结果。

[第四阶段报告](benchmarks/phase4.md)记录静态交换评估、三子残局库和对 Fairy-Stockfish 的换色赛。运行 `node tools/endgame-bench.ts` 可核对 28,647 个有多个选择的残局。外部对手只用于测试，弈境本身仍可独立运行。

[第五阶段报告](benchmarks/phase5.md)记录增量哈希、置换表替换、两步杀复查与时间管理。可用 `node tools/compare.ts <对照版本的引擎入口文件>` 比较固定深度成本、限时搜索深度和历史漏防。

[第六阶段报告](benchmarks/phase6.md)记录逐手败局复盘、20 项评估权重的离线优化和候选方案对局结果。运行 `node tools/tune.ts` 可从归档标签重现训练。

[第七阶段报告](benchmarks/phase7.md)介绍自博弈生成、按开局分组、训练与复验。运行 `node tools/learn.ts benchmarks/phase7-games.json /tmp/yijing-data` 可生成三个 JSONL 数据集和权重报告。

[第八阶段报告](benchmarks/phase8.md)介绍自研 NNUE 的训练、量化、增量验算和换色对局。运行 `node engine/cli.ts 4 --nnue` 可试用模型。网页与普通命令行搜索沿用默认评估。

[第九阶段报告](benchmarks/phase9.md)记录 Rust 移植、同局面差分、速度、内存、战术和 240 盘换色赛。

## 运行完整版

使用 Node.js 24 和 npm。项目使用 Node 原生 TypeScript 支持，生产服务器不需要 Vite 进程。

```sh
npm ci
npm test
npm run build
npm start
```

打开 http://localhost:3000 。可通过环境变量 `PORT` 更换端口。正式服务同时提供前端、创建房间的 `POST /api/rooms` 和 WebSocket `/live`。开发时可用 `npm run dev` 只启动前端，此时不展示好友房。

两人联机需要访问同一服务器。部署时配置 HTTPS 和 WebSocket 转发，保留原始路径。当前为单实例、小范围体验版，房间由服务器内存维护，两席均离线一小时后清除，重启服务器会清空房间。邀请链接只发给对手。席位凭据仅保存在原标签页，刷新可重连。未接入账户、跨设备同步或公开匹配。

## 离线版

```sh
npm run offline
```

生成 `dist/Yijing.html`，包含界面、图片、字体和本地引擎。在允许本地 HTML 和 Web Worker 的现代浏览器中打开。离线版没有联网棋室。不同浏览器对本地文件的持久化支持有差异，重要棋谱请导出。

## 玩法

- 打开即执红对弈。点击棋子再点目标，或拖动落子。点击已选棋子取消。可在「设置」中调整音效、路数、落点和背景流萤。
- 点击「新对局」可选电脑棋力、先后手、同屏或好友棋室。首手后开始计时。离开页面或回看棋谱时计时继续。
- 「提示」在本地计算最多三手。点建议、可能应招或后续，可临时查看未来局面。「返回原局面」不会提交着法。结果是有限深度的建议，三个级别未标定等级分。
- 「残局挑战」有六道限步取胜题，按红方走子次数计。黑方会尝试反驳，接受不同的强制胜法。
- 「棋谱库」自动保存本机最近 25 局，可在棋盘外按左右方向键、点棋谱或自动播放，导出 UTF-8 文本。清除站点数据会丢失本地记录。
- 按休闲规则，将死、困毙或对方超时判胜。同一方行棋的同一局面三次出现，或连续 60 回合未吃子，判和。未实行赛事长将、长捉责任裁决。

## 实现和验证

- `engine/rules.ts` 实现合法走法、将军检测、记谱。开局前四层节点数为 44、1920、79666、3290240。
- `src/game.ts` 统一前后端棋局状态与时钟。好友房由服务端检查轮次、着法和结果。
- `src/worker.ts` 在浏览器后台调用 Rust WASM 或 `engine/index.ts`，并用原有规则核验 WASM 应手。`src/engine.ts` 和 `src/search.ts` 保留原有导入路径。
- `tests/` 覆盖走法、时钟、重复、困毙、电脑应手和残局最短步数。
- 美术为本项目生成的山水、棋手和孤舟插画，棋盘、棋子和标志由 SVG 与 CSS 绘制。题字使用 Ma Shan Zheng 的字体子集，许可见 `public/OFL.txt`。界面图标采用 Lucide。
