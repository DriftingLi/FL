# 叉车维修培训学员端 — 移动端 UI 规范

> 适用范围：`training-app/叉车维修培训学员端跨端应用` 全部 `.uvue` 页面（**口径 133 份**：排除 `node_modules/` / `uni_modules/` / `unpackage/`，#1597 §7 实测；引用本数时必带口径）
> 输入来源（2026-11-25 更新，所有权与仲裁见 §0 的 ADR 行）：**设计输入来源为 Figma 只读原型**——Figma 用于**提出**视觉变更，**现行规范仍以本文件与 `uni.scss` 为准**。此前的「无外部设计稿」结论是 `2026-10-10` 的当时事实（当时「基于 Figma 设计稿 2026-09-01 版本」经 #1596 证伪：全仓无 `.fig`/`.sketch`/`.xd`，`2026-09-01` 是本文档首次提交 0c2ff1ce 的入库日而非设计稿导出日；「设计输入」仅两页粘贴截图的文字化残影，见 §12 遗留），现已作废。本规范的形态真源 = 本文 + `uni.scss` + **61 页 N×G 归属台账（`docs/design/20261125-移动端61页N×G归属台账.md`，**移动端工程**相对路径，#2834 入仓、2026-12-05 随移动端专题从根 `docs/design/` 迁入；#1595 六十页台账降为历史来路）**。
> 机检总开关：`<style>` 必须 `lang="scss"`（§1 校正块）；五硬指标见 §9。

---

## 0. 本仓 UI 文档地图（#1597 S3 裁定，#1611 落地）

> 本表登记仓内全部 UI 文档与其现行状态，是「谁是真源、谁是快照」的唯一索引。守护 `utils/uiDocDocMapContract.test.js` 断言三件事：
> ① 十二份齐全（缺行、重复行都判红）；② 每行「状态」字段以四枚举类之一开头——`现行真源` / `现行` / `实施计划` / `历史快照`（括注如（值）（产品层）（Phase 1–3 已废止）是补充说明，不参与判定）；③ 各文档 token 表与 `uni.scss` **双向一致**（文档表里每个 `$token` 在 `uni.scss` 业务段存在且值一致；`uni.scss` 业务段每个定义也在文档表登记）。
> **新增 UI 文档、变更文档状态、增删 token，必须先改本表与 `uni.scss`，让守护在同一次提交里判绿。**
>
> **上次同步的设计稿 version：`2425600668959465070`**（2026-11-25 快照）。只记版本号本身——整份元数据六字段在导出目录本地产出、**不入仓**；`version` ≠ `lastModified`，两者的比对以 `version` 为准，且只记顶层帧增删、帧 ID 与人读名称不在元数据里重复维护。

| 文档 | 定位 | 状态 |
|---|---|---|
| `docs/ui-spec.md` | 规范面（本文） | 现行真源 |
| `uni.scss` | 值面 | 现行真源（值） |
| `docs/ui-spec-implementation-plan.md` | 实施计划 + 机检口径 | 实施计划（Phase 1–3 已废止） |
| `docs/product-design.md` | 产品设计 | 现行（产品层） |
| `docs/对齐成果-AI助手底栏与专业版形态.md` | 对齐复盘 | 现行（复盘） |
| `docs/ui-design-diff-analysis.md` | 设计稿差异快照 | 历史快照 |
| `docs/adr/0076-视觉规范所有权与设计稿输入通道（2026-11-25 裁定）.md` | 视觉规范所有权与设计稿输入通道（ADR） | 现行（ADR） |
| `docs/design/20261125-移动端视觉一致性治理spec.md` | 三层治理交接 spec（层定义 / 十项审计 / 批次 / 新页准入） | 现行（交接 spec） |
| `docs/design/20261127-视觉取值裁决-28值缺口与圆角档位.md` | 28 值缺口逐条裁决 + 圆角定档依据（P3 执行真源） | 现行（裁决账本） |
| `docs/design/20261207-微信适老化跟随spec.md` | 微信字号跟随：机制 / 容错规则 / 61 页批次 / 三段验收（交接 spec 主文） | 现行（交接 spec） |
| `docs/design/20261207-微信适老化跟随spec-准入与交接.md` | 微信字号跟随：新页准入 / 不做的事 / 未验项 / 切票（交接 spec 续篇） | 现行（交接 spec） |
| `docs/design/20261215-AI面视觉基线.md` | AI 面表达层基线：页面族形态 / 业务状态 / 组件组合 / 存量裸 hex 逐值处置（#3273） | 现行（表达基线） |

---

## 1. 色彩体系

> ⚠️ **本表的变量名以 `uni.scss` 实际定义为准**（2026-09-15 校正，#979 实测）：
> 此前表里写的 `$text-secondary` / `$text-placeholder` / `$text-inverse` / `$bg-page` **在 `uni.scss` 里都不存在**
> （真实名是 `$text-color-secondary` / `$text-color-placeholder` / `$text-color-inverse` / `$bg-color`）；
> 照旧表写会**静默失效**（`<style>` 未声明 `lang="scss"` 时变量不预处理、声明被直接丢弃，页面无报错、只是颜色没生效）。
> 机检：`utils/searchContract.test.js`「引用的 `$变量` 在 `uni.scss` 里都存在」。
>
> ⚠️ **但「变量已定义」不等于「页面能用」**：`.uvue` 的 `<style>` **不写 `lang="scss"` 时整段声明被丢弃**，
> 此时连字面色值也不生效。2026-10-10 实测：60 个页面里**只有 13 个**声明了 `lang="scss"`，其余 47 页根本没资格用 token。
> ⇒ **本规范的总开关是 ADR-0035 的 T2 票（补全 `lang="scss"` 声明），不补齐则后面所有 token 收敛都是空转。**

### 1.1 主色（2026-10-10 裁定：#2979ff → #239EDD）

| Token | 色值 | 用途 |
|---|---|---|
| `$primary-color` | **`#239EDD`** | 选中态、Tab 高亮、**主色 header / 状态栏**（N01 蓝底套）——**#2509 R2 起不再直接做按钮底色**（主 CTA 改 §5.3 渐变对） |
| `$primary-tint` | `#EBF9FF` | 主色浅底（分区标题带、选中标签底、历史 chip 底）；**#2509 R2 冲突 1 改值**（原 `#ebf5ff`） |

> **换色执行口径**：`uni.scss` 只改两处——`:18` `$uni-color-primary` 与 `:81` `$primary-color`，单点生效，**禁止逐页改字面色值**；
> 页面上残留的 `#2979ff` 字面值（#1595 实测 213 处/44 页）由逐页替换执行票收敛。主色字面值**不进**机检白名单（§9）。

### 1.2 页面背景与渐变

> ⚠️ **App 平台（uvue 原生端）的 `linear-gradient` 只接受「恰好 2 个颜色值 + 不带百分比停靠位 + `to` 关键字方向」**
> （2026-09-13 真机实测，见 **#937** / ADR-0010；守护 `utils/gradientSyntaxContract.test.js`）。
> 三色写法与 `deg` 角度都会被原生端**整条丢弃**（`deg` 的失效形态是**整幅退化成两端色的中点**，不是空白）。
> SCSS 变量在 `lang="scss"` 声明下**可以**用于渐变色值（编译期展开为字面值，非运行时 CSS 变量）——
> ⚠️ **2026-10-10 纠错（#1597 C5）**：旧版此处及 §6.1 注释里「`.uvue` 不支持 CSS 变量 ⇒ 渐变只能逐处写字面色值」是**错误结论**
>（把 SCSS `$变量` 误判成了 CSS `var(--x)`），正是它造成 12 个 token 零命中。渐变一律写 token。

| Token | 色值 | 用途 |
|---|---|---|
| `$gradient-start` | `#CFE9FB` | 渐变顶部（tabBar 页面专用） |
| `$gradient-end` | `#F5F5F5` | 渐变底部（**2026-10-10 裁定 #1597 C3**：tabBar 渐变方向改 `to bottom`，终点采 `$gradient-end`）。#2509 R2 后 `#D0EBFD` 以 `$gradient-mid`（§1.7）回到登记面，但仅 web 预览可用 |
| `$bg-color` | `#F5F5F5` | 通用页面背景；**#2509 R2 冲突 4 改值**（原 `#F8F8F8`，原型填充 246 处） |
| `$bg-tint` | `#F1F6FF` | 淡蓝画布（列表/结果页：白卡浮于其上，避免整页纯白） |
| `$bg-header` | `#ffffff` | **白底页头套底色（2026-10-10 新增，N02/N03 套）**——登记进 `uni.scss` 与本节 |

### 1.3 语义色与状态浅底

| Token | 色值 | 用途 |
|---|---|---|
| `$success-color` | `#14AE50` | 成功状态；**#2509 R2 冲突 2 改值**（原 `#4cd964` 原型 0 次） |
| `$warning-color` | `#ff9900` | 警告状态 |
| `$danger-color` | `#ff3b30` | 危险操作（退出登录、删除） |
| `$success-tint` | `#ECFFF2` | 成功浅底；**#2509 R2 冲突 3 改值**（原 `#e8f5e9`，存量 17 处） |
| `$warning-tint` | `#fff3e0` | **新增**：警告浅底（存量 8 处） |
| `$danger-tint` | `#ffebee` | **新增**：危险浅底（存量 7 处，`#fff0f0` 并入） |

> `$error-color`（`uni.scss:86`）与 `$danger-color`（`:137`）同语义位，**删 `$error-color` 定义留注释占位**（#1597 Z12）。

### 1.4 文字色

| Token | 色值 | 用途 |
|---|---|---|
| `$text-color` | `#333333` | 主文字（标题、正文） |
| `$text-color-secondary` | `#666666` | 次要文字（描述、副标题、结果片段） |
| `$text-color-placeholder` | `#999999` | 辅助文字（日期、placeholder） |
| `$text-disabled` | `#cccccc` | 禁用 / 弱化文字 |
| `$text-strong` | `#000000` | 强调文字黑（标题 / 选中态文字；阅读刻度的 h1–h3 引它，#2338 裁定）；**#2509 R2 冲突 7 改值**（原 `#1a1a1a`，原型强调文字 111 处纯黑） |
| `$color-link` | `#1b6f9c` | 链接与可点文字（品牌色相的唯一消费点；白卡对比度 5.53，原 `#2979ff` 只有 3.16–3.98，#2338 裁定、#2356 落地）。**#2509 R2 冲突 6 明确不落地**（#2516 裁定）：主色 `#239EDD` 白卡仅 3.00，不足 AA 4.5:1，保留本值 |
| `$text-color-inverse` | `#ffffff` | 反色文字（深色背景上） |

### 1.5 表面与边框

| Token | 色值 | 用途 |
|---|---|---|
| `$card-bg` | `#ffffff` | 卡片背景 |
| `$border-color` | `#D9D9D9` | 分隔线、卡片边框（**内容区分隔线的唯一值**，§7 共同格）；**#2509 R2 冲突 5 改值**（原 `#e5e5e5`，原型描边 111 处） |
| `$border-color-light` | `#f0f0f0` | 更浅的分隔线（列表行内分隔；**#1596 残留裁定：`#EEEEEE` 不采，非 token**） |
| `$input-border` | `#e5e5e5` | 输入框边框 |

### 1.6 长尾色值白名单（显式内容色）

存量基线 2142 处声明位/171 种色值（#1593 口径）：裁定 1–6 收敛约 1440 处，余约 700 处属**低频内容色**（130 种、每种 ≤4 次）——
**逐值一行理由入册**（写在机检白名单文件里，注明「哪个文件为什么留」），**不按次数自动豁免**。Material 近似族（如 `#f44336`→`$danger-color`，约 135 处）收敛进既有 token，不进白名单。

**缺口值裁决（#2910）**：私有子件层 28 个缺口值（35 处）已逐条裁决为 **18 映射既有 token / 10 入本白名单 / 0 新增色 token**——立色 token 只发生在「同语义角色没有任何 token」时，色板来源（Element / Ant / Material）不构成立 token 的理由；装饰性（渐变、徽章、图标底、插画）不进 token。逐值表见 `docs/design/20261127-视觉取值裁决-28值缺口与圆角档位.md`，映射项由 P3 执行。

### 1.7 原型换血新增 Token（2026-11-13 裁定 #2509 R2 · #2516 **B0** 落地）

> 出处：`docs/design/20261125-移动端token决定清单（原型换血#2509）.md`（#2834 落档；原件在 `.scratch/figma-proto-export/TOKEN_DECISIONS.md`，`.scratch/` 不入仓）。本节原登记 27 条，#2863 删 11 条死件后余 16 条（删项与判据见 §1.8）；本表是
> `uni.scss` 业务段「原型换血 Token」段的登记面，两侧由 `utils/uiDocDocMapContract.test.js` 双向对账。

| Token | 色值 | 用途 |
|---|---|---|
| `$accent-yellow-tint` | `#FDF9E6` | 品牌黄浅底 |
| `$primary-grad-start` | `#6ECCFD` | 主 CTA 渐变起（原型 65 处/16 屏） |
| `$primary-grad-end` | `#0CA2EF` | 主 CTA 渐变止 / 实色兜底 |
| `$primary-grad-pressed-start` | `#239EDD` | 主 CTA 按下态渐变起 |
| `$primary-grad-pressed-end` | `#139DE4` | 主 CTA 按下态渐变止 |
| `$brand-grad-start` | `#239EDD` | 品牌渐变起（着陆页） |
| `$brand-grad-end` | `#14AE50` | 品牌渐变止 |
| `$gradient-mid` | `#D0EBFD` | 浅蓝中停靠（forum 页头渐变尾色；原生端仍是两停靠，仅 web 预览用中停靠） |
| `$tabbar-bg` | `#FFFFFF` | TabBar 底色 |
| `$tabbar-active` | `#239EDD` | TabBar 选中（与 pages.json 原生 tabBar 同值） |
| `$tabbar-inactive` | `#999999` | TabBar 未选中（同上） |
| `$color-price` | `#FF2424` | 价格强调红 |
| `$answer-wrong` | `#FF5A5A` | 答题错误（收敛 #DF6454） |
| `$segment-indicator` | `#239EDD` | 分段控件指示条（宽随标签文字撑开，高 4rpx，R=10） |
| `$tag-bg-neutral` | `#ECECEC` | 中性标签底 |
| `$radius-card` | `20rpx` | 卡面容圆角（区别于 `$radius-lg` 24rpx） |
| `$font-size-2xl` | `40rpx` | 标题层级 2xl（原型 h1 40rpx）；**#2863 接上**：30 处 `font-size: 40rpx` 字面量已收敛到本 token |
| `$font-size-3xl` | `48rpx` | 标题层级 3xl（原型大标题 48rpx）；**#2863 接上**：2 处 `font-size: 48rpx` 字面量已收敛到本 token |

### 1.8 已删 token 登记（#2863 死件清理）

判据是**值面有没有真实消费**：值被别处字面量在用而 token 0 引用 ⇒ **接上**（同值零视觉，见 §1.7 `$font-size-2xl/3xl` 与 §2 `$spacing-xl`）；值和语义都无消费 ⇒ **删**（原型登记过但产品没做的视觉，留着就是假契约——读表的人会以为改它能影响界面）。删前必查两件：值是否另有家、语义是否另有承接。

- `$primary-color-light`（`#5b9aff`）/ `$primary-color-dark`（`#1c9eff`）：0 引用 + 0 字面量；用途已分别被 §5.3 的主 CTA 渐变对与 pressed 对取代。
- `$accent-yellow`（`#FDE03B`）/ `$text-on-yellow`（`#271309`）：0/0；打卡格的实值是白名单 `#FFD666` / `#F6B93E`，与 #FDE03B **不等值**（接上即改视觉）。浅底档 `$accent-yellow-tint` 仍在用，保留。
- `$header-grad-start` / `$header-grad-end`（`#239EDD` / `#FFFFFF`）：页头套自 #1592 起是**实色**（§7 的 N01–N06 全实色，唯一页头件 `components/app-nav-bar/app-nav-bar.uvue`），全仓 84 处 `linear-gradient` 里没有一处页头渐变 ⇒「页头渐变被硬编码、换血漏了」不成立；接上等于新造页头视觉并波及 55 页。
- `$checkin-cell-miss` / `-past-miss` / `-inactive` / `-streak`：四态 0/0；日历实际渲染走白名单字面量（`pages/forum/check-in.uvue` 的 `#E8E8E8` / `#FFD666` / `#F6B93E`），与 token 值不等值。`$checkin-cell-miss` 的唯一消费点是打卡页开关轨色，已改挂同值的 `$border-color`（`#D9D9D9`，零视觉）。
- `$answer-correct`（`#7BD398`）：0/0；答题正确面实际走 `$success-color`（`pages/exam/components/exam-result-detail-list.uvue:117`）。

**保留的反例（不是死件）**：`$color-link`（`#1b6f9c`）经 `$md-color-link` 在 `pages/forum/components/markdown-blocks.uvue:367` 真实消费，`utils/markdownTypographyContract.test.js` 硬钉名字与色值——「没直接 grep 到」不等于死件。

---

## 2. 间距系统（8rpx 倍数）

| Token | 值 | 用途 |
|---|---|---|
| `$spacing-xs` | `8rpx` | 极小间距（图标与文字间隙）；**#3215 登记**：筛选/标签**行容器的上内距**（下内距写 `0`，见 §5.5） |
| `$spacing-sm` | `16rpx` | 小间距（标签间距、列表项间距）；**#3215 登记**：chip 与 chip 的水平间距与换行行距，落在 chip 自身 `margin`（见 §5.5） |
| `$spacing-md` | `24rpx` | 标准间距（页面边距、卡片内边距、卡片间距） |
| `$spacing-lg` | `32rpx` | 大间距（区块间距、列表水平内边距） |
| `$spacing-xl` | `48rpx` | 超大间距（页面底留白、卡内纵向大内距）；**#2863 接上**：此前 0 token 引用、只有字面量在用，48 处 `padding`/`margin` 的 `48rpx` 已收敛到本 token（同值零视觉，`scripts/audit-spacing.mjs` 的 `px()` 已登记全表） |

---

## 3. 圆角系统（#2910 定档：8 档，其中 `$radius-card` 登记在 §1.7）

> 定档判据（#2910，2026-11-27）：**一档 = 一种承载语义**，圆角值只在这张表里；色板/组件来源不构成新增档位的理由。实测存量 149 件、514 处 `border-radius` 声明（95 处已走 token、419 处仍是字面量，36 种写法），归并按下方三条规则、随 P2/P3 逐件执行，本票不改任何页面。

| Token | 值 | 用途 |
|---|---|---|
| `$radius-xs` | `4rpx` | 进度条、细线、微角（原 2/3/5/6rpx 的非半高承载） |
| `$radius-sm` | `8rpx` | Tag 标签、小 badge（原 7/8rpx） |
| `$radius-base` | `12rpx` | 图片缩略、输入框、小卡（原 10/11/12rpx；12rpx 66 处主承载） |
| `$radius-md` | `16rpx` | **卡内**子件容器：图标底、图片框、按钮底（原 14–18rpx） |
| `$radius-lg` | `24rpx` | 次按钮描边、大卡片（**#1597 C2：24rpx 为准**，旧文「32rpx」系写错 token——次按钮统一 `$radius-lg`；原 22–27rpx） |
| `$radius-xl` | `32rpx` | 大面板、对话框（原 28–32rpx 的非半高承载） |
| `$radius-pill` | `999rpx` | 胶囊按钮（主按钮、筛选按钮；**#1597 C2：999rpx 胶囊是对的**）＋**一切「半高」与「方形整圆」写法的唯一归处** |

> 第 5 档 `$radius-card`（`20rpx`，**卡面**本身：列表卡 / 内容卡 / 面板卡，#2509 R2）登记在 §1.7——文档地图要求每个 `$token` 只登记一次，故本表不重复行。`$radius-card` 与 `$radius-md` 的边界是「整卡 vs 卡内件」，不是「大 vs 小」。
> **没有「整圆」专档**：`50%` 与 `999rpx` 对宽高相等的容器几何等价，单独立档只会多一个整圆 token（`$uni-border-radius-circle` 是 uni 内建框架值、px 单位、不参加业务 token 对账）；方形头像/图标容器按规则 1 归 `$radius-pill`。

**存量字面量归并规则**（判断类，只报告不建断言；逐件由 P2/P3 执行并在真机核）：

1. **先判几何等价**：`radius ≥ 承载件高度/2`（半高写法）或宽高相等的方形件（如 40rpx on 80rpx、48rpx on 96rpx 的头像/图标容器）→ 一律归 `$radius-pill`，这类半径本就被 CSS 钳成胶囊/整圆，零视觉。实测这类写法集中在 26/28/33/36/40/44/48/50/53/54/58/999rpx 共 12 种值、103 处。
2. **不满足规则 1 的取最近档**：2/3rpx → xs，7rpx → sm，10–12rpx → base，14–18rpx → md，22–27rpx → lg，28–32rpx → xl。
3. **奇数字面量**（11/17/22/33/53rpx 等）同样先判规则 1、再按规则 2 取档，不做像素级还原。规则 1 优先于规则 2：同一字面量在不同承载件上可以落到不同档，判据是承载件本身。

> 逐值裁决、存量读数与「为什么不立新色 token」的判据见 `docs/design/20261127-视觉取值裁决-28值缺口与圆角档位.md`。

---
## 4. 字号系统

> 用户把微信字体调到最大档时的跟随规则（机制 / 不放大白名单 / 验收判据）见 `docs/design/20261207-微信适老化跟随spec.md`（#3158）；本节只定**值**，跟随规则不复制值。

| Token | 值 | 用途 |
|---|---|---|
| `$font-size-xs` | `20rpx` | 极小标注（角标、极小提示） |
| `$font-size-sm` | `24rpx` | 辅助文字（标签、日期、meta 信息） |
| `$font-size-md` | `28rpx` | 正文（列表项文字、输入框文字） |
| `$font-size-lg` | `32rpx` | 卡片标题、小标题 |
| `$font-size-xl` | `36rpx` | 页面标题（居中大标题） |

> `$font-size-xxl`（`uni.scss:128`，44rpx）**全站零消费** ⇒ **删定义留注释占位**（#1597 Z7/C4，执行票承接）。

### 4.1 阅读刻度（Markdown 正文 · #2352）

四面（课程章节 / 内容精选 / 论坛 / AI 气泡）共用的刻度，**值只有 `uni.scss` 这一处**（`$md-*` 段）；
块级渲染组件的类名与 `utils/markdownTypography.uts` 的档位令牌一一对应 —— `$md-size-<档位>` 对
`size` 令牌，`$md-space-<值>` 对 `space` 令牌（`mt-0` / `mt-16` / `mt-24` / `mt-40`，与 #2337 定的
块级 class 选择器同名）。§4 上表的全局字号阶梯**不收编**本组：30 / 26 / 34 / 40rpx 不在
20 / 24 / 28 / 32 / 36 之内，硬塞会牵动阅读面以外的百余处界面字号。

| Token | 值 | 用途 |
|---|---|---|
| `$md-color-text` | `$text-color` | 正文（30/56，#333） |
| `$md-color-heading` | `$text-strong` | 标题 h1–h3（#1a1a1a） |
| `$md-color-muted` | `$text-color-secondary` | 引用文字、列表符号（#666） |
| `$md-color-link` | `$color-link` | 正文句中链接字色（#2338 裁定、#2383 翻值：引单源 token，值 `#1b6f9c`，白卡对比度 5.53；旧值 `#2979ff` 作文字不足 AA 4.5:1） |
| `$md-color-divider` | `$border-color` | 分隔线（#e5e5e5，线宽见 `$md-divider-line`） |
| `$md-weight-heading` | `700` | 标题字重（四档一律 700） |
| `$md-size-h1` | `40rpx` | h1 字号 |
| `$md-line-h1` | `56rpx` | h1 行高 |
| `$md-size-h2` | `34rpx` | h2 字号 |
| `$md-line-h2` | `48rpx` | h2 行高 |
| `$md-size-h3` | `30rpx` | h3 字号（与正文同号是刻意的） |
| `$md-line-h3` | `56rpx` | h3 行高（#3313 松一档） |
| `$md-size-h4` | `26rpx` | h4 / h5 / h6 字号（三档同款） |
| `$md-line-h4` | `40rpx` | h4–h6 行高 |
| `$md-size-body` | `30rpx` | 正文字号 |
| `$md-line-body` | `56rpx` | 正文行高（#3313 松一档，30/56） |
| `$md-size-quote` | `30rpx` | 引用字号（与正文同号） |
| `$md-line-quote` | `56rpx` | 引用行高 |
| `$md-size-code` | `26rpx` | 代码块字号 |
| `$md-line-code` | `40rpx` | 代码块行高 |
| `$md-font-code` | `monospace` | 代码块等宽族（只写单一 `monospace`） |
| `$md-size-code-inline` | `26rpx` | 行内码字号（块内子元素，不由档位函数产出） |
| `$md-size-list-text` | `30rpx` | 列表项文字 |
| `$md-line-list-text` | `56rpx` | 列表项行高 |
| `$md-size-list-bullet` | `30rpx` | 列表符号 |
| `$md-gap-list-bullet` | `16rpx` | 符号右外边距 |
| `$md-space-0` | `0rpx` | 间距档 `mt-0`：首块（即使它是分隔线） |
| `$md-space-16` | `24rpx` | 间距档 `mt-16`：紧跟标题的块 / 分隔线自身与后继 |
| `$md-space-24` | `32rpx` | 间距档 `mt-24`：标题紧跟标题 / 其余块 |
| `$md-space-40` | `48rpx` | 间距档 `mt-40`：标题块自身 |
| `$md-space-list-item` | `20rpx` | 列表项之间（#3313：12 → 20rpx；不是四态的一档） |
| `$md-quote-bar` | `8rpx` | 引用左竖线宽（不铺底色） |
| `$md-quote-padding-left` | `24rpx` | 引用左内边距 |
| `$md-code-bg` | `$bg-color` | 代码块底（#f8f8f8） |
| `$md-code-padding` | `24rpx` | 代码块内边距 |
| `$md-code-radius` | `12rpx` | 代码块圆角 |
| `$md-code-inline-bg` | `$border-color-light` | 行内码底（#f0f0f0） |
| `$md-code-inline-radius` | `$radius-sm` | 行内码圆角（8rpx） |
| `$md-divider-line` | `1rpx` | 分隔线宽（规格按「不小于 1 物理像素」：2 倍屏上 1rpx 恰为 1 像素） |
| `$md-reply-indent` | `72rpx` | 楼层正文左缩进（与署名行对齐；**不是**阅读刻度的一档，是版式偏移，#2356） |
| `$md-table-size` | `26rpx` | 表格单元格字号（**不属阅读刻度**，值为迁移前原样；表格窄屏怎么读属地图 #2334 的 Out of scope） |
| `$md-table-line` | `40rpx` | 表格单元格行高（同上） |
| `$md-table-padding-y` | `16rpx` | 表格单元格上下内边距（同上） |
| `$md-table-padding-x` | `20rpx` | 表格单元格左右内边距（同上） |

### 4.2 MP 覆盖层 px 孪生（#3233 / #3226 §3 R4）

微信适老化覆盖层（`/* #ifdef MP-WEIXIN */` 段）的写法是 `calc(<px 基底> + 0.5 * (1rem - 16px))`（[ADR-0082](adr/0082-适老化字号跟随的落地层与三处与官方工具的刻意不同（2026-12-07 裁定）.md)），
基底必须是 px；基座（App 端兜底）仍是 §4 / §4.1 的 rpx。**一个 SCSS 变量装不下两种单位** ⇒ 每条令牌配一条 `-px` 孪生，
**值恒等于同名 rpx 令牌 ÷ 2**（375 基准下 1px = 2rpx，#3220），不改任何视觉（1rem = 16px 时与原值逐像素相等）。

两套都定义、都在本表登记：`utils/uiDocDocMapContract.test.js` 双向对账两侧条数与值，**只改一侧必红**。
消费方是 B1 机械 codemod（#3226 §4）把覆盖层的 `calc(#{$token} + …)` 站点切到 `-px` 组；本票只把令牌备好。
`$md-table-size` / `$md-table-line` **不在本组**：§4.1 已裁定它们不属阅读刻度。

| Token | 值 | 用途 |
|---|---|---|
| `$font-size-xs-px` | `10px` | 极小标注（角标、极小提示） |
| `$font-size-sm-px` | `12px` | 辅助文字（标签、日期、meta） |
| `$font-size-md-px` | `14px` | 正文（列表项、输入框） |
| `$font-size-lg-px` | `16px` | 卡片标题、小标题 |
| `$font-size-xl-px` | `18px` | 页面标题（居中大标题） |
| `$font-size-2xl-px` | `20px` | 标题层级 2xl（§1.7 `$font-size-2xl` 的孪生） |
| `$font-size-3xl-px` | `24px` | 标题层级 3xl（§1.7 `$font-size-3xl` 的孪生） |
| `$md-size-h1-px` | `20px` | h1 字号基底 |
| `$md-line-h1-px` | `28px` | h1 行高基底 |
| `$md-size-h2-px` | `17px` | h2 字号基底 |
| `$md-line-h2-px` | `24px` | h2 行高基底 |
| `$md-size-h3-px` | `15px` | h3 字号基底 |
| `$md-line-h3-px` | `28px` | h3 行高基底 |
| `$md-size-h4-px` | `13px` | h4–h6 字号基底 |
| `$md-line-h4-px` | `20px` | h4–h6 行高基底 |
| `$md-size-body-px` | `15px` | 正方字号基底 |
| `$md-line-body-px` | `28px` | 正文行高基底 |
| `$md-size-quote-px` | `15px` | 引用字号基底 |
| `$md-line-quote-px` | `28px` | 引用行高基底 |
| `$md-size-code-px` | `13px` | 代码块字号基底 |
| `$md-line-code-px` | `20px` | 代码块行高基底 |
| `$md-size-code-inline-px` | `13px` | 行内码字号基底 |
| `$md-size-list-text-px` | `15px` | 列表项文字基底 |
| `$md-line-list-text-px` | `28px` | 列表项行高基底 |
| `$md-size-list-bullet-px` | `15px` | 列表符号基底 |

---

## 5. 组件规范

### 5.0 新组件三态图准入（#2897 US13 / #2940）

> **移动端新组件进正式实现前，必须先随设计稿交齐「默认 / 选中 /（适用时）禁用或错误」三态图；未给出的状态不得以猜测补齐。** 这条是设计交付准入（判断面），不是机检门 —— 不新增 CI / pre-commit / pr-evidence 门禁（与 #2897 Out-of-Scope「不新增门」一致）。
>
> 来源：规格 #2897 用户故事 13（设计师：新组件必须带默认/选中/（适用时）禁用或错误三态图才进正式实现，so that 状态缺失不会在实现期被猜）。本条为该用户故事在移动端的唯一真源；约定入口见根 `docs/agents/ui-conventions.md`「新组件三态图（移动端）」词条。
>
> - **适用范围**：`training-app/叉车维修培训学员端跨端应用` 下新建的组件（共享件与私有子件），Web 端不受本条约束。
> - **三态的定义**：默认（未选）、选中（激活）为必备两态；禁用 / 错误按组件实际是否有该状态给图，适用时必须给，不适用时在交付说明里写明「不适用」，不得留白让实现期猜。
> - **判定**：三态图齐（含「不适用」书面说明）⇒ 允许进正式实现；缺任一必备态或适用态无图且无说明 ⇒ 设计交付不完整，退回补图，**不进入实现**。
>
> **AI 面联动（#3273）**：本条只对新组件生效、不追溯存量组件；AI 面的流式回答 / 等待回复 / 请求失败 / 限免未解锁 / 词表降级属**业务状态**，登记在 `docs/design/20261215-AI面视觉基线.md` §4，不是本条三态图；本节口径不变，值面真源仍是本文 + `uni.scss`。

### 5.1 导航栏（appNavBar）

> **2026-10-10（ADR-0035）口径**：全仓**只有一份**页头件，**禁止 fork**；差异一律用 prop 表达。
> 现状的 `components/ai-chat/ai-chat-nav.uvue`（归一为 app-nav-bar 配置 + 可选 `subtitle` prop）与页面各自手写的 nav-bar
> 都要在 ADR-0035 的 T3/T4 收口到本件。`app-nav-bar.uvue:37` 缺 `lang="scss"`（`:43/:61/:63/:69` 引用 token 全部静默失效）⇒ **补声明是骨架层首票第一步**（#1597 K2，批 0 承接）。
> 本件负责**状态栏占位与胶囊让位**（`navigationStyle: "custom"` 下避让责任 100% 在项目代码，见 ADR-0035 现状锚点表）。

- 高度：`88rpx`（**不含状态栏**；开启 `showToolbar` 时再加一行 `88rpx`，见「多动作落点」）
- 状态栏占位：由本件内部按 `useSafeArea()` 取值渲染，**页面不再自带 `<view class="status-bar">`**
- 右侧按钮区：右边界**不得越过微信胶囊左边界**（`getMenuButtonBoundingClientRect().left` − 安全间距），也不得写死魔数
- 标题：`$font-size-xl`（36rpx），font-weight **600**（#2509 R2 冲突 12：原型 51 条大标题 **0 处 700**，w500/w600 收敛为 600；阅读刻度 `$md-weight-heading` 仍 700，不随动）；**一律居中于屏幕中心**（#2761 取消一级/二级二分：返回箭头最左、标题居中、右侧胶囊，与主流 App 一致）；标题铺满标题块内容盒，过长省略，不覆盖胶囊（#2761）
- 左侧返回按钮：方向切片图 `34rpx`（非反色 `/static/icons/ai-chat/chevron-model.png`、反色 `/static/icons/profile/chevron-left-inverse.png`；#2886 把全站方向箭头统一为切片，原 `‹` 字符方案随之退役）；由共享件 `app-icon-button` 承载 ⇒ 点击区 `88rpx × 88rpx`、可见承载面 `64rpx`、按压反馈 `opacity: 0.6`（#3184）
- 右侧图标：`44rpx`
- 背景：随页头套走（§7：N01 `$primary-color` / N02–N03 `$bg-header` / N05 `transparent` 页面自垫 / N06 白名单无页头）

**胶囊让位算法**（#1592 / #2442）：测量层 `utils/system.uts` 扩 `useSafeArea()` 返回 `{ statusBarHeight, capsuleLeft, rightSlotWidth }` Ref；
小程序 `uni.getMenuButtonBoundingClientRect()` + px→rpx = `v_px × 750 / windowWidth`；App/H5 兜底 `useStatusBarHeight(44)`、H5 状态栏=0、右槽不设让位约束。
右槽**宽度内容自适应**（#2442：不再定宽，`space-between` 下本就贴右缘），右缘=胶囊左边线 − `CAPSULE_CLEARANCE_RPX`（24rpx，全站唯一常量，与 `pages/search` 共用）；
放不下**或**次要动作需与主操作分级 = 页面把该动作移出页头（**不隐藏、不换行、不压缩、不写死 80rpx 魔数**）。分级判据见「多动作落点」。
右槽内容**右对齐**，且必须显式 `flex-direction: row`：uvue 的 `<view>` 默认 flex + 竖向，漏写 row 时 `rightIcons`
多图标会竖排（#2410）。预期几何（`rightIcons` 分支、单图标）：字形右缘 = 胶囊左边线 − `36rpx`（槽右缘 24rpx +
项内边距 12rpx），字形左缘 = 胶囊左边线 − `80rpx`；相邻图标中心距 = `68rpx`（44 字形 + 两侧各 12rpx）⇒ 双图标
136rpx 放得下（典型槽宽 194rpx），三图标 204rpx 会向左压标题（#1846 同量级）。反向判据：改完图标仍停在槽**左**缘
⇒ row / `flex-end` 没生效。
页头 `paddingTop = statusBarHeight + 88rpx`（开启 `showToolbar` 时 + `88rpx`）。

**居中几何**（#2479 建立；**#2761 起全站恒用**）：两侧槽 `position: absolute` 脱流（左 `left: 24rpx` / 右 `right: 24rpx`，
包含块 `.nav-bar-body` 需 `position: relative`）⇒ 侧槽内容与胶囊让位都不参与标题块可用宽度；标题块流内 `flex: 1`，
两端**等宽**留白（用 `margin` 实现，**不是** `padding` —— `appNavBarCapsuleToolbarContract` 禁数值右向 padding），
文字中心恒 375rpx（屏宽 750），与左槽有无字形无关。
留白由 `capsuleLeft` **现算**：右缘 = 胶囊左边线 − `CAPSULE_CLEARANCE_RPX`（典型 532rpx），左缘对称 ⇒ 标题带宽约 314rpx
（≈8.7 汉字），超出走 `lines: 1` + `text-overflow: ellipsis`。**禁写死 532**：胶囊位置随机型/微信版本变，
写死会在胶囊更靠左的机型上让标题钻进胶囊矩形。
**右槽一律为空**（#2761 把 ADR-0069 决定 4 从一级页扩到全站）：侧槽脱流后右槽内容会盖在居中标题上，
`appNavBarLeftEntryContract` 扫全页判红 —— 页级动作**默认**下沉 `#toolbar`（判据例外见「多动作落点」）。
标题点击一律发 **`titleClick`**（工作台证件切换照此接线）；`#1677` 的「左槽空置时标题代发 `leftClick`」已删除。
返回箭头与标题 **中线对齐**（#2761 / #2886）：箭头已是 34rpx 切片图，字形自带上下留白，不再有字符基线的偏移
⇒ 原 `‹` 方案的 `margin-bottom: 16rpx` 补偿随字符一并退役（#3184 清账）。盒由 `app-icon-button` 撑到 88rpx 并
`justify-content: flex-start`、`left: 0` 贴屏幕左缘 ⇒ 字形中心 44rpx（改前 image 贴 24rpx 时为 41rpx，差 3rpx）；
标题块 `margin-left: 56rpx` 照旧让位。

**多动作落点**（2026-11-10 建立；**#2761 起为默认落点**——`0074` 的「唯一」表述由 #3057 改判）：页级动作**默认**走本件 `showToolbar` + `#toolbar` 的第二行 ——
该行在标题栏**之下**，胶囊矩形不进入，可吃满内容盒宽度；默认关闭 ⇒ 不传的页面零 diff。右槽既恒空（见上），收藏 / 设置 / 通知 / 保存 / 新建 / 计时器 / 跨小程序入口默认都在本行。
触发器绑业务状态（job-detail 曾用 `:show-toolbar="!hasReported"`），别写死 `true`：动作消失后会留下一条空行；**常驻**入口不受此限——不随状态出现/消失的入口写死 `true`。（原例「AI 助手页的 ⋯」已随 #2786 删除：`⋯` 与右抽屉一并退役、入口面收成左抽屉单面，本页不再有工具栏行；规则本身不变。）
行高 88rpx 但 `<text>` 自身只有文字高，可点容器需自己撑到 ≥88rpx（先例 job-detail：`.nav-action` 方块）；单图标盒宽按触摸目标取 88rpx（=44px），别再沿用 64rpx。
仍禁止页面自建第二份页头（ADR-0035）。工具栏不重复做胶囊让宽，否则可用宽度又退回右槽那一档。
**例外判据**（全文、逐页结论与已接受代价见 `docs/adr/0077-页级动作落点四条判据与收纳盒变体（2026-12-02 裁定）.md`）：四条全中（① 页级动作恰好一个；② 是内容对象维度而非页面工具；③ 是内容详情页；④ 有内容头部行承载右列）⇒ 搬进**内容头部右列**、关掉第二行工具栏；动作恰好两个且同属内容对象维度 ⇒ 收进「···」收纳盒；其余留在本行。

**例外 · 收藏落元信息行（#3025，`featured-detail`）**：该页第二行在整页里只有一颗收藏星，全宽 88rpx 蓝色空带被判为空带 ⇒ 改关 `showToolbar`（页头只剩标题行、正文自然上移 88rpx，不加补偿间距），
收藏落**元信息行右列**：`app-icon-button` 88×88 命中区不变，元信息左段 `.meta-items` 取 `flex: 1` 内部居中、右列固定 88rpx `flex-shrink: 0`（**禁**绝对定位 / 负 margin）；右槽仍为空，其余页面照旧走本行。
同票在标题下加的 `.page-summary` **左对齐**，是独立引导块、不参与标题与元信息的居中同轴（标题居中仍归 ADR-0057 决议 3 / #2357，不受影响）。

**例外 · 收藏落内容头部右列（#3057 判据，`#3058` 落地）**：页级动作恰好一个且属内容对象维度（收藏 / 点赞）⇒ 关 `showToolbar`、收藏落**内容头部行右列**（标题行或元信息行，取页面现有结构、不为统一重构卡片）；右列固定一个 `app-icon-button` 88×88 命中区、`flex-shrink: 0`，
左段取 `flex: 1` 内部保持原居中、两态字形沿用 `♥ / ♡`；课程详情（封面卡标题行 `#action` 插槽）与章节页（元信息行）按此形态，收藏随内容滚走是已接受的代价（`0077` ⑤）。

**例外 · 同层双动作走「···」收纳盒（#3057 判据，`#3059` 落地）**：页级动作恰好两个且同属内容对象维度（如职位详情收藏 + 举报）⇒ 收进共享件 `app-more-menu` 的「···」、页头仍只一行，项由页面按状态推导（已举报 ⇒ 文案「已举报」且禁用，整项不消失）；不是「恰好两个」或含页面工具 ⇒ 留在第二行工具栏。

**例外 · 商城跨小程序入口（#3114）**：商城页唯一且常驻的跨小程序入口按原型放在“商城”标题栏右侧、微信胶囊左侧，走 `#right` 槽的动态胶囊让位；入口命中区为 88rpx × 88rpx，图标居中。该入口不再开启第二行工具栏，商城内容随之上移。**仅适用于商城这一个入口**，不改变其他页面「右槽恒空、页级动作默认下沉工具栏」的规则。

### 5.2 卡片（appCard）

- 背景：`$card-bg`（#ffffff）
- 圆角：`$radius-md`（16rpx）
- 内边距：`$spacing-md`（24rpx）
- 外边距：`$spacing-md`（24rpx）
- 无阴影（卡片无明显阴影）

### 5.3 主按钮（appButton type=primary）

- 背景：`linear-gradient(to bottom, $primary-grad-start, $primary-grad-end)`（`#6ECCFD`→`#0CA2EF`），实色兜底 `background-color: $primary-grad-end` 写在渐变**之后**；按下态用 `$primary-grad-pressed-*`（`#239EDD`→`#139DE4`），**#2863 已落地**：`components/app-button/app-button.uvue` 由 `@touchstart`/`@touchend`/`@touchcancel` 切 `.app-btn--primary.app-btn--pressed`（仅 primary 档、仅未禁用时点亮）。**方向只能写 `to` 关键字，禁 `deg`** —— ADR-0010；原生端只吃两停靠（§1.2 表头）
  - **2026-11-13（#2509 R2 冲突 8）**：原「`$primary-color`→`$primary-color-light`」纯色渐变被原型推翻（主 CTA 65 处/16 屏一律新渐变对），`$primary-color` 自此不再直接做按钮底色
- 文字：`$text-color-inverse`，`$font-size-lg`，font-weight bold
- 圆角：`$radius-pill`（999rpx 胶囊形）
- 高度：`80rpx`
- 禁用态：opacity 0.5

### 5.4 次按钮（appButton type=secondary）

- 背景：`$primary-tint`（浅蓝底；**2026-11-13 #2509 R2 冲突 9** 推翻原「透明底」，出处贴片 433:347）
- 边框：**1rpx** solid `$primary-color`
- 文字：`$primary-color`，`$font-size-md`
- 圆角：`$radius-lg`（**24rpx**，§3 C2 裁定）

### 5.5 筛选标签（appChip）

- 圆角：`$radius-pill`（胶囊）
- 未选中：`$bg-color` 浅灰底 + `$text-color-secondary` 文字 + font-weight 400
- 选中：**底色不变**（仍 `$bg-color`）+ `$text-color` 深色文字 + font-weight 600 —— **2026-11-13 #2509 R2 冲突 10**：原型两态底色同为 `#F5F5F5`（807:2035 / 807:2190），主色实底反白只保留给 Tab 页签类场景
- 内边距：`16rpx 32rpx`
- 字号：`$font-size-sm`（24rpx）

> 2026-09-15（#979）改版：原「白底描边 + 浅蓝底描边」两态在真机上就是一片白，选中态几乎看不出；
> 改为「浅灰底 / 主色实底」后，色彩只落在**当前档位**上。
> **2026-11-13（#2509 R2 冲突 10）再翻案**：主色实底在筛选栏里过重，改「底色不变 + 深色加粗字」，
> 色彩改由 Tab 页签/指示条承担。

**行容器与间距（#3215，2026-12-11 裁定）**

- **行内一律用本件**：新改页面的筛选/标签行必须引 `components/app-chip`，不再自写 `.xxx-chip` 类。件本身缺的能力（两态之外的形态、触摸命中区）**另开票补件**，不在页面里绕开件自造。
- **行容器内距**：纵向 `padding: $spacing-xs 0 0`（上 `8rpx`、下 `0`），横向 `$spacing-md`（与页面边距同档）。**禁止给 chip 行写上下对称的 `$spacing-md`**——`$spacing-md` 是卡片间距档，一行胶囊套上下 24rpx 会被读成一条卡片带。现测（#3215，2026-12-11）：全仓 40 处行级容器、24 种上下组合、上下同为 24rpx 者 **0 处** ⇒ 缺的是**口径**不是执行率，故本条只立条文、不追存量。
- **chip 间距**：水平 `margin-right: $spacing-sm`；`flex-wrap: wrap` 的行必须有行距 `margin-bottom: $spacing-sm`，否则两行胶囊贴死。间距落在 **chip 自身**、不落行容器 `padding`——行容器因此只管左右边距与上内距，横向滚动区的可用宽度不受间距牵连。
- **执行口径（#3215 Q5）**：新改页面执行本条全部条目；存量 40 处自写 chip 行**不批量改**，随各自页面票逐票转绿，**不单独开治理票**（同 §5.11 长文本条口径）。**本条不挂机检**：`utils/touchTargetContract.test.js` 只钉既有三处命中区、`scripts/audit-spacing.mjs` 不判 chip 行；新增机检会把 40 处存量一次性判红，与「不单独开治理票」直接冲突。

### 5.6 Tab 栏（appTabs）

- underline 风格：文字下方**高度 4rpx** 指示条（`$segment-indicator`，R=10），**宽度随标签文字撑开**——几何写法是「文字 + 线的列容器（`flex-direction: column; align-items: center`），线在其内 `width: 100%`」，不是写死的 rpx 短条；选中文字 `$text-color` + w500、未选 `$text-color-secondary` —— **2026-11-13 #2509 R2 冲突 11**（原型 322:9139：选中文字 #333333 16px w500 + 蓝指示条 20×4px R=10）；**2026-11-25 #2827 改宽度口径**：原型那 20px 是固定宽示意，真机按文字宽度对齐更好读（严格等宽，不设上限、不按字数分段）；同一几何规则**同时适用于两类**蓝线：Tab 选中指示条 + 板块标题装饰线（新闻资讯 / 每日任务 / 热门考证）；线高仍按三档现状（4 / 6 / 8rpx），本口径不统一线高。**2026-11-26 #2906 补实现前提**：「线 width:100%」只有在**列容器自己贴文字宽**时才等于文字宽；容器被父级 stretch 撑满时（缺 `align-self: flex-start`），100% 会解析成区块全宽 —— 热门考证正是这样把线拉满整行。左对齐的板块标题把 `align-items` 写 `flex-start`、列容器补 `align-self: flex-start`，线宽仍跟文字。
- pill 风格：胶囊标签（同 appChip 选中态）
- 字号：`$font-size-md`（28rpx）
- 未选中：`$text-color-secondary`
- 选中：`$primary-color` + font-weight 600

### 5.7 列表项（appListItem）

- 高度：`~96rpx`
- 左侧：标签文字 `$font-size-md` `$text-color`
- 右侧：值文字 `$font-size-sm` `$text-color-placeholder` + 箭头 `›`（**2026-10-10 改**：原 `$text-placeholder` 在 `uni.scss` 不存在，静默失效）
- 分隔线：底部 1rpx `$border-color`
- 危险项：文字 `$danger-color`

### 5.8 空状态（appEmptyState）

- 居中显示
- 图标：emoji `80rpx`
- 文字：`$font-size-md` `$text-color-placeholder`（**同 5.7 改**）
- 操作按钮：可选，样式同 appButton

### 5.9 角标（appBadge）

- 背景：`$danger-color`
- 文字：`$text-color-inverse`，`$font-size-xs`（**同 5.7 改**：原 `$text-inverse` 不存在）
- 最小宽度：`32rpx`，高度 `32rpx`
- 圆角：`$radius-pill`

### 5.10 伪类禁令

`.uvue` 原生端**不支持 CSS 伪类**（§9 机检口径）。原唯一存量 `pages/courses/course-detail.uvue` 的 `.action-btn:active`
已按 #1593 裁定改为 `@touchstart`/`@touchend` 切 `pressed` class（`:50` `action-btn-pressed`）；共享件 `app-button` 同法
在 #2863 落地（§5.3）。新增按压态一律走这条，别再写 `:active`。

### 5.11 触摸目标与长文本截断（#2445）

**触摸目标**：可点元素命中区 ≥ **88rpx × 88rpx**（44px）。视觉件可以更小，用外层 hit 盒撑开——先例
`pages/forum/forum.uvue` 的 `.create-pill-hit`（88rpx 盒 / 56rpx 胶囊）、`pages/jobs/job-list.uvue` 的
`.tab-avatar-btn`（88rpx 盒 / 56rpx 头像）。**别把视觉件本身拉大来凑**，那会改掉既有形态。

命中盒也可以是不参与布局的绝对定位兄弟节点（视觉件与行高都不变）——票 2782 的
`pages/forum/forum-detail.uvue` `.title-more-hit`（88rpx 盒 / 48rpx 视觉盒）即此形态：视觉盒只有
`32rpx × line-height 1.5 = 48rpx`，靠命中盒上移居中撑到 88rpx，故触发按钮底边仍是 `statusBar + 168rpx`。

**筛选/标签行同样适用**（#3215 Q4）：`app-chip` 的视觉高只有 §5.5 那点内距加字号（上下 `16rpx` + `$font-size-sm` 24rpx ≈ 56rpx），不足 88rpx ⇒ 命中区由**外层 hit 盒**承担：包裹节点 `min-height: 88rpx` + 垂直居中，`@click` 挂命中盒。**别把 chip 内距拉大来凑**——那会改掉 §5.5 的胶囊形态与行高；命中区与视觉件分离是本节一贯口径。

**长文本截断**：固定高度容器里的文本必须显式截断，不许靠「内容一般不会太长」兜底。
单行用 `lines: 1` + `text-overflow: ellipsis`；多行用 `lines: N`（N 按容器高度算，别写 `lines: 0`）。
新改页面执行本条；存量页逐票转绿，不单独开治理票。

---

## 6. 页面结构模板

### 6.1 tabBar 页面（带渐变背景）

```html
<template>
  <view class="container" :style="{ height: windowHeight + 'px' }">
    <appNavBar title="页面标题" />
    <scroll-view class="content-scroll" scroll-y>
      <!-- 内容 -->
    </scroll-view>
  </view>
</template>

<style lang="scss">
.container {
  flex: 1;
  /* App 平台只支持 2 个颜色值、无百分比停靠、方向只写 to 关键字（见 §1.2 注）；
     渐变色值走 token（SCSS 编译期展开），deg 与 CSS var(--x) 均不可用 */
  background: linear-gradient(to bottom, $gradient-start, $gradient-end);
  background-color: $gradient-end;
  flex-direction: column;
}
.content-scroll { flex: 1; }
</style>
```

> ⚠️ `<style>` **必须**写 `lang="scss"`：不写时变量不预处理、整段声明被直接丢弃且**无报错**（§1 顶部校正块）。
> 状态栏占位已内化进 `appNavBar`（ADR-0035），**页面不再自带 `.status-bar`**；`.status-bar` 只存在于页头件内部且**底色随套走**（§7）。

### 6.2 普通页面（白色/灰色背景）

```html
<template>
  <view class="container" :style="{ height: windowHeight + 'px' }">
    <appNavBar title="页面标题" />
    <scroll-view class="content-scroll" scroll-y>
      <!-- 内容 -->
    </scroll-view>
  </view>
</template>

<style lang="scss">
.container {
  flex: 1;
  background-color: $bg-color;
  flex-direction: column;
}
.content-scroll { flex: 1; }
</style>
```

---

## 7. 页头层（N 套）与骨架层（G 套）

> **双层套**（#1592 决议）：页头层 N 套扛**强机检**（唯一页头件 `app-nav-bar`，差异用 prop 表达，fork 即违规 ADR-0035）；
> 骨架层 G 套只锁**成员清单 + 内容区 token 弱约束**，不锁布局。
> N 轴归一化自 24 个页头签名簇（S01–S24，#1595），现实目标 = 20 簇归一 4 套 + 36 页 props 差异。

### 7.1 页头层 N 套

| 套 | 定义 | 底色 | 成员数（**61 页实测口径**，2026-11-25 #2834；逐页见 `docs/design/20261125-移动端61页N×G归属台账.md`） |
|---|---|---|---|
| N01 | 蓝底页头 | `$primary-color`（状态栏同色） | 17 |
| N02 | 白底页头 | `$bg-header`（#ffffff） | 12 |
| N03 | 白底带分隔线 | `$bg-header` + border-bottom 1rpx `$border-color-light` | 20 |
| N04 | —— | **已并入 N03**（编号留洞不重排） | — |
| N05 | 透明页头 | `transparent`，页面自垫背景 | 7 |
| N06 | 无页头白名单 | 页面自绘（含自垫状态栏、走 token） | 5：`index` / `login` / `register` / `forgot-password` / `search`（#2757 下线 `profile-setup` 后由 6 页收窄） |

`.status-bar` 底色三派随套走：N01=`$primary-color`，N02/N03=`$bg-header`，N05=`transparent`，N06 页面自垫走 token。
`register` / `forgot-password` 维持系统导航不动作（页面内自设 `navigationStyle` 无 API 支撑，`pages.json` 禁改——ADR-0035 问 9）。

### 7.2 骨架层 G 套（内容区成员清单 + token 弱约束）

| 套 | 成员数（**61 页实测口径**，2026-11-25 #2834） | 代表页 |
|---|---|---|
| G1 | 3 | mock-exam、forum-detail、practice-do（`ai-feature` 随 #2593 并入 `ai-assistant` 的页内 scope） |
| G2 | 5 | tabBar 五页 |
| G3 | 23 | 通用列表页（my-forum 移出后） |
| G4 | 10 | 普通详情页（单一对象分区，无条目数组） |
| G5 | 10 | 表单页族（≥1 input/textarea + 主按钮） |
| G6 | 5 | —— |
| G7 | 3 | —— |
| G8 | 1 | 日历页 `check-in`（§6.8 形态：日历网格 + 打卡态，成员唯一） |
| G9 | 1 | 组合壳 `practice`（§6.9 形态：多区组合壳，成员唯一） |

**共同格**（所有 N×G 组合）：页头件 88rpx + padding 统一 `0 $spacing-md`；标题 `$font-size-xl` bold；
左返回箭头 34rpx 切片图（#2886），经共享 `app-icon-button` 取 88rpx × 88rpx 点击区（#3184）；其他左图标与右图标 44rpx；内容区卡片 `$radius-md` + `$spacing-md`、无阴影；分隔线 `$border-color`。

### 7.3 N×G 全表真源与逐页验收

**全表（61 页 × N×G 归属）真源 = `docs/design/20261125-移动端61页N×G归属台账.md`**（#2834 入仓，2026-11-25 实测重建；页面清单以 `pages.json` 路由为权威面，含逐页 N/G 归属、共享件引用面与行数）。本文不复制表格，只留指针（防两处漂移——这正是 #2829 Q6 裁定的形态）。
#1595 的六十页台账（GitHub issue 长评论，含 Δ1–Δ13 差条目代号）**降为历史来路**：它是 2026-10 的 60 页口径，未扣已删 `my-forum`、已下线 `profile-setup`，也没有 #1942/#2461/#2518 新增的 4 页；差集与 G 轴不可机械重判的理由写在台账 §4、§5。
逐页验收判据 = 「页头归 N 套样式 + 骨架成员清单命中 G 套 + §9 机检五硬指标全绿」。
**验收方式 = 抽样取证 + 机检**（2026-10-10 裁定，非逐页人工）：每 PR 抽样 10 页真机截图（名单见 §11 批注）+ 全量机检行。
**14 页已判不可批量**（#1595）：check-in(G8)、practice(G9)、mall 双列、help-center 手风琴、task-center 双分区、notebook 行内编辑、chapter-view 二级导航、personal-activity 分段 feed、personal-info（11 input + 3 弹层）、custom-models CRUD、ai-settings switch 混排、resume-attach 卡片选择、choose-cert 三段、`profile-setup` 选证+表单（#2757 已下线，保留条目为历史）—— 这些页只归套、不做「三件套 −14 行」类批量替换。

---

## 8. 功能空洞生死裁定（#1594，执行随页 PR 同票收）

| # | 对象 | 裁定 | 承接 |
|---|---|---|---|
| ① | `my-forum` | **判死删页**（孤儿页，被 personal-activity 四主 tab 覆盖） | **独立票**（动 pages.json + 4 套契约测试 + `utils/modules.js:316`；60→59 页） |
| ② | `exam-info` | **判生留**（dashboard-menu-grid.uvue:31 四宫格 + materialsPageContract.test.js:39 双入口证伪「零入口」） | 本轮按 N02+G3 收口；mock 改真**独立内容票** |
| ③ | `check-in` 去 mock | **判死 mock**（api/checkin.uts 真实在产；loadMockCalendar:212-240 整条清除、失败显式报错、静默失败 :285-287 补提示） | 随该页 PR |
| ④ | `settings` 清缓存 | **判生解注释**（settings.uvue:43；onClearCache :154-187 完整含 refresh_token 保全 :165-179） | 随该页 PR（N03+G5） |
| ⑤ | `dashboard` 筛选 | **判生改接后端 filter**（单轴「全部/热门/精品」→ getCourseListApi filter（api/course.uts:308）；loadHotCourses 加 filter 参数；直播/录播轴、免费/付费轴删——无 content_type 维度） | 随该页 PR（N05+G2） |
| ⑥ | `practice` past_paper | **维持占位**（诚实占位 :49-52） | **独立产品票**；题库池源标记口径 api/practice.uts:198-199 |

---

## 9. 机检（五硬指标）

扫描对象：`pages/**` + `components/**` + `App.uvue`（排除 `node_modules/` / `uni_modules/` / `unpackage/` / `.ci-verify/`）。
hex 匹配口径：`<style>` 块**声明位** hex（3 位归一 6 位）；不匹配模板/注释/`$变量`；违规 = 声明位 hex ∉（token 值集合 ∪ §1.6 白名单）；**主色字面值不豁免**。

| # | 硬指标 | 口径 |
|---|---|---|
| 1 | **裸 hex = 0** | 声明位 hex 全部走 token 或白名单；无豁免 |
| 2 | **`lang="scss"` 100%** | 全部 `<style>` 声明；无豁免 |
| 3 | **手写 `.status-bar` = 0 且页头件引用 100%** | 页头唯一件 `app-nav-bar`；豁免名单 = N06 五页 |
| 4 | **`app-*` 引用 100%** | 对应交互一律走现役共享件（§10；#2912 清零引用件后 `app-*` 由八件收为 **五件**）；渐进转绿（先断言页头件自身，新页必须走共享件，旧页逐票转绿） |
| 5 | **主色背景走 token** | 背景=主色处禁字面值 |

**层适用性（交接 spec §2）**：五硬指标是**页面层**口径，对三层不是同一张表——指标 1（裸 hex）/ 2（`lang="scss"`）对 L1 token 值面、L2 共享件、L3 页面层都适用（扫描对象已含 `components/**`）；指标 3（手写 `.status-bar` + 页头件引用）/ 4（`app-*` 引用）只对 L3 页面层成立；指标 5（主色背景走 token）对三层都成立（L2 取更严口径：主色字面值一律为 0）。L2 共享件自身的三条值面判据、L3 私有子件的棘轮口径与「新增即合规」，见 `docs/design/20261125-移动端视觉一致性治理spec.md` §2，本节不复制。

**AI 面联动（#3273）**：AI 面 3 页 + 12 组件**已在本节扫描面内**（入口页 `batch5UiContract` / `batch6UiContract` / `learnerUiContract`；共享组件 `sharedComponentUiContract` + `sharedComponentUiBaseline.json` 双向棘轮），不新增门；L2 不判引用率；值面真源仍是本文 + `uni.scss`，AI 面形态 / 状态只写在 `docs/design/20261215-AI面视觉基线.md`。

反向机检 + 渐进：机检先断言共享件自身合规，存量页逐票转绿；N 套即白名单结构基础。

---

## 10. 文件约定

- UI 规范文档：`docs/ui-spec.md`（本文件）
- Token 定义：`uni.scss`（**唯一真源**；收编清单见 §1 各裁定注：改 :18/:81、删 :86/:128、增 `$bg-header` + 3 tint）
- 全局样式：`App.uvue` 中的 `<style>` 块
- 共享组件：`components/app-*/` 目录 —— ADR-0035「八件扶正」的**现役面是五件**（`app-button` / `app-chip` / `app-empty-state` / `app-nav-bar` / `app-tabs`）；`app-badge` / `app-card` / `app-list-item` 三件 0 引用、且不含视觉一致性信息，已按 `docs/design/20261125-共享件层判据.md` 裁定 A（#2897）随 #2912 删除。仍限「分段类组件不入库」，`app-nav-bar` 不受限
- 实施计划：`docs/ui-spec-implementation-plan.md`
- 台账/对比类文档：`docs/choose-cert-diff.md`、`docs/ui-design-diff-analysis.md` 为**历史快照**（各自文首取代块），不作为形态依据

**当前兑现度（2026-11-27 实测，#2912）**：页级引用面 = `app-nav-bar` **55 页** / `app-empty-state` 5 / `app-icon-button` 5 / `app-tabs` 2 / `app-button` 1 / `app-chip` 1（`pages/search`，模板里写作 `<AppChip>`）/ `app-level-badge` 1（`pages/profile/components/profile-user-row.uvue`）。`app-nav-bar` 已从 0 推向 55/61 页头，ADR-0035 T4 的页头件兑现基本完成；T5 的卡/列表/徽章族仍未起动。原 0 引用四件里，`app-badge` / `app-card` / `app-list-item` 已随 **#2912** 删除（裁定 A：只包 padding/margin/radius + slot、不含视觉一致性信息），`app-level-badge` 因有真实消费方保留 ⇒ 现役 `app-*` 五件**均有页级引用、零死件**。现存共享件已**不带** `$text-inverse` / `$text-secondary` / `$text-placeholder` 短名（#2912 实测，`utils/globalComponentsContract.test.js` C 段守）。

`components/common` 两死件（`platform-nav-bar.uvue` 165 行、`page-container.uvue` 89 行 tabBarHeight 恒假）**直接删除**，非新决策（ADR-0035:69）；连带 `CONTEXT.md:143` 词条改过去时 —— **随批 0 骨架层首票**。

---

## 11. 推进批次（P0–P3 层口径，#2830 裁定）

批次号必须同时回答「属于哪层」与「做完算什么」。旧口径按页面集合切，必然一票混主题——32 页欠账正是这么产生的。唯一口径按**层**切：

| 批次 | 层 | 只准动 | 验收 |
|---|---|---|---|
| **P0 规划层** | 判据与条文 | 只写判据与条文，不改页面、不改 token 值 | spec 合并、可机读、无代码改动 |
| **P1 机制层** | token 值面 + 共享件 | `uni.scss` 149 token、`components/` 27 件、`audit:ui`、N×G 台账；只动色值与判据 | token 表定稿、共享件引用面登记、`audit:ui` 只读可跑、台账唯一真源 |
| **P2 页面入口件层** | `pages/*/*.uvue` 61 个 | 只动色值 + 接共享件，**禁止改布局/结构** | 该批入口件裸 hex 归零、§9 五指标自身合规、抽样真机已看 |
| **P3 私有子件与结构层** | `pages/*/components/` 60 份 + 页面族布局/结构 + 新页准入 | 色值 + 布局/结构都归这层；**布局改动只准在此层** | 私有子件裸 hex 归零、结构改动附真机证据 |

**拆票三问**（不新增 CI 门）：① 本票文件属哪层？② 动的是色值 / 布局 / 结构（一批只准一类）？③ 跨层或跨类了吗（跨了就拆票）？

**每批真机抽样 10 页**（规则不变）：search/search、practice/practice、forum/check-in、forum/forum、courses/course-detail、ai-assistant/ai-assistant、recruiter/home、profile/personal-activity、mall/mall、practice/practice-do。

**32 页欠账（#1864 OPEN）**：按**文件层**拆——入口件进 P2、私有子件进 P3，同页可各出半票；验证跟票走，不单独开验证票。N06 五页（index/login/register/forgot-password/search）豁免的是**页头件引用**，不豁免真机看过。#1864 的三角色（发版决策记录 / 产物归档主键 `docs/verification/device/1864/` / 人签汇总）全保留；其 4 个 `dirMissing` 缺口（`pages_index_index`、`ai-assistant/ai-feature`、`jobs/job-detail`、`recruiter/resume-detail`）是 #1864 自己的活，不并进 P2/P3。

**独立票清单**：my-forum 删除票 · exam-info mock 改真内容票 · past_paper 产品票 · uiDocDocMapContract 守护票（**已开 #1611**，2026-10-10：`utils/uiDocDocMapContract.test.js` 断言文档地图份数（今 8 份）+ 状态枚举 + 文档 token 表↔uni.scss 一致性，§0 表即其判据面）。

> 旧编号（#1594 批 0–6、#2508 B0–B8）→ P 编号完整对照见交接 spec 附录 A；**旧号只作历史，不得作为新票的批次字段**。

---

## 12. 行数预算与遗留决策

**600 行预算（#1598 口径）**：
- 执法口径 = `utils/contractHarness.js` 的 `fileLines`（`readText(f).split('\n').length` 总行数；CRLF 由 `utils/utsHarness.js:165` normalizeEol 归一）。
- **单向门**：不得新增 >600 行文件。**存量超限是观测项不作门**：触及哪份就在该 PR 贴 `fileLines` 前后对比。双向门与「拆文件另开票」冲突且必假红，不采。
- 存量超 600（全树 9 份，2026-10-10 实测）：`.uvue` 5 份（ai-assistant 839、recruiter/resume-detail 731、search 702、ai-settings 621、points/task-center 617；`ai-feature` 629 随 #2593 退役）+ `.uts` 3 份（api/recruit.uts 778、api/request.uts 712、api/aiAssistant.uts 667）。骨架层对其中 5/6 份是减行（净 −35..−40），唯一增：ai-assistant.uvue 净 0..+3（839→842）。

**App 端影响面**（2026-10-10 裁定）：本规范只管**小程序端**；`.uvue` 两端共用 ⇒ **显式承认连带**（App 端样式随改随走），不设 App 端验证门，验证留给 App 轮。

**遗留决策清单**（不阻塞本规范生效）：
1. ~~#1597 §8 三问待维护者~~ **已收口（2026-10-10）**：C4 `$font-size-xxl` 删定义、C3 模板顺手改 SCSS token 已随 #1603 落地（`uni.scss:134` 占位、§6.1 渐变 token 化）；S3 守护已开票 #1611（§0 表即判据面）。
2. ~~#1596 仓外 Figma 存在性三选一（无 / 有但未入库 / 有且将入库）~~ **已收口（2026-11-25，ADR 0076）**：有，只读原型一份，作变更提议源，导出物本地产出、不入仓；现存两份残影文档已降级历史快照（§0 地图）。
3. `docs/adr/0035-*.md` 本身未入库（git `??`），**单独提票入库**。
4. ~~uiDocDocMapContract 守护票是否开~~ **已收口（2026-10-10）**：票 #1611，§0 表与守护同 PR 落地。
