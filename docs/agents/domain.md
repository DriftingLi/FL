# Domain Docs

Engineering skills 探索 codebase 时，应如何消费这个 repo 的 domain documentation。

## 词表文件名：canonical 是 `CONTEXT.md`，`GLOSSARY.md` 只是上游新名（2026-12-10 裁定）

上游 Matt 技能从 bundled `v1.3.0` 起把词表的 canonical 名改成 `GLOSSARY.md`：`setup-matt-pocock-skills` 现在把 `CONTEXT.md` / `CONTEXT-MAP.md` 当 **legacy**（提议 `git mv`），`domain-modeling` / `grill-with-docs` / `codebase-design` 正文一律按 `GLOSSARY.md` 找词表，且 `domain-modeling` 写明「没有就**懒创建**一份」。本仓现役 bundled 是 `v1.3.2`（27 个技能），所以技能正文会说 `GLOSSARY.md`。

**本仓裁定：不改名，也不新建 `GLOSSARY.md`。** 技能正文里写 `GLOSSARY.md` 的地方，一律读成 `CONTEXT.md`（同一物的别名关系，方向单一：`GLOSSARY.md` 是上游新名，`CONTEXT.md` 是本仓真源，反向不成立）。

- **禁止**在任何目录新建 `GLOSSARY.md` / `GLOSSARY-MAP.md`。跑 `/domain-modeling` 时若它提议「没有 `GLOSSARY.md` 就懒创建」，回答「已有 `CONTEXT.md`，直接改它」——否则仓里会多出第三份词表，那才是漂移源。
- **判据（每次现测）**：`git ls-files "*GLOSSARY.md"` 期望 **0 行**；`git ls-files "*CONTEXT.md"` 期望 **2 行**（根 + 移动端）。移动端那份见 `training-app/叉车维修培训学员端跨端应用/docs/agents/domain.md`，同一裁定。
- **为什么改名推迟**：`CONTEXT.md` 有 146 个入库文件在引用（`git grep -l "CONTEXT\.md" | wc -l` 现测），其中含 ADR 与历史交接文档；按 `docs/agents/multi-agent-git.md`「历史事实不跟着改」不能批量替换 ⇒ 真要改名单开一票、逐份分类，不混进别的事。
- **为什么不写进根 `AGENTS.md`**：那会进所有会话的常驻上下文，而这条只在真跑 domain 技能时才用得上；`docs/agents/domain.md` 已是这些技能的既定入口。

## Before exploring, read these

- repo 根目录的 **`CONTEXT.md`**，或
- repo 根目录的 **`CONTEXT-MAP.md`**（如果存在）— 它指向每个 context 的一个 `CONTEXT.md`。读取与当前话题相关的每个文件。
- **`docs/adr/`** — 读取与你即将处理区域相关的 ADRs。在 multi-context repos 中，也检查 `src/<context>/docs/adr/` 中的 context-scoped decisions。

如果这些文件不存在，**静默继续**。不要标记缺失；不要提前建议创建。`/domain-modeling` skill（经由 `/grill-with-docs` 和 `/improve-codebase-architecture` 调用）会在 terms 或 decisions 实际被解决时懒创建它们。

## File structure

Single-context repo（大多数 repos）：

```
/
├── CONTEXT.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

Multi-context repo（根目录存在 `CONTEXT-MAP.md`）：

```
/
├── CONTEXT-MAP.md
├── docs/adr/                          ← system-wide decisions
└── src/
    ├── ordering/
    │   ├── CONTEXT.md
    │   └── docs/adr/                  ← context-specific decisions
    └── billing/
        ├── CONTEXT.md
        └── docs/adr/
```

## 布局口径：两支词表 + 单一根级 ADR 体系（2026-10-14 确认；2026-10-18 按 #1498 校正措辞）

本 repo **不设** `CONTEXT-MAP.md`，也不是「每个 context 各带一份 `CONTEXT.md` + 各自 `docs/adr/`」的 multi-context 形态：

- **词表**：根 `CONTEXT.md`（全站 / Web / 后端 / 跨端契约）与移动端自己的 `CONTEXT.md`（`training-app/叉车维修培训学员端跨端应用/CONTEXT.md`，uni-app x 侧）**各辖一侧**，按改动所属侧取用；两份之间**未声明仲裁规则**。权威陈述以根 `AGENTS.md`「领域文件」段为准 —— 这里曾写成「只有一份 `CONTEXT.md`」，已由 #1498 校正。
- **决策**：根仓库 `docs/adr/`（`ADR-0001-…`）；移动端另有一套独立编号的 ADR（`0001-…` 起），两套编号互不相关，引用时注明「根仓库 / 移动端」。
- **本次不建**：不创建 `CONTEXT-MAP.md`，也不给子项目补建 `CONTEXT.md` —— 留到第一次真正写下词条时由 `/domain-modeling` 懒创建。

## 文档分层：持久 vs 临时（**不要删 ADR / CONTEXT.md**）

这个 repo 的文档分两层，**换任务时只清临时层**：

| 层 | 位置 | 生命周期 |
| --- | --- | --- |
| **持久**（**入库、只增不删**） | `CONTEXT.md`（领域词表）· `docs/adr/`（决策）· `docs/agents/`（工作约定） | 跨任务 / 跨会话 / 跨人；`.gitignore` 对这三者有显式例外（原文：「本地文档（不入库；**ADRs 例外：架构决策记录是核心资产，必须版本化**）」） |
| **临时**（**不入库、可随时删**） | `.scratch/`（handoff 文档、探针脚本、PR 正文草稿、日志） | 单次任务；`.gitignore` 整目录忽略 |

**过时的决策不要删，用「取代」表达**：新 ADR 在「状态 / 领域」行写明取代了哪一条（先例：`ADR-0033` 写明取代 `ADR-0032` 的「历史不持久化 sources」取舍）。删掉旧 ADR 会打断后续票对它的引用 —— 票面、契约测试与代码注释都在按编号引用 ADR。

**反例（不要做）**：任务完成后删除本轮产生的 `CONTEXT.md` / `docs/adr/` 条目来「避免上下文污染」。那不是污染源：真正的污染是**临时产物混进了持久层**，而持久层正是冷启动会话唯一必读的面（issue 评论不是）。要清的是 `.scratch/`。

## Use the glossary's vocabulary

当你的输出命名某个 domain concept 时（issue title、refactor proposal、hypothesis、test name），使用 `CONTEXT.md` 中定义的 term。不要漂移到 glossary 明确避免的 synonyms。

如果你需要的概念还不在 glossary 中，这是一个信号：要么你正在发明项目没有使用的语言（重新考虑），要么确实存在缺口（为 `/domain-modeling` 记录）。

## Flag ADR conflicts

如果你的输出与现有 ADR 矛盾，明确指出，而不是静默覆盖：

> _Contradicts ADR-0007 (event-sourced orders) — but worth reopening because…_
