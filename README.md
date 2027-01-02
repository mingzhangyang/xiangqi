# 弈境 · 中国象棋

一款面向桌面和触屏浏览器的中文象棋应用。产品体验参考了 [Cloud Chess Room](https://github.com/mingzhangyang/chess) 的房间邀请、人机和复盘流程。界面、象棋规则、搜索和棋室服务均为本项目实现。

## 应用体验

[弈境 2030 · 设计与验证](docs/product.md)记录产品架构、阶段目标和浏览器回归方式。

- 默认使用「松风」日景，在设置中切换「月夜山居」。顶部专注按钮可收起对局以外的内容。键盘焦点在棋盘内时，方向键移动焦点，空格或回车选子、落子。按 Esc 取消选择或退出专注。
- 「试走」允许从实战、回看或 AI 预演中的当前局面探索多条变化。实战继续计时。选择「回起点」可以换招或续走之前的分支。可点「保存研究」单独收藏全部变化，退出时清空临时内容。点击静态分查看评估分解、复制 FEN 或从当前局面摆棋。
- 顶部「修习」可直接作答。优先练到期的实战题，点日期回到每日一题。「题库」提供一至三步取胜的 14 个局面，「学堂」包含 8 个规则练习、5 个开局猜着和 3 盘真实引擎对局的收官赏析。
- 人机与好友对局结束后，已完成双轮复算的己方关键手自动进入「实战再练」。同屏、导入或历史棋局可在复盘点「再练」手动收录。当天先熟悉，次日起统计独立答题。练习进度和成长记录只保存在本机。
- 「智能复盘」在终局后使用本机引擎。点击曲线定位棋步，比较实战和最多两条候选。点棋盘预演应手，也可从中进入试走。红方分为局势评估，不能换算成胜率。复盘支持暂停，刷新后需要重新计算。
- 试试[单车例局](examples/one-rook.json)。在「棋谱库」导入这份 JSON，点开后选择棋谱记录旁的曲线图标，就能比较两条不同的结局。
- 在「新对局」或「棋谱库」进入摆棋，选择行棋方后可同屏续弈或与电脑对弈。手机上点工具栏的 FEN 按钮即可载入局面。
- 同屏双方可以议和。好友房可发出、拒绝或撤回提议，结束后可以在同一链接换先重赛。每盘独立保存。新版前端和服务端请同时部署。

## 棋逢知己

- 在「棋馆」选双方时限与加秒规则，点「开始匹配」。两名在线棋手确认连接后随机分色。没有对手时可以一直等或取消。测试时用两个浏览器配置文件或普通窗口与隐私窗口，同一浏览器内的两个标签页属于同一位棋手。
- 「棋馆 → 邀请好友」可以选红、黑、随机，按需开放凭链接或公开观战。分享邀请链接、二维码或 12 位房间号，好友直接入座。快捷入口「新对局 → 好友对弈」默认不开放观战。房主需要在线。创建新邀请会替换此前的空桌。
- 坐定起钟，断线后棋钟照走。先超时的一方判负。断线满 90 秒未回来也判负，若此时双方都离线则判和。原浏览器重新打开应用可回座。同席仅最新页面可操作。
- 开放观战后，坐定再点「分享」获取本盘独立的只读链接。公开棋桌可从棋馆进入。观众所见棋步、时钟和终局延迟 15 秒，可回看或返回直播。重赛会生成新的观战链接。
- 「致意」可以问候、赞好棋或静音。对手赞过的那手棋在棋谱中有一枚「妙」字。终局点「共同复盘」，两人可以从该手之前摆出另一种走法，或切换实战起点。切换起点会清空当前变化，可先点书签保存。终局也可分享 JSON、智能复盘、换先重赛。
- 棋馆列出本浏览器近期的棋桌和对手，逐盘存档见「棋谱库」。详情见[棋室协议和边界](docs/product.md#第四阶段棋逢知己)。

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

打开 http://localhost:3000 。可用 `PORT` 指定端口。`npm run dev` 只启动前端，不展示棋馆。联机可选下方 Node 服务或 [Cloudflare Workers](#cloudflare-workers-部署)，前端和服务端一起更新。只上传 dist 无法联机。

### 部署与隐私

- 使用一个 Node 24 进程、同源 HTTPS、可持久化的本地磁盘。将 `/`、`/api/*`、`/live` 原样反代，保留 Host 和 Origin，转发 WebSocket Upgrade / Connection、正确设置 X-Forwarded-Proto。可设 `YIJING_ORIGIN=https://你的域名` 精确校验来源，不带末尾斜杠。反代读超时建议至少 60 秒，公网请加连接、建房和请求限流，避免记录邀请查询串或 Cookie。个人云预览可能仅限环境所有者，邀请外部好友需要双方都能访问的部署。
- 默认 `data/hall.sqlite`，可用 `YIJING_DB` 指定文件。需对数据库及同目录 WAL 文件有写权限。备份请使用 SQLite 在线备份或停服后复制完整数据目录。不要多进程共享实例。服务恢复后棋钟计入停机时间，队列、连接与未答复提议不恢复。最多同时保留 500 间棋室。空桌保留一小时，终局桌保留一天，过期自动清理。
- 本机保存个人设置、棋谱、训练记录和匿名 Cookie。Cookie 为 HttpOnly，有效期 30 天，清除后无法取回原席位。服务器保存身份摘要、房间设置、棋步与用时、结果、断线时间、获赞手数、共研变化以及已开放的延迟观战数据。匿名代号只用于辨认，可能重复。无账号、好友关系或跨设备同步。不要把邀请当成观战链接。
- 联机专项回归使用 Python Playwright。构建后运行 `CHROMIUM=/usr/bin/chromium python tests/online_browser.py`，脚本启动独立服务与临时数据库。可省去 CHROMIUM 使用 Playwright 安装的 Chromium。完整回归步骤见产品文档。

### Cloudflare Workers 部署

在 Node 服务和 Workers 部署中任选其一。Workers 由一个域名提供界面、API 和 WebSocket，使用两个 SQLite Durable Object 类，无需常驻 Node 进程、D1、KV 或独立数据库。Node 24 用于构建和运行 Wrangler。

```sh
npm ci
npm run cf:dry
npm run cf:dev
```

`cf:dry` 分别预打包 staging 与 production，不发布。开发服务默认在 http://127.0.0.1:8787 ，本地状态在 `.wrangler/state`。开发端口包含本地调试接口，请勿直接暴露到公网。测试请使用两个独立浏览器身份。

首次发布需有可用的 Cloudflare 账号、已设置的 workers.dev 子域和部署权限。核对 `wrangler.jsonc` 中的服务名，防止覆盖同名服务。先在自己的电脑运行以下命令，也可在受保护的部署环境提供 `CLOUDFLARE_ACCOUNT_ID` 和仅限该账号的 `CLOUDFLARE_API_TOKEN`，授权编辑 Workers 脚本及读取必要的账号与子域信息。不要将令牌放在前端、提交记录或聊天消息里。

```sh
npx wrangler login
npx wrangler whoami
npm run cf:staging
```

把命令输出的测试域名填入下方变量。验收命令使用 Python Playwright，桌面棋手邀请手机棋手，第三个浏览器凭链接观战。测试不会进入匹配队列。通过后再发布正式版。

```sh
python -m pip install playwright
python -m playwright install chromium
YIJING_STAGING_URL=https://yijing-staging.example.workers.dev npm run cf:smoke
npm run cf:deploy
```

- `yijing-staging` 和 `yijing` 分别拥有自己的棋馆、棋桌和域名。首次发布由 `v1` 迁移建立 Hall、ChessRoom 两类 SQLite Durable Objects。后续保留已发布的迁移标签，变更类名时追加迁移。原 Node 棋桌不会自动迁入。换域名也会改变 Cookie 和浏览器本地存储，建议待对局结束、导出棋谱后再切换。
- [GitHub Actions](.github/workflows/cloudflare.yml) 在 `app/yijing-2030` 推送时默认只验证。为 GitHub 的 staging、production 两个 Environment 分别设置以上同名 Secrets，建议给 production 添加审批和分支限制。仓库变量 `YIJING_AUTO_STAGING=true` 可开启验证通过后自动部署测试版。设置 `YIJING_STAGING_URL` 可在部署后运行私密棋室验收。正式版只允许手动选择 production。GitHub 网页手动运行要求工作流已经位于默认分支，未满足时从应用分支用本地命令发布即可。
- 邀请前请用未登录 Cloudflare 的独立浏览器确认 HTTPS 和 WSS 均可达。个人云预览有访问权限限制。面向公网时建议限制建房和连接频率，避免在代理与日志中保留 Cookie、房号或观战查询串。详见[数据流、额度与故障边界](docs/product.md#4e-云上棋馆)。

## 离线版

```sh
npm run offline
```

生成 `dist/Yijing.html`，包含界面、图片、字体和本地引擎。在允许本地 HTML 和 Web Worker 的现代浏览器中打开。离线版没有联网棋室。不同浏览器对本地文件的持久化支持有差异，重要棋谱请导出。

## 玩法

- 打开即执红对弈。点击棋子再点目标，或拖动落子。点击已选棋子取消。可在「设置」中调整音效、路数、落点和背景流萤。
- 点击「新对局」可选电脑棋力、先后手、同屏或好友棋室。本机首手后开始计时，联机坐定即计时。离开页面或回看棋谱时计时继续。
- 「提示」在本地计算最多三手。点建议、可能应招或后续，可临时查看未来局面。「返回原局面」不会提交着法。结果是有限深度的建议，三个级别未标定等级分。
- 「修习」中的「残局挑战」保留六道限步取胜题，按红方走子次数计。黑方会尝试反驳，接受不同的强制胜法。
- 「棋谱库」保留最近 25 份未收藏记录，收藏另存。可按名称、主线着法或胜负搜索。打开对局可逐手回放或导出文本，完整备份和导入使用弈境 JSON 格式。清除站点数据会丢失本地记录。
- 按休闲规则，将死、困毙或对方超时判胜。同一方行棋的同一局面三次出现，或连续 60 回合未吃子，判和。未实行赛事长将、长捉责任裁决。

## 实现和验证

- `engine/rules.ts` 实现合法走法、将军检测、记谱。开局前四层节点数为 44、1920、79666、3290240。
- `src/game.ts` 统一前后端棋局状态与时钟。好友房由服务端检查轮次、着法和结果。
- `src/worker.ts` 在浏览器后台调用 Rust WASM 或 `engine/index.ts`，并用原有规则核验 WASM 应手。`src/engine.ts` 和 `src/search.ts` 保留原有导入路径。
- `tests/` 覆盖走法、时钟、重复、困毙、电脑应手和残局最短步数。
- 美术为本项目生成的山水、棋手和孤舟插画，棋盘、棋子和标志由 SVG 与 CSS 绘制。题字使用 Ma Shan Zheng 的字体子集，许可见 `public/OFL.txt`。界面图标采用 Lucide。
