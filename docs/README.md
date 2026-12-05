# docs/ 目录索引与存储规范

> 本目录混存「入库文档」与「本地协作文档」两类，按 `.gitignore` 的 `docs/*` 例外规则区分：
> **入库** = `adr/`（架构决策记录，核心资产）、`agents/`（AI/agent 工作约定，随 AGENTS.md 导航拆分入库，2026-09-09 起）、`design/`（跨侧调研与实测账本，2026-10-03 起）、本 README；
> **本地不入库** = `plans/`、`reference/`、`archive/` 及其余未列外名的文件。

## 目录结构

| 目录 | 入库 | 用途 |
| --- | --- | --- |
| `docs/adr/` | ✅ | 架构决策记录（`ADR-0001-…` ~ `ADR-0113`，112 篇；移动端另有独立 ADR 体系见 `training-app/…/docs/adr/`） |
| `docs/agents/` | ✅ | AI/agent 工作约定，由根 `AGENTS.md` 导航（issue-tracker / triage-labels / domain / security-scan / ui-conventions / checks / release / multi-agent-git / handoff-验收门） |
| `docs/README.md` | ✅ | 本索引 |
| `docs/design/` | ✅ | 调研与实测账本（如 `1445-api-contract-test-audit.md`、`1445-p4-comment-audit.md`）——**可被引用的判据来源**，不是草稿。**只放跨侧文档**（全站 / Web / 后端 / 部署 / 跨端契约）；移动端专题在移动端工程的 `docs/design/` |
| ~~`docs/verification/`~~ | ❌ | **2026-12-05 起不存在**：验收产物（截图 / 日志）不入仓，两条线（根 / 移动端）都由 `.gitignore` 显式忽略。来路：A1 形态（2026-10-29 #2100）起截图不再作验收证据、② 门 2026-11-05 整体退役（#2320），校验器不读图也不校路径 ⇒ 该目录只剩历史留档，已整目录移出仓库（旧提交里仍可取回） |
| `docs/plans/` | ❌ | 产品 / 技术方案、实施计划（当前为空；命名建议 `主题-方案.md`） |
| `docs/reference/` | ❌ | 参考资料：业务数据表、评估填报界面、代码 Wiki 等 |
| `docs/archive/` | ❌ | 已归档 / 被取代的方案（如 try-uniapp-mvp-isolated/） |

## 存储约定

1. **需版本化的约定 / 规范类文档**放 `docs/agents/`（或 ADR 形态放 `docs/adr/`），并在根 `AGENTS.md` 挂导航。
2. 新方案、改造计划放 `docs/plans/`（本地），命名 `主题-方案.md`；定稿并需要沉淀的结论升格为 ADR 或 agents 约定后入库。
3. 参考资料（xlsx / png / 题库 / Wiki 等）放 `docs/reference/`；已完结或被取代的方案移入 `docs/archive/`，不直接删除。
4. 工具目录（`.trae/`、`.workbuddy/`、`.codex/`）只保留工具自身状态，不再存放项目文档。
5. 敏感文件（密钥、私钥、证书）禁止进入 `docs/`，统一放入 `.secrets-quarantine/` 并保持不入库；生产密钥建议尽快轮换并转移到离线保管。
6. 清理时确认无用的文件先移入 `.trash/`，复查后再手动删除。
7. 保留原位的特殊文件：`.trae/docs/N1题库导入脚本/`（`backend/migrations/000001_init_baseline.up.sql` 注释引用其路径）。

## 索引

### docs/agents/（入库）

| 文件 | 内容 |
| --- | --- |
| `issue-tracker.md` | Issue 存放与使用（GitHub Issues + `gh` CLI） |
| `triage-labels.md` | 五个 canonical triage labels + **重复票处置**（不新增 label，用 `close` + 指向评论表达） |
| `domain.md` | Single-context 领域文档纪律（CONTEXT.md + ADR）+ **持久 / 临时文档分层** |
| `security-scan.md` | DeepSec（Shield）安全审计用法与已知误报 |
| `ui-conventions.md` | 前端 UI 约定（UI 词汇 / Tailwind R1-R4 / 不得触碰的边界） |
| `checks.md` | 测试与检查流程（后端 Windows/WSL 双环境、前端、部署配置、安全检测） |
| `release.md` | 发布流程（分支 + PR + ruleset 门禁 + squash 直发 production） |
| `multi-agent-git.md` | 多 Agent 并发与 git 隔离（worktree / 游离提交 / add 纪律） |
| `CODING_STANDARDS.md` | 编码规范（judgement 类）：新增守护 / 机检前先查「不立守护」裁定；只收判据、不接门禁（#2346） |
| `handoff-验收门-2026-09-11.md` | **历史交接记录**（2026-09-11）。文中门 ②（2026-11-05 退役，#2320）与 ①b（2026-10-29 退役，#2103）均已作废；保留是因为 `multi-agent-git.md`、移动端 ADR-0024 等仍按历史事实引用它，**不再作为现行判据来源** |

### docs/adr/（入库）

112 篇，文件名一律 `ADR-NNNN-主题.md`（如 `ADR-0001-验证码通道适配器seam`、`ADR-0028-打卡积分直记化与每日登录事实源迁移`）。清单与最新决策见仓库 `docs/adr/` 目录本身，不在此重复维护。
<!-- 计数基线 2026-11-27（ADR-0113 入库后）；新增 ADR 时同步这里、根 README 的两处计数，或按 `ls docs/adr/ADR-*.md | wc -l` 重算。 -->

### docs/plans/（本地，当前为空）

### docs/reference/（本地）

- CODE_WIKI.md（代码百科：架构 / 域包职责 / 数据模型 / 算法 / 运行与部署。**本地维护**，事实基线写在文件头，改代码时顺手同步）
- 叉车残值评估填报.png
- 叉车价格对照表.xlsx
- 叉车配置大全.xlsx
- 二手叉车评估表.xlsx

### docs/archive/（本地）

- try-uniapp-mvp-isolated/（uniapp MVP 试点方案：spec / tasks / checklist）
