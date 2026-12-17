# 移动端代码规范（按需全文）

写 `.uvue` / `.uts`、改导出符号、动定时器或准备提交时读本文。样式硬约束见 [`uvue-css.md`](uvue-css.md)「四条红线」；图片与 `static/` 见 [`image-assets.md`](image-assets.md)「动图前必读」。本文自 ADR-0087 承接原常驻层「代码规范」「注意事项」两节。

## 写代码时

- 文件 kebab-case、组件 PascalCase；导入顺序 `@vue/*` → uni-app API → 第三方 → 本地。
- `v-for` 必须带 `key`、**避免用 `index`**（[`ADR-0025`](../adr/0025-论坛正文格式与输入区形态.md)）。
- props / emit 优先，跨层才上 provide / inject 或 Pinia；**页面壳层零自持状态**——`ref` / `reactive` / `computed` 落进 `composables/` 并进显式结果类型，页面只解构消费（契约测试按页机检）。
- 平台差异走 `#ifdef`；样式用 rpx、触摸目标 ≥44×44。
- api 层**禁裸打印整段 response**，走 `api/request.uts` 的 `sanitizeForLog`。
- 定时器挂 uni-app 生命周期，别裸用 `setTimeout`/`setInterval`。

## 改动与提交

- 一次改动一个 commit；改动后补测试、跑过再回话。**改导出符号（常量 / 函数改名）= 同批改钉名断言**——契约测试钉死名字与字面量，只改实现必红；hint 常量同步 [`ui-hints.md`](ui-hints.md) 登记行。
- 视觉主题提交粒度、HBuilderX 步骤后的 `git status` 回写检查：见 [`dev-loop.md`](dev-loop.md)「三层节奏与两个入口」。
- 一件票一个会话，冷启动只读票 + 对应 ADR；新决策回写 ADR 再关票。写 ADR 守中文文件名 + 固定六段 + ≤25 行，见 [`docs/refactor-decisions.md`](../refactor-decisions.md)。
- 多会话并发、建树与收尾见 [`concurrency.md`](concurrency.md)「并发六条」；按改动类型选检查见 [`check-routing.md`](check-routing.md)。
