# 按改动类型选检查（移动端）

> 这是**本地选检查的路线图**，不是新门禁。合并与发版判据仍看移动端 [`AGENTS.md`](../../AGENTS.md) 八步执行单与 [`training-app/叉车维修培训学员端跨端应用/docs/adr/0008-移动端验收门与证据.md`](../adr/0008-移动端验收门与证据.md)、[`training-app/叉车维修培训学员端跨端应用/docs/adr/0043-真机门降级常态化与发版冒烟（2026-10-23 裁定）.md`](../adr/0043-真机门降级常态化与发版冒烟（2026-10-23 裁定）.md)。命令与脚本是执行口径；门读数原样进 PR。

## 先看改了什么

| 改动类型 | 本地先做什么 | 不能拿什么替代 |
| --- | --- | --- |
| 运行时代码（`.uvue` / `.uts` 等） | 改代码时按需 `npm run hx:compile-only` 拿编译期诊断；做完跑 `npm run test:unit:changed`（接线全量 + 行为受影响子集）；再 `npm run build:kotlin-all`；命中三份 json / 新增页 / 模块手术再加 `npm run build:compile`（先清缓存） | 只跑单测或只编译都不能证明目标端行为对 |
| 页面模板 / 样式 / 视觉 / 交互状态 | 同上一行的编译与测试；**PR 前在目标运行端看真实页面**：显示类看页面，交互类必须实操；做不了才写 `页面观测：BLOCKED（原因）` | 编译成功、截图、仿真机或单测不能替代目标端页面观测；页面观测也不是自动门禁 |
| 纯逻辑 / 规则（`.uts` 工具函数、校验、状态归约） | 受影响行为子集必须真跑到，防止选错 config 变成 0 套件；按改动面补编译/构建 | 全量 CI 绿不能替本地受影响的测试；`planned=0` 不是绿 |
| 三份 json / 新增页 / 模块手术 | 第 4 步的 `build:compile` 全量编译；清缓存后再取读数；按需补 `test:unit:changed` 与 `build:mp-weixin-buildonly` | 增量 `build:kotlin-all` 退出码 0 不代表全量产物是新的 |
| 小程序构建 / 资源配置 / 图片与 `static/` | 需要时 `npm run build:mp-weixin-buildonly` 拿 `mainBytes=`；动图前读 [`image-assets.md`](image-assets.md)「动图前必读」；全包看 `node scripts/mp-asset-bytes.mjs` 的 `ALL_PACKAGES bytes=` | buildonly 是可选诊断，不是门、不产截图、不替代真机；单包 `mainBytes=` 不等于 200 K 合计线达标 |
| 设备能力 / 平台兼容（指纹、运行时权限、真机上传、厂商 ROM、条件编译） | 目标真机实跑；发版前按 [`training-app/叉车维修培训学员端跨端应用/docs/adr/0043-真机门降级常态化与发版冒烟（2026-10-23 裁定）.md`](../adr/0043-真机门降级常态化与发版冒烟（2026-10-23 裁定）.md)「发版冒烟固定人工场景清单」全做 | 仿真机抓不到生物识别、权限弹窗、厂商 ROM、真机上传；网页端或其他平台不能替代目标端；PR 不要求能力面人签 |
| 纯文档 / 测试 / 脚本 / CI 配置（不动运行时面） | 跑与改动接线相关的测试；文档分层改动至少跑 [`agentsLayeringContract.test.js`](../../utils/agentsLayeringContract.test.js)、[`hxRunContract.test.js`](../../utils/hxRunContract.test.js)、[`agentsResidentBudget.test.js`](../../utils/agentsResidentBudget.test.js)；纯文案至少查链接与引用 | 不触发页面观测 / Kotlin 构建不等于免验证；不伪造门读数；非运行时面 PR 可自行合并，例外通道仍由人合 |

## CI 实际会做什么

- 变更检测把 `training-app/**` 或 `.github/workflows/**` 标为 `mobile=true`；`mobile-test` 随之跑全量两腿：`jest.config.unit.js`（接线）×2 分片 + `jest.config.behavior.js`（行为）×4 分片，再由 `ci-summary` 汇总。真相在 [`.github/workflows/ci.yml`](../../../../.github/workflows/ci.yml) 的 `mobile-test`。
- CI 不按上表逐项选跑，也不会因为「只改了 md」而跳过 `mobile-test`。上表只用于本地施工与取证；`ci-summary` 才是合并必检读数。
- 全量 `test:unit:gate` 本机不跑，读数引 CI；本地入口是 `test:unit:changed`。`style:loop` 本机未验证，不作默认。编译、页面观测、真机实测三者不能互替；按需读 [`dev-loop.md`](dev-loop.md)「三层节奏与两个入口」。
