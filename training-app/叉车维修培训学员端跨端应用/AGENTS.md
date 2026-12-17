# 叉车维修培训学员端（移动端）执行单

**本页只写一件事：一个运行时面 PR 从开工到收尾。** 参考表在按需层，抄一次就是漂移源。为什么只剩八步见 [`docs/adr/0048-常驻层收编为一页执行单.md`](docs/adr/0048-常驻层收编为一页执行单.md)。

- 系统级约定在仓库根 [`AGENTS.md`](../../AGENTS.md)；领域词汇见移动端 [`CONTEXT.md`](CONTEXT.md)；派活一行 = `按 training-app/叉车维修培训学员端跨端应用/docs/agents/issue-dispatch.md 执行 <issue URL>`。
- 主树 = 当前检出（`git rev-parse --show-toplevel` 现测）；**别照抄任何文档里的盘符路径**。

## 八步执行单

| 步 | 命令 | 判据（读数行） | 失败先查 |
| --- | --- | --- | --- |
| 1 开工 | **当前检出切分支即可**（默认不建树）；多会话并发 / 需隔离长占用检出才走 `scripts/new-worktree.ps1 -Task <票号>`（相对移动端工程根）；尽早推 origin | `git branch --show-current` 是本票分支、`git status --porcelain` 无越界文件 | 主树混入他人未提交改动，会让后面的检查测错内容（#1144）。判据看**意图**（含还没 `git add` 的新文件），不只看 `git diff` |
| 2 改完自检（**含页面观测**） | ① `npm run hx:compile-only` 拿编译期诊断；② 改了 `.uvue` / 样式 / UI 状态 → **commit 前在目标运行端看真实页面**：显示类看页面，交互类必须实操；不得跨平台替代；做不了才写 `页面观测：BLOCKED（原因）`。**PASS → 发 1 张 `mp.screenshot` + 读数，停轮等「通过」；未过不 commit/push** | `HX_RUN mode=` 无 `ERROR`；页面观测写 `PASS / FAIL / BLOCKED`（三档见 dev-loop）。**页面观测不是自动门禁**：只记录真实运行情况，`BLOCKED` 必须写原因、不能当 `PASS`；PASS 后停轮等人验 | **编译成功 ≠ 页面验证成功**（#2804）；`style:loop` 本机未验证、**不作默认**；真运行 / 截图 / 只编译三者不可互替；未人验 commit/push 即流程错 |
| 3 变更测试（接线 + 行为） | `npm run test:unit:changed`：接线测试全量 + 行为**受影响子集**；全量两腿 `npm run test:unit:gate` **本机不跑**（#2988），读数引 CI `ci-summary`，判据见 dev-loop「全量 ③ 门该不该跑」 | `TEST_UNIT_CHANGED_RESULT` / `TEST_BEHAVIOR_CHANGED_RESULT … mode=changed planned=N` | 子集失败而 CI 通过 → 先自查，**不要当偶发失败**；选错测试配置会显示 0 个套件，其实没跑测试 |
| 4 构建检查（整模块编译，命中再加全量编译） | `npm run build:kotlin-all`；命中三份 json / 新增页 / 模块手术再加 `npm run build:compile` | 退出码 0 | 命中全量编译（④a）**必须清缓存**：`pages.json` 改一行不清 = 产物没更新还报编译成功 |
| 5 可选：小程序构建检查（原 ② 已退役） | 需要时手动跑 `npm run build:mp-weixin-buildonly`（**不是门禁**、失败不拦合并、不产截图）；**正式发版上传用这个目录** `unpackage/dist/build/mp-weixin`（[ADR-0064](docs/adr/0064-小程序端发布范围仅学员端与唯一发行路径.md)，不是开发调试产物） | 无门禁判据；结果行 `MP_WEIXIN_BUILDONLY_RESULT` 只作人工诊断读数 | 日常**不要**为凑证据跑已退役的 ② 自动化验收；第 2 步页面观测与人工验收照开工具 |
| 6 证据 | `## 验收证据` 三段（见根 PR 模板） | 编译段一行 `- ④ 跑于 <sha7> · <读数行原样>`；测试段引 ③ 读数 / CI `ci-summary`；页面段 `页面观测：PASS/FAIL/BLOCKED（原因）` + `人工验收：通过（用户 <日期> <时间> 会话确认）`；通过由用户说、agent 只记录 | **编译段不得替代页面段**：没观测就写 `BLOCKED`，不许留空、不许把 ④ 抄进页面段；图不作证据（#2320），但人验必发 1 张图给用户看 |
| 7 开 PR 与合并 | `pwsh scripts/preflight-pr.ps1`（**仓库根**跑）预检绿 → `pwsh scripts/submit-pr.ps1` 建 PR | `人工验收：通过` 才可合；**未人验不开 PR**；交付状态不授权 | 观测 PASS ≠ 人工验收通过；例外通道由人合并 |
| 8 收尾 | **独立 worktree**：`pwsh scripts/dev-close.ps1 -Task <票号>`（仓库根；默认只预览，`-Yes` 才执行）；**认树看目录 `wt-<票号>`、身份看登记分支**（`fix/…` 也认，别按 `feat/<票号>` 猜；裁定见根 `docs/adr/ADR-0092-树身份-目录为入口与登记分支为身份.md`）。**主树开发（默认）**：无树可清，不用跑该命令；确认 PR 已合并、`git status` 干净即可 | **主树**：记「不适用」，确认 PR 已合并、工作区干净即收尾完成。**有独立 worktree**：`DEV_CLOSE_RESULT … verdict=ok` 才算清理完；`planned` 只是预览、`noop` 只说明没树可清，都不算完成清理；`ok` 只代表工程收尾、非验收通过 | `verdict=blocked reason=pr-not-merged` = 还没合并，本就不该拆；`tree-branch-mismatch` = 目录在但判据没匹配上（必红，别当无树）；树被占用 ⇒ 关掉占用的工具再跑，别 kill |

**改 `.uvue` / `<style>` 前先读 [`docs/agents/uvue-css.md`](docs/agents/uvue-css.md)「四条红线」**：只认 `.class`、文字样式载体、原生端不支持项；其余约束同页。

## 验收门与合并纪律

判据原文在移动端 [`docs/adr/0008-移动端验收门与证据.md`](docs/adr/0008-移动端验收门与证据.md)；证据形态与例外通道在根 [`docs/agents/release.md`](../../docs/agents/release.md)（本页八步表的判据列是摘要）。**agent 不得自行合并运行时面 PR**；非运行时面 PR（纯文档 / 测试 / CI 配置）agent 自行合并，例外通道仍由人合并。

## 开发内循环（移动端 UI 迭代）

两个入口、三层节奏（内循环 / 中循环 / 外循环）、提交粒度与时间账见 [`docs/agents/dev-loop.md`](docs/agents/dev-loop.md)「三层节奏与两个入口」；成本账与反模式见同文件「成本账反模式」「反模式（逐条禁）」。

## 反模式（逐条禁）

见 [`docs/agents/dev-loop.md`](docs/agents/dev-loop.md)「反模式（逐条禁）」。

## 并发会话纪律（多会话并行时必读）

一票一分支、提交归属、私有配置、仓内锁与收尾六条，全文见 [`docs/agents/concurrency.md`](docs/agents/concurrency.md)「并发六条」。多会话并发或需隔离长占用检出时按需读；血账在 [`docs/agents/multi-agent-git.md`](../../docs/agents/multi-agent-git.md)。

## 发布流程

权威在根 [`docs/agents/release.md`](../../docs/agents/release.md)（分支 + PR + ruleset + squash 直发 production；证据主键与例外通道都在那里）。**git/gh 写操作一律后台跑**——`timeout` 截半比失败更糟。收尾见第 8 步。

## 前端 UI 约定

与 Web 栈**不同**：两条 hint 例外（论坛属地披露 / Markdown 边界提示）与「删 hint 同步删 CSS class」见 [`docs/agents/ui-hints.md`](docs/agents/ui-hints.md)；根 `ui-conventions.md` 的页面整洁通则与 Tailwind 四条规则只适用于 Web，对本线**不适用**（无 Tailwind、无 `src/`、无 brand 色域）。

## 代码规范

命名、导入、组件、页面状态、API 日志、定时器、提交与 ADR 契约见 [`docs/agents/code-standards.md`](docs/agents/code-standards.md)；改图与动 `static/` 前读 [`docs/agents/image-assets.md`](docs/agents/image-assets.md)「动图前必读」。

## 按需层（本线 `docs/agents/`）

| 什么时候读 | 读哪份 |
| --- | --- |
| 加守护 / 新增机检前（先答三问） | [`guards.md`](docs/agents/guards.md) |
| 动中文路径 / git 路径输出前 | [`path-encoding.md`](docs/agents/path-encoding.md) |
| 动技能供给 / 专项 AI 工作流 | [`skills.md`](docs/agents/skills.md) · [`ai-workflow.md`](docs/agents/ai-workflow.md) |
| 凭据范围 | [`credential-scope.md`](docs/agents/credential-scope.md) |
| 维护词表 / 动票 / 打 triage label | [`domain.md`](docs/agents/domain.md) · [`issue-tracker.md`](docs/agents/issue-tracker.md) · [`triage-labels.md`](docs/agents/triage-labels.md) |
| 按改动类型选检查（页面 / 逻辑 / 构建 / 图片 / 设备 / 纯文档） | [`check-routing.md`](docs/agents/check-routing.md) |

其余按需文档已在上文各节就地点名。

修改搜索页或首页宫格视觉时，先读 [`DESIGN.md`](DESIGN.md) 中对应的视觉约定。
