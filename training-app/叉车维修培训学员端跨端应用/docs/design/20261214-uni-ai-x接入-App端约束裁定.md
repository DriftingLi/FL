# uni-ai x 接入 App 端约束裁定（D4 / #3263 的 Answer）

输入：D1 #3258 的 17 格裁定（`docs/design/20261214-uni-ai-x接入调研-4-范围边界裁定.md`）、T1 #3260 的装机读数、地图 #3257 票面「三条硬约束」。本票逐条处理这三条，并按票面要求给「认 / 不认 + 代价」，若推翻给一手依据。

读数全部是 2026-12-14 本机实测（HEAD `3417d7ab`，master）。取证原始件在 `.scratch/uni-ai-x/`（gitignored）。

## 0. 结论先行

**App 端不接 uni-ai x。** 但不是因为票面列的三条 ABI/基座约束——那三条里有**两条被推翻**，真正的否决理由与微信端**是同一条**：视觉件不可剥离。票面把 App 端写成「②③ 两条不成立、另案」，这个判断对了一半：②③ 确实不成立，但漏了 ①——**①与端无关**。

| 票面约束 | 裁定 | 一句话 |
| --- | --- | --- |
| ① ABI 单臂（`.so` 只有 `arm64-v8a`，本仓配双 ABI） | **推翻** | 本仓那行 `abiFilters` **写在 schema 不认的位置**，按默认值本来就只有 `arm64-v8a`——「砍 32 位」是个 no-op，冲突不存在 |
| ② 必须自定义基座 + 云打包 | **认** | 标准基座里搜 `uni-ai-md` 命中 0；代价是每次 HBuilderX 大版本升级重打基座 |
| ③ `workers` 键 + `workers/` 目录 | **推翻** | 编译器按目录自动收 `uni_modules/*/workers/`，无 `workers` 键不是缺陷 |
| （新）`minSdkVersion` 21 < 24 | **认（票面漏列）** | `uni-ai-md` 硬要求 24；本仓那行 `minSdkVersion` 同样写错位置，实际走默认 21 |
| （新）`vapor` 要不要开 | **不开，也不能开** | 包自带 `dcloudext.vapor = "x"`；本仓走 VDOM，worker 在 uts 插件内不触发编译器硬错 |

**否决理由（与微信端同一条）**：唯一可摘的视觉件 `components/uni-ai-x-msg/uni-ai-x-msg.uvue`（15,941 B）自身 18 条 import 面就带 `sdk/` + `uni-cmark` + `uni-ai-md`，**摘单件 = 取 26.5 MB 闭包**。App 端「没有 2 MiB 主包限制」这条成立，但包体不是唯一代价——见 §4。

## 1. 约束①：ABI 单臂 —— 推翻

### 1.1 本仓那行写在 schema 不认的位置

`manifest.json:59`：

```json
"app-android" : {
    "distribute" : { "modules": {}, "icons": {}, "splashScreens": {} },
    "abiFilters" : [ "armeabi-v7a", "arm64-v8a" ],   ← 与 distribute 平级
    "minSdkVersion" : 21,
```

编辑器 schema `plugins/hbuilderx-language-services/jsonservice/src/schemas/manifestUniAppx.json` 只在**两处**声明 `abiFilters`，**都在 `distribute` 内**：

- `:758`：祖先链 `app` → `distribute` → `android`（HBuilderX 4.71 以下的写法）
- `:1730`：祖先链 `app-android` → `distribute`（4.71+ 的写法，也是官方文档示例的位置）

而 `app-android` 的直系子键只有 3 个：`:1428 defaultAppTheme` / `:1455 distribute` / `:1824 initPrivacyAuthorization`。**`abiFilters` 与 `minSdkVersion` 都不在其中。**

官方文档 `https://doc.dcloud.net.cn/uni-app-x/collocation/manifest-android.html`「应用支持CPU类型（abiFilters）」原文：

> uni-app x 项目云端打包**默认仅包含 arm64-v8a**，如需支持其它CPU类型，可在项目 manifest.json 文件中配置。
> `{ "app-android" : { "distribute" : { "abiFilters" : [ "armeabi-v7a", "arm64-v8a", "x86", "x86_64" ] } } }`

编译器侧同一口径：`plugins/uniapp-runextension/out/CCppCompiler.js:14` = `const DEFAULT_ABI_FILTERS = ['arm64-v8a'];`。

**证据边界（不夸大）**：HBuilderX 本地插件里 `grep abiFilters` 在 `uni-cli-shared` **命中 0**——真正读 manifest 的是云端打包服务，本机验不了。所以本条的准确表述是：**写在顶层的这两个键按 schema 与官方文档都不被声明，没有任何一手证据表明它生效；而默认值恰好就是单臂 `arm64-v8a`**。

### 1.2 于是「砍 armeabi-v7a」这个动作不存在

票面把约束写成二选一：「要么砍掉 `armeabi-v7a`（32 位老机装不上），要么不接 App」。既然那行本来就不生效，**本仓从来就没有真正支持过 32 位**——用户侧的 32 位机器现在装的本仓 App 已经在跑 `arm64` 目录的 `.so`（或缺 `.so` 时降级）。

代价：**改动量 0**。反过来说，**不要顺手把这行挪进 `distribute`**：挪进去 = 真的砍掉 32 位，会把一个当前无害的错位变成一次实质的用户面收缩。要不要保留这个「幸运的错位」见 §5 遗留 (a)。

顺带被这条带出来的事实：票面问的「现在还有多少 32 位设备」**仓内查不到**（移动端 `utils/` `grep abiFilters|minSdkVersion` 命中 0；后端 Go 侧无 device/ABI 表）。但本条既已推翻，这个问题不再需要答案。

### 1.3 归因：`git blame`

`manifest.json:59-60` 两行归 `f1ab26485`（zheng，2026-08-31，`feat(training-app): 学员端模块重构 + 积分任务中心/商城/知识问答等新页面 (#361)`）；`:61 usesCleartextTraffic` 归 `1bf61245a`（2026-09-01）。同一个提交把三个键一起写在顶层——是**批量补 Android 配置时的位置错**，不是刻意不支持 32 位。

## 2. 约束②：必须自定义基座 + 云打包 —— 认

一手物证：`plugins/uniappx-launcher/base/android_base.apk`（50,595,883 B）内 lib 条目 46 个、**顶层 ABI 目录只有 `arm64-v8a`**，搜 `uni-ai|markdown|cmark|scopeparser` **命中 0**。基座 `base/version.txt` = `hbuilderx_version=5.38 / android_version=5.38.15236 / iphone_version=5.38.13127`——基座绑 HBuilderX 大版本。

官方原文（D4 调研卷转述）：「Android 平台原生配置（包括引入、变更三方 sdk）均需提交云端打包才能生效，真机运行时需使用自定义基座」；「UTS 插件本地调试不支持直接使用 so 文件」。

代价（认了之后要付的）：

1. **每个开发者的内循环都变了**：`npm run hx:run` 推的是标准基座，装了 `uni-ai-md` 之后必须换成自打基座，且**每次 HBuilderX 升级都要重打**（5.38 → 5.39 就失效）。
2. **发版流程多一跳**：现状 `build:kotlin-all` 本地出 kotlin，云打包只在「三份 json / `uni_modules` app-android / 新增 aar·jar」命中时触发（移动端执行单第 4 步）；接入后**每次发版都命中**，无一例外。
3. **失败面从编译期挪到运行期**：`uni_modules/uni-ai-md/utssdk/app-android/UniAiMdBridge.kt:20-26` 的 `init { System.loadLibrary("uni-ai-md"); System.loadLibrary("uni-ai-md_bridge") }` **无 try/catch**，`:34-36` `if (pointer == 0L) throw IllegalStateException("uni-ai-md session creation failed")`。它发生在 Worker 线程内 ⇒ **页面层看不见，只表现为 AI 无响应**（不是崩溃、不是编译红）。

## 3. 约束③：`workers` 键 —— 推翻

`plugins/uniapp-cli-vite/node_modules/@dcloudio/uni-cli-shared/dist/workers.js:238-265 resolveWorkersDir(inputDir)` 只有两处来源：

- `manifestJson.workers`（本仓无此键）
- 遍历 `uni_modules/<pkg>/`，`workers/` 子目录存在即登记（`:257-261`）

⇒ uni-ai-x 自带 `workers/` 目录会被**自动收**，`manifest.json` 不需要 `"workers": "workers"`，工程根也不需要建 `workers/`。票面第 3 条不是缺陷。

`vapor` 另说：`uni-ai-x/package.json` 的 `dcloudext.vapor` = `"x"`（不支持蒸汽模式），本仓 `manifest.json:7-9` 的 `"uni-app-x"` 段只有 `styleIsolationVersion:"2"`、无 `vapor` ⇒ 走 VDOM。编译器硬错条件是 `workers.js:51-55`：`if (options.targetLanguage === 'JavaScript' && (platform === 'app-ios' || (platform === 'app-android' && options.dom2)))`；uni-ai-x 的 `createWorker` 全在 `utssdk/` 内（`utssdk/index.uts:296` / `utssdk/runtime/presentation.uts:28` / `utssdk/runtime/snapshot-worker.uts:22`）⇒ **不触发**。所以 `vapor` 不开；开了反而与包的 `vapor:"x"` 冲突。

## 4. 票面漏列的一条：`minSdkVersion` 21 < 24

`uni_modules/uni-ai-md/utssdk/app-android/config.json`：

```json
{ "abis": ["arm64-v8a"], "minSdkVersion": 24 }
```

本仓 `manifest.json:60` 写 `21`——**同样写在 `app-android` 顶层**（schema 里 `minSdkVersion` 也只在 `distribute` 内：`:720` / `:1700`）⇒ 实际走官方默认：VDOM 模式 **21**（Android 5），Vapor 模式 23。

⇒ **这是真门槛**：装 `uni-ai-md` 必须把 `minSdkVersion` 抬到 24（Android 7）。三个同批包不挡：`uni-highlight` 21 / `uts-openSchema` 21 / `uts-progressNotification` 19。

代价：抬到 24 = Android 5/6 设备装不上。这一步**必须改成 `distribute` 内的写法才生效**，即 §1.2 那条「别动顶层的 abiFilters」不适用于 `minSdkVersion`——它要真生效就得挪进去。

## 5. 真正的否决理由：视觉件不可剥离（与端无关）

`components/uni-ai-x-msg/uni-ai-x-msg.uvue`（15,941 B）L78-102 的 import 面 18 条：

```
sdk（uniAi / MsgItem / messageToolBarVisible / calendarConfirmationRevision / uiTheme）
sdk/locale.uts（tr）· sdk/markdown-text.uts（MarkdownTextRenderBlock）
sdk/image-layout.uts（messageImageStyle）· sdk/math-presentation.uts（mathWindowWidth / updateMathLayout）
sdk/table-presentation.uts（emptyTablePresentation）· sdk/markdown-footnotes.uts（footnoteLabel / markdownFootnotes）
components/msg-tool-bar.uvue · uni-ai-msg-html-table.uvue · uni-ai-msg-code.uvue
uni-ai-msg-mermaid.uvue · uni-ai-msg-math.uvue · uni-ai-md-html.uvue · uni-ai-md-text.uvue
uni-ai-search-status.uvue · uni-ai-search-sources.uvue
```

**一行都摘不出来。** App 端没有主包限制，所以「装得下」是对的；但装得下的东西是：

| 包 | 文件数 | 字节 |
| --- | --- | --- |
| `uni-ai-md` | 24 | 11,306,712 |
| `uni-highlight` | 72 | 13,642,800 |
| `uni-cmark` | 37 | 1,567,828 |
| `uni-ai-x` | 110 | 753,129 |
| 其余 9 包 | 81 | 302,934 |
| **合计** | **324** | **27,573,403** |

其中 `uni-ai-md` 的两个 `.so` 占 5,841,992 B（`libuni-ai-md.so` 5,491,408 + `libuni-ai-md_bridge.so` 350,584），**只有 `arm64-v8a`**。

⇒ 「只换视觉层」在 App 端同样落不到任何一格上：换 = 引 27.5 MB / 324 文件的闭包，且必须自定义基座、必须抬 minSdk、必须每次 HBuilderX 升级重打基座——**为了一次视觉替换**。这不是 App 端特有的阻塞，是同一个「视觉件与引擎绑死」在另一个端的同一表现。

另有一条独立佐证：本仓 AI 面 **14 件 `#ifdef` 全是 `MP-WEIXIN`，无一处 `APP-*`**（`ai-assistant.uvue` / `ai-settings.uvue` / `custom-models.uvue` / `markdown-blocks.uvue` + `components/ai-chat/` 10 件；唯一无 `#ifdef` 的是 `ai-chat-nav.uvue`）—— App 端 AI 面**零分叉**，换视觉层要新造一套分叉面，而不是改配置。

## 6. 明确不做的事

- **不改 `manifest.json`**（票面明令）。§1.2 / §4 给的是 diff 形状，不是改动。
- 不打自定义基座、不提交云打包。
- 不装 `uni_modules/` 任何 uni-ai x 包（与 ADR 0085 同一条）。
- 不把本裁扩到微信端（那是 ADR 0085）或网络层（那是 D3 #3262）。

## 7. diff 形状（若将来复议，照此改；本票不执行）

```diff
 "app-android" : {
     "distribute" : {
+        "minSdkVersion" : 24,
         "modules": {}, "icons": {}, "splashScreens": {}
     },
-    "abiFilters" : [ "armeabi-v7a", "arm64-v8a" ],
-    "minSdkVersion" : 21,
     "usesCleartextTraffic" : false
 },
```

注意两点：① `abiFilters` **删掉而不是挪进去**——挪进去才真的砍 32 位；② `usesCleartextTraffic` 在 schema 里**也查不到**（`grep -CaseSensitive:$false cleartext` 命中 0），同一批位置错，是否一并处理属另一件事，本票不动。

## 8. 遗留

- **(a) 顶层错位的三个键要不要修。** `abiFilters` / `minSdkVersion` / `usesCleartextTraffic` 都在 `app-android` 顶层（同一个提交 `f1ab26485` 留下的）。本裁只要求「别碰」，没裁定「该不该修」——修与不修都有实质后果（修 abiFilters = 砍 32 位；修 minSdkVersion = 抬到 24；修 cleartext 影响明文 HTTP）。建议单开一票，不在本图内续。
- **(b) 若将来 App 端真要换视觉层**，先解决「视觉件与引擎解绑」——即等 upstream 出可独立摘取的分发。这是 ADR 0085 ④ 的复议条件之一，两端共用同一条。
- **(c) 本裁没有真机证据面。** App 端从未跑过 uni-ai x（也没有打基座），所有结论基于源码 + 官方文档 + 基座 APK 静态检查。若将来复议，「先跑通再裁」的成本要算进去。
