# AGENTS.md

This file provides guidance to Qoder (qoder.com) when working with code in this repository.

# 叉车维修培训与残值评估系统

面向叉车维修培训与叉车残值评估的全栈系统。**本文件只做导航**——工作约定按块拆在 `docs/agents/` 下，动手前先读对应块。

## 领域文件

- **系统总览 / 技术栈 / 架构大图 / 运行与部署 / 全量命令**：`README.md`（第一次接触本仓先读它建立大图——子域名多工作区、统一账号双令牌、三部署面、CI 触发模型等——再回本文件读工作约定）

- **领域词汇表**：**两份，各辖一侧** —— 根 `CONTEXT.md`（全站 / Web / 后端 / 跨端契约）· 移动端 `training-app/叉车维修培训学员端跨端应用/CONTEXT.md`（uni-app x 侧：生物识别、快捷登录、凭据存储等）。**无** `CONTEXT-MAP.md`；两份之间**未声明仲裁规则**，按改动所属侧取用那一份。

- **架构评审范围**：architecture review 覆盖 Web 前端（`frontend/`）、后端（`backend/`）与部署面；**移动端**（`training-app/叉车维修培训学员端跨端应用/`）由 @zhengcookie 负责，其深化机会不在本仓评审范围——评审不重复提议移动端候选，移动端自身决策见其独立 ADR 体系。

- **架构决策记录（ADRs）**：根仓库 `docs/adr/`（编号 `ADR-0001-…`）；**移动端项目**（`training-app/叉车维修培训学员端跨端应用/docs/adr/`）**另有一套独立 ADR**（`0001-…` 起编号，记录 uni-app-x 侧决策：SSE 流式传输、轻量状态管理、手动 JSON 映射、生物识别、安全存储等）——两套编号体系互不相关，引用时注明「根仓库 / 移动端」

- **当要给 X 加守护 / 机检、或要查某个 retro 候选到底立没立时**：先查 `docs/design/` 的判据与实测账本（例：[`20261107-兜底边口径机检判据边界裁定.md`](docs/design/20261107-兜底边口径机检判据边界裁定.md) = #2317「不立机检」）——落进仓内的裁定别只在票里翻；此处只给触发条件与落点，不复制裁定理由，也不建全量索引（那会变成第二个漂移面）。

## Agent skills

### Skill routing

本环境技能多入口并存（Matt Pocock 集只装一份：全局 `~/.agents/skills` 的上游 `mattpocock/skills` 本体），同一意图常有多个入口。三条最高频的默认入口在此常驻：**澄清需求 → `grilling`（人唤）· 写成 spec / 拆票 → `to-spec` → `to-tickets` · 调试归因 → `diagnosing-bugs`**。表未覆盖的意图可自主选择；其余七个意图、多问技能的落点改写与逐项实测见 [`docs/agents/skill-routing.md`](docs/agents/skill-routing.md)。

### Issue tracker

Issues 存放在 GitHub Issues（使用 `gh` CLI）。See `docs/agents/issue-tracker.md`.

**调用方式**：`deck_*` 工具（`deck_context` / `deck_issue_get` / `deck_map_snapshot` 等）一律直接调用，不要包在 `run_code` 里再调。原因：`run_code` 有 120 秒执行硬限制，而 deck 工具内部预算是 300 秒；后端慢时（冷启动、gh 排队、大仓快照重建）会被 `run_code` 先掐断，表现为 `CODE_RUN_FAILED (timeout)`，并连带抛出 `Cannot read properties of undefined (reading 'length')` 的 `UNKNOWN`——那是 dsh 错误格式化的二次异常，不是票务数据问题，重试也无法绕过。直接调用则走 300 秒预算，慢也会正常返回。

### Triage labels

五个 canonical triage roles，label 与 role 同名（`needs-triage` 等）；唯一变体：`ready-for-agent` 在移动端票用 **`ready-for-mobile-agent`**。See `docs/agents/triage-labels.md`.

### Domain docs

词表与 ADR 都是「根 / 移动端」**两套并行**：动哪一侧就读那一份，落点见上方「领域文件」；通用规则看 `docs/agents/domain.md`。

### Security scan

AI 安全审计用 DeepSec（Shield）。See `docs/agents/security-scan.md`.

## 工作约定（按块导航）

| 文件 | 内容 | 什么时候读 |
| --- | --- | --- |
| [`docs/agents/ui-conventions.md`](docs/agents/ui-conventions.md) | 前端 UI 约定：UI 词汇（封装层/分段控件/空态两级/筛选栏/表格/确认框）、Tailwind 共存四条边界规则（R1-R4）、不得触碰的边界（brand 色域/冻结区/裸 hex/主题入口） | 改前端模板或样式前 |
| [`docs/agents/checks.md`](docs/agents/checks.md) | 测试与检查流程：后端四件套（**Windows 本机 golangci-lint 自 2026-11-04 起可跑，v2.15.0 与 CI 同源** / WSL 双环境）、生成链顺序（swagger → gen-apitypes → 再跑测试）、PG 契约测试纪律（随机 schema / 目录查询按 `current_schema()` 收窄）、前端 type-check + vitest、部署配置校验、DeepSec 安全检测 | 每次提交前 |
| [`docs/agents/release.md`](docs/agents/release.md) | 发布流程：分支 + PR + ruleset 门禁 + squash 直发 production，含应急通道与「禁 timeout 包 git/gh」铁律；**证据 = PR 正文一行 `跑于 <sha7>`（A1 形态，2026-10-29 #2100 起）、先预检绿再开 PR**（见其「证据主键」段）；**合并后的分支与 worktree 收尾顺序**见其「收尾」段（第 7 步）：一条命令 `pwsh scripts/dev-close.ps1 -Task <票号>`（`verdict=ok` 才算收完，`noop`/`planned` 都不是），拆树仍只走 `remove-worktree.ps1`、别手搓两步；**认树看目录名 `wt-<票号>`、身份看登记分支**（别按 `feat/<票号>` 猜），裁定见 [`ADR-0092`](docs/adr/ADR-0092-树身份-目录为入口与登记分支为身份.md) | push / PR / merge / 清理工作树前 |
| [`docs/agents/multi-agent-git.md`](docs/agents/multi-agent-git.md) | 多 Agent 并发与 git 隔离：worktree 一会话一分支、游离提交取证、`git add` 纪律 | 多会话/自动化并发操作仓库时 |
| [`docs/agents/comments.md`](docs/agents/comments.md) | 注释标准：三类判据（保留 / 删除 / 不可动）、本仓先例、「只减不增」棘轮锁哪些类与为什么 | 增删改注释前（后端 `backend/**/*.go`；底数与逐包实测见 [`docs/design/1445-p4-comment-audit.md`](docs/design/1445-p4-comment-audit.md)） |
| [`docs/agents/CODING_STANDARDS.md`](docs/agents/CODING_STANDARDS.md) | 编码规范（judgement 类）：什么算判断类、什么不接确定性检查 | 新增 CI 门 / 守卫脚本 / lint 规则 / 预检硬判据 / 测试断言前（先查「不立守护」裁定）；评审 Standards 轴 |
| [`training-app/叉车维修培训学员端跨端应用/docs/agents/path-encoding.md`](training-app/叉车维修培训学员端跨端应用/docs/agents/path-encoding.md) | 中文路径四条边界（git quotepath 转义 / pwsh 码页 / JVM `file.encoding` / adb 判据），每条「症状 → 解」；裁定见 [`ADR-0106`](docs/adr/ADR-0106-中文目录名保留与编码面收口.md) | 动到 git 路径输出（`--name-only` / `ls-files` / `--porcelain`）或中文路径相关脚本、判据前 |

> **建 worktree 一律走闸门**：`pwsh training-app/叉车维修培训学员端跨端应用/scripts/new-worktree.ps1 -Task <票号>`（**别裸用 `git worktree add`**——闸门在创建处校验参数并实测 `jest --listTests` 必须列出套件，目录名不合规会让 ③ 门**静默匹配 0 个套件**，血账 #1144）。**移动端交付不用 Qoder 托管树**；宿主「本地任务的 Worktree 配置」框只填 `wt-bootstrap.ps1` 一行调用——血账、框现值核对方法与移动端边界，见移动端 `AGENTS.md`「Qoder 托管 worktree 的使用边界」。

## 会话纪律（降本四条，#1705）

成本按**实付 token**（`Σ(input − cached)`）/请求量，基线 8,773（#1694），复算口径与前后 run 对比见 [`docs/agents/checks.md`](docs/agents/checks.md)「成本量尺」。四条：**① 一模型一上游**——一个 run 内不换模型、不换上游，要换就结束本 run、另开新 run 并在台账注明换模型（混跑会让「模型档位」这个基线失去意义）；**② 优先续跑**——上下文还在就继续同一 run，别为「干净」重启（首帧重建是纯成本，实测 #1694 首帧 116,519）；**③ 长日志不整读**——只带结果行 + 按需索引（`acp_status` / `search_context`），别把日志与整文件读进上下文；**④ 折叠要赚钱**——`compress` 只为换回**足够体积**的旧内容才做，不为「看着干净」而折叠（实测同系列 run 折叠 460 → 129，成本反降一个量级）。

## 提交纪律

- 提交被 `.githooks/pre-commit` 拒了（新增文件 > 20000 字节 ≈ 5000 token / 改动文件 > 100000 字节），照报错按功能拆文件再提交；新克隆先跑 `pwsh scripts/install-hooks.ps1`。
- 写新函数、新规则前，先搜项目里有没有现成的（`git grep`），别再造一份。

## 命令速查（只补 README / checks.md 没写的「跑单个测试」）

构建 / lint / 全量测试 / 生成链 / 迁移 / 部署的**权威命令**在 [`README.md`](README.md)（常用命令、快速开始）与 [`docs/agents/checks.md`](docs/agents/checks.md)（提交前四件套与守卫）。本处**不重复那些表**——它们靠指路而非抄写，抄过来正是历史上漂移的来源。这里只补一件两表都没写、又几乎每次会话都要用的：**如何只跑一个测试**。

- **后端**（`backend/`；仓库根 `make test` = `go test ./... -race -cover`）
  - 单包：`go test ./internal/core/ -race`
  - 单用例：`go test ./internal/core/ -run TestXxx -race`（`-run` 接正则，可前缀匹配一簇）
  - ⚠️ 命中 `testutil.NewPostgresDB` 的 Postgres 契约用例，本机无 `DATABASE_URL` 会**干净 skip** ⇒ 看到 `ok` ≠ 测过，首跑在 CI（详见 checks.md「两条纪律」）。
- **前端**（`frontend/`；全量 `npm test` = `vitest run`）
  - 单文件：`npx vitest run src/api/__tests__/page.spec.ts`
  - 按名：`npx vitest run -t "用例名片段"`（vitest 5 起匹配的是 `describe > test` 全名，跨分段时用 ` > ` 或 `.*`，别用空格，详见 checks.md）
- **移动端**（`training-app/叉车维修培训学员端跨端应用/`；全量 `npm test` = `npm run test:unit && npm run test:behavior` —— ③ 门自 #1702 起**两腿**：`test:unit` 接线腿（`jest.config.unit.js`）+ `test:behavior` 行为腿（`jest.config.behavior.js`），两腿各自 `-i` 串行）
  - 单文件（**先 `cd` 进 `training-app/叉车维修培训学员端跨端应用/` 再跑**；在仓根跑会报 `Error: Can't find a root directory while resolving a config file path.`）：`npx jest --config <该套件所在腿的 config> <相对路径>`；按名加 `-t "片段"`。**选错腿的 config 会让 jest 当那个套件不存在**（0 套件，长得像绿）—— 套件归哪一腿问 `node scripts/classify-guards.mjs`
  - 审计 / 影响面（#2713 起的两个具名入口，均非门）：`npm run audit:spacing -- --all`（页面边距 / 卡内距 / 箭槽三件套机检，报 WARN / INFO / SKIP 三档，`--strict` 让 WARN 判红）；`npm run test:impact -- --changed`（改动面 → 受影响 jest 套件，区分 unit / behavior 腿）
  - 运行时面（① 真机 / ② 微信开发者工具——已于 #2320 退役 / ③ 契约门）另走别处、需真机环境，不在本命令射程——见下方「验收门」与移动端 `training-app/…/AGENTS.md`。
  - **本地默认入口是 `npm run test:unit:changed`**（接线腿全量 + 行为腿**受影响子集**）；全量两腿只在门与 CI 跑（`npm run test:unit:gate`）。实测代价（#2802 本机）：unit 全量**通常约 1.3 min**（本批 7 次：中位 1.29 min、均值 1.53 min）、behavior 全量 **19–26 min**——慢是结构性的（`utils/*Behavior.test.js` 那批运行期守护会真起 `pwsh` 子进程、按 2 s / 5 s 有界预算撞 adb 超时，**不是卡住、也不会自愈**），裸跑 `npm test` 等它等于为同一份判据付两遍钱。
  - 动手前按分支取这三份（不是每轮全读）：改 `.uvue` 选择器 / 样式语法 → 移动端 `docs/agents/uvue-css.md`（UCSS 子集；关系选择器要运行时计算、有性能损耗，祖先为复合类再跟后代时编译产物是死键）；看小程序真机/模拟器运行时或截图取证 → `docs/design/20261120-小程序端自动化取证方法（miniprogram-automator）.md`（含开发者工具真实路径与 automator 坑位）；查某套件归哪条腿、要不要给它加守护 → 移动端 `docs/agents/guards.md`。

## 验收门（合并前置）

**执行面与机器语义（仓库级）**：`.github/workflows/pr-evidence.yml` 每个 PR 都跑，**只对命中运行时面**（`*.uvue` / `*.uts` / training-app 下三份 json）的 PR 校验正文 `## 验收证据` 段——未命中早退放行（约定仍写 `免（未命中运行时面）`，先例 #908）、命中缺段判红；适用范围不限于移动端。**证据形态 = PR 正文一行（A1，2026-10-29 #2100 起）**：正文写 `跑于 <sha7>` + 门读数行原样，判据是 sha7 等于 head、或为祖先且其间运行时面未变（fail-closed 保留）；sha 绑定门评论、三候选集（PR / commit / 票评论）、`marker` 与展示副本**全部退役**。逐行机制（早退用例、白名单判定）在 `docs/agents/checks.md`「运行时面判定与证据校验的机器语义」。

**开 PR 的时机（2026-09-15 裁定）**：一个 PR = **一件做完且已在目标环境验证过的事**——先做完、验完，**再**开 PR；不当进度容器，也不把「未命中 ⇒ 免四门」当「不需要验证」（工具链/脚本类改动的验收判据是「它要达成的那个行为在真实链路上成立」）。完成定义（DoD）、例外通道与反例见 `docs/agents/release.md`。**顺序固定**：证据先出在 **PR 正文一行 `跑于 <sha7>` + 读数行原样**（A1，2026-10-29 #2100 起；`-PostToIssue` 贴评论已退役）→ `preflight-pr.ps1` 预检绿 → 最后由 `submit-pr.ps1` 建 PR（它只校验该 commit 的 `ci-summary` 已 success，**不再往正文补 ③ run 链接**——③ 两腿已在 `ci-summary` 里真跑），首次推送即判绿。**读数行不是「有 token 就行」**：token 后面必须跟着门真打出来的 `key=value`；② 已于 2026-11-05 整体退役（#2320），不再要求 `MP_WEIXIN_RESULT`，其占位判红规则随门一并退役。

**两条不看源码就读不出来的硬口径（2026-09-20 实测；判据源 `.github/scripts/lib/gate-validator.mjs` —— `pr-evidence.yml` 不 checkout，用 `repos.getContent` 取同一份模块）**：

- **「低风险运行时面」豁免已于 2026-10-24 随 ADR-0043（移动端）决策 8 整体退役**（判据票 #1859：纯 `.uts` 不再免 ①；也不再因低风险免 ②）。**② 本身已于 2026-11-05 整体退役**（#2320）——不再有 `needs2` 触发面、不再要求 ② 读数行或截图，日常 PR 不跑微信开发者工具；需要时只能手动诊断、不判红。**① 不入 PR 正文**——2026-10-29 的 A1 形态（#2100）已把 ① 免行连同认行判据一起删掉，正文再写 `免（①a 降级发版前一次，ADR-0043）` 没人读、也别再写；发版冒烟另见移动端 ADR-0043 决策 1。历史经验仍有效：它曾是**逐文件白名单**、且与「①② 变必过」是两个不同源的过滤器——**别写成一句因果**（工具改动拆独立 PR 仍是正解，代价只是多跑一次移动端测试门）。因果链、判据源判据与反例在 `docs/agents/checks.md`「运行时面判定与证据校验的机器语义」。
- **A1 下正文不再校产物**（2026-10-29 #2100）：唯一必做件是 `跑于 <sha7>` + 门读数行原样（且 token 后要有 `key=value`）。截图不再作为验收证据（#2320 起日常也不产出）——校验器不读图、不校验链接可达；留证据只留门读数行原文。历史判据（`docs/verification/<模块>/<票号>/<页名>.<ext>` 必须写在本行行内，写子条目 / 裸本地产物路径 / 任意 http 链接一律不认）已随 A1 退役，来路见 `training-app/叉车维修培训学员端跨端应用/docs/adr/0049-证据形态A1（2026-10-29 裁定）.md`。

移动端改动触及运行时面时，门的规则全文见 `training-app/叉车维修培训学员端跨端应用/AGENTS.md`「验收门与合并纪律」与 `training-app/叉车维修培训学员端跨端应用/docs/adr/0008-移动端验收门与证据.md`（**须写全路径**，它属移动端编号体系、根仓库另有同名 `ADR-0008`；证据形态的现行裁定是 `0049-证据形态A1（2026-10-29 裁定）.md`）。本处只留三句：**签收在人、合并不限人**——**能力面 ①b 的人工签收**已归零（2026-10-29 整体退役，#2103；**UI 人工验收四态未退役**：UI 可见面仍须「人工验收：通过」才可合并，见移动端 `docs/agents/dev-loop.md`「人工验收四态」），各门允许「agent 执行」；**能力面 / 非 UI 可见面 PR** 证据填齐后 **agent 直接合并**，不必停在「待人工签收」（**UI 可见面 PR 除外**：仍须正文「人工验收：通过」才可合并，见移动端 `docs/agents/dev-loop.md`「人工验收四态」；证据齐且不走例外通道时，「是否合并 / 是否清理工作树」不是问题，直接执行；合并前一行披露 production 部署口径见 `docs/agents/release.md`「合并前一行披露（2026-09-16 立）」段）；**①a 降级常态化（ADR-0043，2026-10-23 裁定）**——真机逐页取证降级为**发版前一次**（发版冒烟）、窗口机制整体退役、低风险分层退役；② 曾随之升为常态主门，后于 2026-11-05 整体退役（#2320），能力面 PR 合并前**零人签**、不再排队（①b 整体退役），见移动端 `docs/adr/0043-真机门降级常态化与发版冒烟（2026-10-23 裁定）.md`——① 门触发面 / 签收语义见同目录 `0016-真机门的人工性收缩与按批取证.md`；**例外通道**（「已接受未验证风险」）仍由人执行合并。合并流程里的位置见 `docs/agents/release.md`。
