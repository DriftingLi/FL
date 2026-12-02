# 并发会话纪律（多会话并行时必读，2026-09-14）

> 本文件是移动端 `AGENTS.md` 该节的**按需层全文**（#1509 根线式分层）：常驻层只留判据摘要，
> 表格、手法与实测叙述在这里。**引用本文件时引小节名，不引行号。**

**HBuilderX 的 CLI 步骤被仓内互斥锁串行化** —— `scripts/lib/hx-busy.ps1` 用跨进程锁
（`$env:TEMP\hx-agent.lock`）保证同一时刻只有一个 CLI 步骤在驱动主程序：多个会话同时要跑 `hx-run` /
编译门 / 截图时，后到的**排队**（日志打 `HX_BUSY wait=<秒> result=free`），超时即 `exit 2`（环境不可用）。

**边界（2026-11-25 更正，官方文档核查后）**：串行化是**本仓的编排选择，不是 HBuilderX 的平台上限**。
官方文档记载的是**同一程序内可开多个窗体、主窗体可显示多个项目**；**是否可并存多个实例、CLI 多路径并发
`open` 的行为，官方均未记载**（核查笔记见
[`docs/design/20261125-HBuilderX并发与CLI项目寻址调研.md`](../../../../docs/design/20261125-HBuilderX并发与CLI项目寻址调研.md)）。
加锁防的是「多个 CLI 并发驱动同一个 HBuilderX 程序」的互相踩踏与假失败（**CLI 要求主程序已在运行**，这点
官方有明确原文），不是「HBuilderX 只能开一个窗口」。**官方既不支持也不否定并发，本仓按「未验证」处理**。所以：

- 锁的现状**保留**；要放开须先实测并发安全性（配方见文末「HBuilderX 并发待实测」）——
  **不要**在计划里把它当「平台不可并行」而提前去掉并行路径；
- 该问的问题是「这一步是否必须经过 CLI + 这把锁」，而不是「HBuilderX 能不能并行」。

**故职责边界这样切**：

- **真机步骤**（`dev:finish` 的步骤 4–6：编译 / 部署 / 截图）**集中到一个会话执行**；
- **其余会话只做到「编译门」为止** —— 即 `npm run dev:finish` 的 🟢 **Q-A 默认路径**（级别判定 + 契约测试 + 静态守护，**秒级、不取锁、不占设备**）。

这样每个会话边界清晰，不会因争抢 HBuilderX 互相阻塞。

## 快查占用：`-Status` 与 `HX_STATUS`（2026-11-26 加，不取锁）

**先查现场，再决定要不要排队** —— 2026-11-26 之前只有一个「等」的入口：进入等待后每 10 秒刷一行
「已等 N 秒」，直到自己的上限才给一行 `HX_BUSY … result=timeout`，**全程不说谁占着、占多久、是不是陈旧锁**，
读起来像偶发失败（用户 M2 ①②）。现在多了一个**只读**入口：

| 入口 | 做什么 | 取锁 / 碰设备 | 副作用 |
| --- | --- | --- | --- |
| `npm run hx:run -- -Status` | 报「此刻谁占着、cli 解析到哪、HBuilderX 是否在跑」 | 都不 | **零**（不取锁、不调 cli、不写日志、不碰设备） |
| `pwsh scripts/hx-run.ps1 -DryRun` | 报「将要跑什么」（计划，不是现场） | 都不 | 零 |
| `npm run hx:compile-only` | 只编译：拿编译期诊断 | 取锁，不碰设备 | 写产物 / 日志 |
| `npm run hx:run` | 真运行：编译 → 部署 → 启动到设备 | 取锁 + 设备 | 写产物 / 日志 / 装基座 |

一行机读快照（人眼与脚本同时可读；`HX_STATUS` 是**现场**，`HX_BUSY` 是**结果**，两者都不参与任何门判据）：

```
HX_STATUS lock=<held|free> holder=<pid|none> age=<秒>s|none alive=<true|false|unknown|none> stale=<true|false|none> cli=<路径|none> hx=<running|absent>
```

- `alive=unknown` 是**真的未知**（pid 非数字 / 权限不足），不是「已死」—— 此时按 fail-safe 回落 30 分钟时间线；
- `stale=true` 且 `alive=false` ⇒ 陈旧锁（持有会话被强杀留下），**下一次取锁会自动抢占**，不必手删；
- `hx=running` 只说明主程序开着（维护者可能正在用 GUI），**不代表锁被占**：锁才是唯一可靠来源。

退出码：`0` 可上机 / `2` 锁被占（与等待超时同语义：环境不可用）/ `3` 找不到 `cli.exe` 且主程序没在跑。

⚠️ **`-Status` 是设备判定之前唯一的零副作用入口**：非 `-CompileOnly` 的 `hx:run` 会**先**查「有没有在线安卓
设备」（没有就 `[error] 没有在线安卓设备…` `exit 2`），**走不到锁那一步**。所以「现在能不能上机」的顺序是
先看 `-Status`（锁）再看设备，别用「跑一次 hx:run 看看」来试，那在无设备时会给你一个与锁无关的错。

被占时有三条出路（脚本发现锁被占会当场把这三条打出来）：

1. **等**：`-WaitSeconds <秒>`（`hx:run` 默认 120，见下表；显式给大一点就是「我知道在等谁」）；
2. **立刻退**：`-NoWait` ⇒ 立刻 `exit 2`，不排队；
3. **先做不需要 HBuilderX 的事**：`npm run test:unit` / `build:kotlin-all -SkipPublish` / `npm run audit:*`。

> 口径不变：串行是**本仓的编排选择**，不是 HBuilderX 的平台上限（见上「边界（2026-11-25 更正）」）。
> 这三种出路解决的是「等得不明不白」，不是「HBuilderX 只能串行」。

**锁交接（会话内连跑多个 HBuilderX 步骤，2026-09-14 加）**：锁**按 PID 判定且不可重入** ⇒
一个会话内父进程持锁后调子脚本会**自死锁**。`dev:finish` 通过 `$env:HX_LOCK_OWNER` + PID 比对把锁
**交接**给子脚本（认到同一持有者就复用、不再加锁）；**fail-safe**：PID 对不上 ⇒ 照常加锁，绝不放开互斥。
守护：`utils/hxBusyGateContract.test.js` H10/H11、`utils/devFinishContract.test.js` F6–F10。
判据与理由见 `docs/adr/0011-一键完成的并发与失败语义.md`。

## 会话时间预算与「先写代码、后集中上机」（2026-09-15 加）

**并行会话各自只写代码、都不进真机阶段；真机阶段按批集中到一个会话。** 理由：锁只保证**串行**，
不保证**不阻塞** —— 别的会话持锁时你会在 `HX_BUSY wait=<秒>` 上安静排队，最坏等到自己的上限才 `exit 2`。

- **没写完就别进真机阶段**：先把改动在本会话全部写完（含自测用的 `npm run test:unit`），
  再进 `dev:finish` 的步骤 4–6。中途反复进出会让每次进出都在锁上重新排队。
- **同一批改动攒齐再上机一次**（中循环口径：每个「视觉满意点」一次，见上「三层节奏」）。
  ⚠️ 这与「**一个视觉主题一个 commit**」是两件事：**验证可以合批，提交仍按主题拆** ——
  合批降低机器等待，拆提交保住回滚粒度，不要用其中一个去否定另一个。
- **等待上限是分步的、且相差很大**（改之前先看清你调的是哪条路径）：

  | 入口 | 取锁等待上限 | 备注 |
  | --- | --- | --- |
  | `hx-run.ps1`（`hx:run` / `hx:compile-only`） | **120 秒** | 故意短：忙就快速 `exit 2`，不无声等；要等更久显式给 `-WaitSeconds <秒>`，要立刻退给 `-NoWait` |
  | `dev:finish`（步骤 4–6 临界区） | **1800 秒** | 临界区长，故上限宽 |
  | `build:kotlin-all` / `build:compile` / `build:mp-weixin-check` | **600 秒** | 中等 |

- **超过上限不是失败，是「环境不可用」**（`exit 2`）：此时改跑不需要 HBuilderX 的检查
  （`npm run test:unit` / `build:kotlin-all -SkipPublish`），**绝不 kill 主程序、绝不抢占**。
- **不要拿「另一个会话空着」当假设**：判据现测，不看记忆 —— 首选
  `npm run hx:run -- -Status`（一行 `HX_STATUS`：谁占着 / 占多久 / 是否陈旧 / cli 在哪），
  再辅以 `Get-Process HBuilderX,cli` 与 `.ci-verify\` 里是否有文件**正在被写**。

## 微信开发者工具自动化面：mp-observe 互斥与端口归属（2026-12-02 加）

`scripts/mp-observe.ps1` 用命名互斥量 `Local\fl-mp-observe-automation` 串行化**整段** `auto → wait-port → wait-ready → connect+probe → screenshot → close`，与 HBuilderX 的 `hx-busy` 锁是**两把锁、不要混用**。抢不到时立刻 `MP_OBSERVE_RESULT … errors=env-blocked reason=automation-busy` + exit 2（本机实测约 2 s）——**看见就等，不要 kill 别人的会话**。

端口归属：`--auto-port` 未必生效，优先取本次 `cli auto` 之后新出现的开发者工具监听端口；**上一次会话没 `-Close` 留下的端口按顺序复用**（并发已由互斥量排除），但复用后必须用 runner 报的页面路径比对产物 `app.json` 的页面清单（含分包），不在清单里即 `automation-wrong-project` 失败——把「连到别的项目」从静默错误变成显式红。改这段前先读脚本里 `Resolve-AutomationPort` / `Assert-PageBelongsToProject` 的注释：复用是刻意保留的顺序行为，不是漏判。
## ③ 行为腿与手动 ②/④ 串行（2026-10-20 补；② 门已于 #2320 退役）

**手动跑 ② 微信开发者工具诊断或 ④ 编译门时，不要同时跑 ③ 行为腿。** 2026-10-20 实测：② 门 + HBuilderX + 微信开发者工具同机运行时，`npm run test:behavior` 69/70，唯一红是 `utils/styleLoopBehavior.test.js` 的 `request:fail timeout`（202.9 秒）；同一套件隔离重跑 33/33 全绿。行为腿里有套件会起本地服务 / 子进程，与门的 IDE 会话争 CPU 和端口，红得没有信息量。日常 PR 已不跑 ②（#2320），这条只剩手动诊断时适用。

顺序：先跑门（或先跑行为腿），一条跑完再起另一条。②/④ 之间已被 `hx-busy` 串行；这条补的是**行为腿不取那把锁**的空档（② 已退役，④ 仍适用）。

## HBuilderX 并发待实测（2026-11-25 立，未验证）

两条判据决定「改名」与「并行」还能收多少。**测前一律按现有串行纪律办事**，测后把结果按「日期 + 读数 + 结论」写回本节：

- **Q-A 同名项目能否共存**：两棵树的移动端项目目录 basename 相同，各跑 `cli project open --path <项目>`，再 `cli project list`。
  两项都在 ⇒ CLI 按路径寻址、同名不冲突（`docs/agents/multi-agent-git.md` 的「跑前必须改名」只对 GUI 成立）；只剩一项 ⇒ 该条对 CLI 也成立。
- **Q-B 两树能否真并行**：两棵树同时跑 `hx:compile-only`。
  第二个在 `HX_BUSY wait=` 排队到 `exit 2` ⇒ 并行只到「排队」为止；两者都拿到结果 ⇒ 锁粒度可再议（仍需确认假失败面）。

未测完之前，本节与 `multi-agent-git.md` 的「HBuilderX 与唯一项目名」条互相引用，别单方面把猜测写成结论。
