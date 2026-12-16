# AGENTS.md

叉车维修培训与残值评估系统（monorepo：Go 后端 / Vue 前端 / uni-app x 移动端）。
**本文件只做导航**——约定按块拆在 `docs/agents/` 下，动手前只读相关的那一块，别整读。

## 起点

| 想知道 | 去哪 |
| --- | --- |
| 系统总览 / 技术栈 / 架构大图 / 运行部署 / 全量命令 | [`README.md`](README.md)（**第一次接触本仓先读它**） |
| 领域词汇（全站 / Web / 后端 / 跨端契约） | 根 [`CONTEXT.md`](CONTEXT.md) |
| 架构决策（编号 `ADR-0001`–`ADR-0116`；**篇数用时现测** —— `ls docs/adr/*.md \| wc -l`；`0022` / `0091` 两号各两篇） | 根 `docs/adr/` |
| docs 目录各子目录入库 / 不入库 | [`docs/README.md`](docs/README.md) |

## 工作约定（按块导航）

| 文件 | 什么时候读 |
| --- | --- |
| [`docs/agents/checks.md`](docs/agents/checks.md) | **每次提交前**：四栈四件套、只跑一个测试、文件大小闸、CI 触发模型、运行时面证据机器语义、成本量尺与降本四条 |
| [`docs/agents/release.md`](docs/agents/release.md) | push / PR / merge / 清理工作树前：分支 + PR + ruleset + squash 直发 production，证据主键与例外通道 |
| [`docs/agents/ui-conventions.md`](docs/agents/ui-conventions.md) | 改前端模板或样式前：UI 词汇、Tailwind 共存 R1–R4、不得触碰的边界 |
| [`docs/agents/CODING_STANDARDS.md`](docs/agents/CODING_STANDARDS.md) | 新增 CI 门 / 守卫 / lint 规则 / 预检硬判据前（先查「不立守护」裁定）；评审 Standards 轴 |
| [`docs/agents/comments.md`](docs/agents/comments.md) | 增删改注释前：三类判据、先例、「只减不增」棘轮 |
| [`docs/agents/multi-agent-git.md`](docs/agents/multi-agent-git.md) | 多会话 / 自动化并发操作仓库时：隔离、游离提交取证、`git add` 纪律 |
| [`docs/agents/skill-routing.md`](docs/agents/skill-routing.md) | 挑技能入口时：澄清 → `grilling` · 写 spec 拆票 → `to-spec` → `to-tickets` · 调试归因 → `diagnosing-bugs` |
| [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md) | 动票前：Issues 在 GitHub Issues，用 `deck_*` 工具或 `gh`（`deck_*` 直接调，别包进 `run_code`——120 s 硬限会先掐断它） |
| [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md) | 打 triage label 时：五 canonical role；移动端票用 `ready-for-mobile-agent` |
| [`docs/agents/domain.md`](docs/agents/domain.md) | 维护词表 / ADR 时：single-context 纪律与持久 / 临时文档分层 |
| [移动端验收门历史交接](training-app/叉车维修培训学员端跨端应用/docs/handoff-验收门-2026-09-11.md) | 查验收门来路时：移动端侧历史面，不追改 |

**要给 X 加守护 / 机检，或查某个 retro 候选到底立没立**：先查 `docs/design/` 的判据账本（例：移动端 `docs/design/20261107-兜底边口径机检判据边界裁定.md` = #2317「不立机检」）——裁定别只在票里翻，但也别建全量索引（那是第二个漂移面）。**根 `docs/design/` 只放跨侧文档**（全站 / Web / 后端 / 部署 / 跨端契约），移动端专题在移动端工程的 `docs/design/`。

## 移动端（单独一套）

移动端是 `training-app/叉车维修培训学员端跨端应用/` 的 uni-app x 工程，**自成一套**：独立 ADR 编号（`0001–0087`，与根 `ADR-0001+` 无关）、独立 `CONTEXT.md`、独立常驻执行单、独立 `docs/design/`。由 @zhengcookie 负责，其架构深化机会**不在根仓评审范围**。

- **动手先读** [`training-app/叉车维修培训学员端跨端应用/AGENTS.md`](training-app/叉车维修培训学员端跨端应用/AGENTS.md)——一个运行时面 PR 从开工到收尾的八步执行单（本文件不复述）。
- 引用移动端 ADR **必须写全路径**：根仓另有同名 `ADR-0008`，裸写会解析到错的那份。
- 移动端按需层在 `training-app/…/docs/agents/`（uvue-css / guards / dev-loop / concurrency / image-assets / path-encoding 等）。

## 建树与并发

**默认不建工作树**：常规任务在当前检出（主树）切分支干活即可，一条分支一件事、做完就删。**只有多会话并发、或需要隔离一份长期占用的检出时**才走闸门建树——`pwsh training-app/叉车维修培训学员端跨端应用/scripts/new-worktree.ps1 -Task <票号>`，**别裸用 `git worktree add`**（闸门在创建处校验参数并实测 `jest --listTests` 必须列出套件；目录名不合规会让 ③ 门**静默匹配 0 个套件**，血账 #1144）。拆树只走 `remove-worktree.ps1`，收尾一条命令 `pwsh scripts/dev-close.ps1 -Task <票号>`（有独立 worktree 时 `verdict=ok` 才算清理完；主树开发无树可清，记「不适用」即正常）。

**认树看目录名 `wt-<票号>`，身份看 worktree 里登记的分支**——别按 `feat/<票号>` 猜（[`ADR-0092`](docs/adr/ADR-0092-树身份-目录为入口与登记分支为身份.md)）。**移动端交付不用 Qoder 托管树**；宿主「本地任务的 Worktree 配置」框只填 `wt-bootstrap.ps1` 一行调用，边界见移动端 [`docs/agents/dev-loop.md`](training-app/叉车维修培训学员端跨端应用/docs/agents/dev-loop.md)「Qoder 托管 worktree 的使用边界」。

## 三条硬纪律

1. **绝不 `git add -A`**：只 add 本次改的文件；提交前 `git branch --show-current` + `git log --oneline origin/master..HEAD` 验归属。
2. **一个 PR = 一件做完且已在目标环境验过的事**：先做完验完再开 PR，不当进度容器，也不把「未命中运行时面 ⇒ 免四门」当「不需要验证」（DoD 与反例见 `docs/agents/release.md`）。
3. **验收证据只留 PR 正文一行 `跑于 <sha7>` + 门读数行原样**（A1，2026-10-29 #2100 起）：截图不作证据、验收产物**不入仓**（详见 `docs/agents/checks.md` 与移动端 `AGENTS.md`「验收门与合并纪律」）。
