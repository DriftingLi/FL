# 开 resizable 后自定义导航栏失效面（2026-12-10 调研）

> 只查事实、只挂一手来源；**不含实施建议**。判的是：开 `resizable: true` 后自定义导航栏**在哪些端失效**、能否按端或按页分叉。
> 仓内锚点（现测）：`pages.json` 61 页中 **59 页** `navigationStyle: "custom"`（例外仅 `pages/register/register`、`pages/forgot-password/forgot-password`；`globalStyle` 无该键）；`manifest.json` 的 `mp-weixin` 已在**工作区**加 `"resizable": true`（`git status` = `M`，未提交）。

## 0 结论速览

| # | 问题 | 结论 | 出处 |
| --- | --- | --- | --- |
| 1 | 官方原话的射程 | **只 PC**：禁区主语是「PC 的大屏小程序」，同批公告明写「手机端所有小程序均不受影响」 | ①② |
| 2 | 手机端会不会也退原生 | **不会** | ② |
| 3 | 能否运行时切 `navigationStyle` | **不能**：导航栏 API 只有 5 个、page-meta 只改颜色/标题/loading | ⑦⑧（强推断） |
| 4 | 配置粒度 | 全局 `app.json` 的 `window` 可被**页面 `.json`** 覆盖 ⇒ 可按页分叉；**无按端分叉的字段** | ④⑤ |
| 5 | PC 原生导航显示什么 | 系统导航栏（含返回键、胶囊内含最大化/最小化）＋顶部拖拽区，拖拽区**语义借用「状态栏高度」** | ②（细节为推断） |
| 6 | 它的高度 | **未找到一手数值**；官方只说大屏适配后 Navigation Bar / Tab Bar「高度保持不变」 | ⑨ |
| 7 | 与现有自绘顶部是否叠加 | **推断会叠加（双导航）**：大屏下 custom 被忽略＝框架画原生栏，页面里自绘那截仍在 | ①②（推断） |
| 8 | `frameset` 能否替代 | **不能**：必须同时 `resizable: true`，继承同一约束 | ⑥ |
| 9 | `displayMode` 能否替代 | **不能**：微信 `app.json` 字段表**无此键**；uni 侧只写「小程序显示模式」 | ④⑩ |
| 10 | 官方折中建议 | **未找到**（无「部分页面改原生」「双导航」类说法） | ①②⑥⑨ |

## 1 官方原话与射程（逐字）

**① PC 小程序接入指南 §2.1**（`framework/pc/`）是全文唯一提到导航栏的一处，原文：

> 因 PC 端交互需要有拖拽区域等原因，**PC 的大屏小程序不支持自定义导航栏**。在未适配大屏的小程序上，小程序新支持了自定义导航栏能力，可参考：[电脑端小程序导航栏优化生效]

**② 该链接指向微信团队公告「电脑端小程序导航栏优化生效」（2024-12-16）**，三句原文把射程焊死：

> 如开发者开启了自定义导航栏，就不会展示系统导航栏；如未开启自定义导航栏，仍然会展示系统导航栏。[…] Windows 版本基础库在 3.6.1 或以上时直接生效，Mac 版本在 4.0 版本及以上会生效。
> **本次优化仅针对电脑端竖屏小程序，已适配大屏的小程序、电脑端小游戏、手机端所有小程序均不受影响。**

⇒ 不成立的是「全局不可兼得」：`resizable` 掏空的空集只有「PC 的大屏小程序」（① 限定 + ② 点名排除手机端）。
⇒ 另：**③ `framework/view/resizable` 全文无「导航栏 / `navigationStyle`」字样**（只讲 iPad 旋转 2.3.0、大屏模式 2.21.3、media query）——「不能自定义导航栏」这句**只存在于 ①**。

## 2 `navigationStyle` 的粒度与生效时机

| 项 | 事实 | 出处 |
| --- | --- | --- |
| 全局 | `app.json` → `window.navigationStyle`，默认 `default`；`custom` =「自定义导航栏，只保留右上角胶囊按钮」 | ④ |
| 页面级 | `page.json` 同有 `navigationStyle`；「页面中配置项在当前页面会**覆盖** `app.json` 中相同的配置项（样式相关项属 `app.json` 的 `window`）」 | ⑤ |
| 页面级最低版本 | iOS/Android 微信 **7.0.0**、Windows/Mac **基础库 ≥3.6.1**；7.0.0 以下「只在 `app.json` 中生效」 | ④⑤ |
| 运行时可否改 | **不可**：导航栏 API 仅 `showNavigationBarLoading`/`setNavigationBarTitle`/`setNavigationBarColor`/`hideNavigationBarLoading`/`hideHomeButton`；`page-meta` 的 `navigation-bar` 只收 `title`/`loading`/`front-color`/`background-color` | ⑦⑧ |
| `custom` 的代价 | 「当 `navigationStyle` 设为 custom 时，原生导航栏不显示。此时需要注意系统状态栏背景色恒为透明」 | ⑪ |

- **判**：`navigationStyle` 是配置项（进编译产物 `.json`），没有任何接口能动样式档位；官方未明文写「不可运行时修改」，判据是 **API 面与其入参面都不存在该能力** ⇒ 强推断。
- 故「PC 走原生、手机走自定义」**不是被 API 堵死，而是被配置面堵死**：两端共用同一份 `app.json` + 同一份页面 `.json`，字段表只有全局/页面两层、**没有设备维度**（④⑤）。按页分叉可行（本仓 59/61 页已按页写），按端分叉无字段。

## 3 PC 原生导航的实际形态

| 项 | 事实 | 定性 |
| --- | --- | --- |
| 展示与否 | 大屏小程序「不支持自定义导航栏」（①）⇒ 系统导航栏必然出现；竖屏未适配大屏的才按 `navigationStyle` 走（②） | 一手 |
| 内容 | ② 的故障描述提到「顶部区域被胶囊遮挡或**无返回键**」⇒ 含返回键；「PC 端胶囊元素个数较多（存在**最大化、最小化**按钮）」⇒ 右上角胶囊是窗口控制组 | 一手（间接取证） |
| 是否显示小程序名称 | **未找到一手说明**；按 ④「custom 只保留右上角胶囊」的反面推得原生栏 = 标题区＋胶囊区 | 推断 |
| 高度数值 | **未找到一手数值**；⑨ 仅「Navigation Bar 与 Tab Bar 高度（若有），适配后高度保持不变」 | 一手（无数字） |
| 顶部留白 | 「由于 PC 端必须有拖拽区域的特性，框架将会在顶部区域**空出一定空间**……**此处语义使用了「状态栏高度」**」⇒ PC 上 `statusBarHeight` 非 0 且承担拖拽区语义 | 一手 |
| 与现有自绘顶部 | 大屏下 `custom` 被忽略＝框架另画一条原生栏，页面模板里的 `.status-bar`＋手写 nav 仍渲染 ⇒ **两套并存**；是否「顶掉」官方未讲 | **推断** |

## 4 `frameset` / `displayMode` 能否当替代路径

| 路径 | 原文 | 能否「PC 原生 + 手机自定义」 |
| --- | --- | --- |
| `frameset` | 「在 `app.json` 中**同时添加** `resizable: true` 和 `frameset: true` 两个配置项就可以启用分栏模式」；仅 Windows 微信 3.3+ 生效（⑥） | **不能**：它是 `resizable` 的下游，继承 ① 的约束；⑥ 全文无 `navigationStyle` 字样 |
| `displayMode` | 微信 `reference/configuration/app` 字段表**查无此键**（④）；uni 侧 `mp-weixin.displayMode` 仅一句「小程序显示模式 `desktop｜mobile｜pad`」（⑩） | **不能**：无一手定义、无端侧导航语义 |

## 5 官方给过的折中建议

- ②「配置指引」只有三条：去掉针对 Windows/macOS 的导航栏特判（「信任框架提供的信息即可」）；用 `wx.getSystemInfo`/`wx.getWindowInfo` 取 `statusBarHeight` 与 `safeArea`、用 `wx.getMenuButtonBoundingClientRect` 取胶囊（PC 端会返回正确信息）；用开发者工具 PC 预览验证。
- ①②⑥⑨ 均无「部分页面改原生」「双导航并行」类建议 ⇒ **未找到任何折中路径的官方背书**。

## 6 判断

**所以代价是：只 PC** —— **已证**。依据：① 的禁区主语逐字限定「PC 的大屏小程序」，② 同批公告逐字写「已适配大屏的小程序……、手机端所有小程序均不受影响」；两条一手原文合起来，导航栏议程只落在 PC 大屏一端，手机端与 iPad 面（`resizable` 在 iPad 上只等于「屏幕旋转」，③）不被牵动。尚未定死的只有 PC 端「叠加/双导航」的具体表现（§3 末行，推断，需 PC 预览实测）。

**一手来源**：① `https://developers.weixin.qq.com/miniprogram/dev/framework/pc/` · ② `https://developers.weixin.qq.com/community/minihome/doc/0006842d5f02f0106192b552f66801?blockType=99` · ③ `https://developers.weixin.qq.com/miniprogram/dev/framework/view/resizable.html` · ④ `https://developers.weixin.qq.com/miniprogram/dev/reference/configuration/app.html` · ⑤ `https://developers.weixin.qq.com/miniprogram/dev/reference/configuration/page.html` · ⑥ `https://developers.weixin.qq.com/miniprogram/dev/framework/view/frameset.html` · ⑦ `https://developers.weixin.qq.com/miniprogram/dev/api/ui/navigation-bar/wx.setNavigationBarTitle.html`（导航栏 API 全集） · ⑧ `https://developers.weixin.qq.com/miniprogram/dev/component/page-meta.html` · ⑨ `https://developers.weixin.qq.com/miniprogram/design/adapt.html` · ⑩ `https://doc.dcloud.net.cn/uni-app-x/collocation/manifest.html` · ⑪ `https://doc.dcloud.net.cn/uni-app-x/collocation/pagesjson.html`

**不确定度**：代价只在 PC = **已证**；运行时改不了 `navigationStyle` = **强推断**（验法：真机试 `page-meta` 能否让原生栏存废变化）；PC 自绘顶部叠加原生栏 = **推断**（验法：PC 预览开 `resizable` 后量顶区）；PC 原生栏高度/是否显示小程序名 = **未找到一手**（验法：读 `getWindowInfo().statusBarHeight` + 截图）；`displayMode` 微信侧语义 = **未找到一手**（验法：看编译产物 `app.json` 是否透传）。
