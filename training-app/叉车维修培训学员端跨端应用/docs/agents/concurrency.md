# 并发会话纪律（多会话并行时必读，2026-09-14）

> 本文件是移动端 `AGENTS.md`「并发会话纪律（多会话并行时必读）」的按需层全文。ADR-0087 起「并发六条」只在本文维护；**引用本文件时引小节名，不引行号。**

## 并发六条（多会话并行时逐条照做）

1. **一票一分支**：默认主树切分支、不建树；确需建树（并发隔离）只走 `scripts/new-worktree.ps1 -Task <票号>`（移动端工程根），别裸用 `git worktree add`。
2. **提交前验归属**：`git branch --show-current` + `git log --oneline origin/master..HEAD`；只 `git add <本次文件>`，绝不 `git add -A`。
3. **私有配置不入库**：`pages.json` / `manifest.json` / `platformConfig.json` 只改工作区，不 add、不 commit（「别人持有」要两条判据同时成立）。
4. **锁与排队**：HBuilderX 的 CLI 步骤由仓内互斥锁串行化。撞锁就等 120 s，超时 exit 2；换活只换不吃 HBuilderX 的。并发上限 2。**先查现场再排队**：`npm run hx:run -- -Status`（零副作用，`HX_STATUS` 一行说明谁占着、多久、是否陈旧）；要等更久给 `-WaitSeconds <秒>`，立刻退给 `-NoWait`（见下「快查占用」）。
5. **收尾按开发位置走**：有独立 worktree 才跑 `pwsh scripts/dev-close.ps1 -Task <票号>`（仓库根；默认只预览，`-Yes` 才执行）；认树看目录 `wt-<票号>`、身份看登记分支（裁定见根 `docs/adr/ADR-0092-树身份-目录为入口与登记分支为身份.md`）。`verdict=ok` 才算清理完；`planned` 只是预览、`noop` 只说明没树可清；`ok` 只代表工程收尾、非验收通过。**主树开发（默认）无树可清**：记「不适用」，确认 PR 已合并、`git status` 干净即可。
6. **删树前留产物**：把 `.ci-verify/` `.scratch/` 里会被引用的产物拷出或入仓——被 gitignore 的文件会跟着树一起消失。

**HBuilderX 的 CLI 步骤由仓内互斥锁串行化**：`scripts/lib/hx-busy.ps1` 用跨进程锁（`$env:TEMP\hx-agent.lock`）保证同一时刻只有一个 CLI 步骤驱动主程序。**这是本仓的编排选择，不是平台上限**：官方只记载同一主程序内的多窗体 / 多项目，CLI 侧的实例数量与并发行为未记载（见本文末「HBuilderX 并发待实测」）。锁行为与三个等待上限不变。

## 快查占用：`-Status` 与 `HX_STATUS`（2026-11-26 加，不取锁）

上机前先看现场，不要先排队再发现锁陈旧：

```pwsh
npm run hx:run -- -Status
```

零副作用，不启动 HBuilderX、不占端口，只读锁文件与进程表，输出一行 `HX_STATUS`：`lock=held|free`、`holder=<pid|none>`、`age=<秒>s|none`、`alive=<true|false|unknown|none>`、`stale=<true|false|unknown|none>`、`cli=<路径|none>`、`hx=<running|absent>`。`lock=free`（无锁）时 `alive` 与 `stale` 都是 `none`，不是 `false`。退出码：`0` 可上机 / `2` 锁被占 / `3` 找不到 cli 且主程序没在跑。

要等更久给 `-WaitSeconds <秒>`；确认不需要等就 `-NoWait` 立刻退出（exit 2）。`HX_BUSY wait=` 行会给出当前等待秒数与结果（`free` / `timeout` / `inherited`）；`HX_STATUS` 是现场快照，两者都不参与任何门判据。

**`-Status` 是设备判定前唯一的零副作用入口**：非 `-CompileOnly` 的 `hx:run` 会**先**查在线安卓设备，无设备就直接报错 `exit 2`，走不到锁。所以「现在能不能上机」先看 `-Status`（锁）再看设备，别用跑一次 `hx:run` 来试探。

**锁交接**：锁按 PID 判定且不可重入，父进程持锁后直接调子脚本会自死锁。`dev:finish` 用 `$env:HX_LOCK_OWNER` + PID 比对把锁**交接**给子脚本：认到同一持有者就复用、不再加锁；PID 对不上则照常加锁，绝不放开互斥。判决与理由见 [`docs/adr/0011-一键完成的并发与失败语义.md`](../adr/0011-一键完成的并发与失败语义.md)，守护见 `utils/hxBusyGateContract.test.js` H10/H11、`utils/devFinishContract.test.js` F6–F10。

## 会话时间预算与「先写代码、后集中上机」（2026-09-15 加）

| 路径 | 单次等待上限 |
| --- | --- |
| `hx-run` | 120 秒 |
| `dev:finish` | 1800 秒 |
| `build:*` | 600 秒 |

- **先写代码、后集中上机**：没写完别进真机阶段；先把改动和 `npm run test:unit:changed` 做完，再进 `dev:finish` 的步骤 4–6。中途反复进出会让每次进出都在锁上重新排队。
- **按阶段攒齐再上机**（中循环：一个完整主题做完时一次，见 [`dev-loop.md`](dev-loop.md)「三层节奏与两个入口」）。**验证可以合批，提交仍按主题拆**：合批降低机器等待，拆提交保住回滚粒度，别用其中一个否定另一个。
- 等待上限分步且相差很大，改之前先看清调的是哪条路径；别拿 `build:*` 的 600 秒套 `dev:finish` 的 1800 秒。
- 并发上限按 2 个会话预留；超过就排队，不要靠多开 HBuilderX 绕锁。

## 微信开发者工具自动化面：mp-observe 互斥与端口归属（2026-12-02 加）

`scripts/mp-observe.ps1` 用命名互斥量 `Local\fl-mp-observe-automation` 串行化**整段** `auto → wait-port → wait-ready → connect+probe → screenshot → close`，与 HBuilderX 的 `hx-busy` 是**两把锁、不要混用**。抢不到时立刻打 `MP_OBSERVE_RESULT … errors=env-blocked reason=automation-busy` + exit 2（实测约 2 s）——看见就等，不要 kill 别人的会话。② 微信门已退役（#2320），这只服务人工诊断与页面观测，不构成日常门。

**端口归属**：`--auto-port` 未必生效，优先取本次 `cli auto` 之后新出现的开发者工具监听端口；**上一次会话没 `-Close` 留下的端口可按顺序复用**（并发已由互斥量排除），但复用后必须用 runner 报的页面路径比对产物 `app.json` 的页面清单（含分包），不在清单里即 `automation-wrong-project` 失败，把「连到别的项目」从静默错误变成显式红。改这段前先读脚本 `Resolve-AutomationPort` / `Assert-PageBelongsToProject` 的注释：复用是刻意保留的顺序行为，不是漏判。

## ③ 行为腿与手动 ②/④ 串行（2026-10-20 补；② 门已于 #2320 退役）

**手动跑 ④ 编译门或 ② 诊断时，不要同时跑 ③ 行为腿。** 2026-10-20 实测：② 门 + HBuilderX + 微信开发者工具同机运行时，`npm run test:behavior` 69/70，唯一红是 `utils/styleLoopBehavior.test.js` 的 `request:fail timeout`（202.9 秒）；同套件隔离重跑 33/33 全绿。行为腿有套件会起本地服务或子进程，与 IDE 会话争 CPU、端口，红得没有信息量。

顺序：先跑门（或先跑行为腿），一条跑完再起另一条。②/④ 之间已由 `hx-busy` 串行；这条补的是**行为腿不取那把锁**的空档，② 已退役，④ 仍适用。

## HBuilderX 并发待实测（2026-11-25 立，未验证）

两条判据决定「改名」与「并行」还能收多少。**测前一律按现有串行纪律办**，测后按「日期 + 读数 + 结论」写回本节与根 `docs/agents/multi-agent-git.md` 的「HBuilderX 与唯一项目名」条：

- **Q-A 同名项目能否共存**：两棵树的移动端项目目录 basename 相同，各跑 `cli project open --path <项目>`，再 `cli project list`。两项都在 ⇒ CLI 按路径寻址、同名不冲突（`multi-agent-git.md` 的「跑前必须改名」只对 GUI 成立）；只剩一项 ⇒ 该条对 CLI 也成立。
- **Q-B 两树能否真并行**：两棵树同时跑 `hx:compile-only`。第二个在 `HX_BUSY wait=` 排队到 `exit 2` ⇒ 并行只到「排队」为止；两者都拿到结果 ⇒ 锁粒度可再议，仍需确认假失败面。

未测完之前，本节与 `multi-agent-git.md` 的「HBuilderX 与唯一项目名」条互相引用，别单方面把猜测写成结论。
