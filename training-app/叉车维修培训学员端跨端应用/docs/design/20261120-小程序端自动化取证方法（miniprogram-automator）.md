# 小程序端自动化取证方法（miniprogram-automator 穿透自定义组件）

> 立：2026-11-20。来源 = #2709（论坛 WYSIWYG 工具栏点了没反应）的诊断与验收取证过程，实施见 PR #2717 / commit `ecec0328`。
> 定位：**诊断与取证手法**，不是验收门。② 微信开发者工具门已于 #2320 整体退役，本方法**不判红、不入 PR 正文**；截图按 A1 口径（ADR-0049）也不作验收证据。

## 一句话

`page.$()` / `selectComponent` 都只覆盖**页面作用域**，自定义组件内部的节点与事件对 automator 不可见；改走 `getCurrentPages()` 末页的 `$vm.$children` 拿到 uni-app x 组件实例、再用 `$vm.$scope.data` 里的短名反查 WeChat Component 的事件处理器，就能既读组件内状态、又派发组件内事件。

## 适用与不适用

- **适用**：uni-app x 编译到 `mp-weixin` 的页面，要验证「组件内部状态变化」（计数器、提示行、列表项）或「组件事件链路」（点击工具条 → emit → 父组件处理）。
- **不适用**：纯页面级交互（`page.$('.selector')` 就够）、需要真实触摸手势的场景（canvas 涂鸦、长按拖拽）、以及任何要用作验收证据的场合 —— 后者走真机冒烟（ADR-0043 决策 1）。
- **前提**：微信开发者工具**非最小化**。最小化时 `connect` 会成功，但 `systemInfo` / `currentPage` 全部 `ERR timeout waiting for automator response`，现象像「连上了却什么都不动」。

## 环境准备

**一条命令（2026-12-01 起）**：`scripts/mp-observe.ps1` 把六步收进一个进程——装依赖（固定安装点 + pin 版本）、`cli auto`、等真实端口、**轮询页面就绪**、还原被最小化的窗口、`connect` + 探针 + 截图 + `disconnect`（+ 可选 `cli close`）。读数只有一行 `MP_OBSERVE_RESULT`：

```powershell
pwsh scripts/mp-observe.ps1 -Project 'D:\path\to\unpackage\dist\build\mp-weixin' -Probe .ci-verify\probe-<票号>.cjs -Screenshot .ci-verify\<页>.png -Close
# MP_OBSERVE_RESULT ok=1 errors=0 reason=- page=pages/dashboard/dashboard port=9420 automator=0.13.0 install=reused probe=(builtin) shot=.ci-verify\... secs=50
```

退出码：`0` 取证完成 / `1` 取证失败（connect、探针、截图、页面没就绪，`errors=observe`，`reason=` 指出是哪一段）/ `2` 环境不可用（缺 `cli.bat`、缺 `node`、装不上依赖、开发者工具没有任何监听端口）。`-DryRun` 只打一行 `MP_OBSERVE_PLAN {json}` 就退出——不装依赖、不启工具、不连端口、不写工作树，改脚本时先用它自检。

**产物路径：`dist/build/mp-weixin`，不是 `dist/dev/mp-weixin`**（2026-12-07 #3137 实测）：日常 `hx:run.ps1 -CompileOnly` 只产编译诊断、不产 dev 产物目录；本树 `unpackage/dist/dev/` 下只有 `.sourcemap` / `.tsc` / `.uvue` 加一份几周前的旧 `mp-weixin`。照它观测 = 验旧代码，而读数看着全绿。要观测就先跑 `npm run build:mp-weixin-buildonly` 拿 build 产物（约 200–370 s）；指纹命中会打 `build=skipped(fingerprint)`，此时产物**未刷新**，改过源码要先删 `dist/build/mp-weixin/.mp-weixin-build-fingerprint.json` 再跑。

`-WatchdogSeconds`（默认 600）是**整轮总时限**：各段自带超时相乘没有上界，实测曾跑 3289 s 被外部 kill，期间端口与开发者工具一直被占着。到点即以 `errors=env-blocked reason=watchdog-<阶段>` 收尾并释放互斥量。

### 端口：不要猜「哪个是新出现的」，逐个握手（2026-12-04 实测，这是失败主因）

开发者工具进程**同时监听 7 个端口**（实测 `9445,15087,25085,32123,48897,49401,60419`），只有其中一个说 automator 的 WS 协议：

| 端口 | automator.connect | 说明 |
| --- | --- | --- |
| 自动化口（实测 9445） | 44–309 ms 成功 | 唯一可用 |
| 15087 / 25085 / 32123 / 60419 | `Failed connecting … check if target project window is opened with automation enabled` | IDE server / 编译 / 推送 |
| 48897 / 49401 | `Connection closed, check if wechat web DevTools is still running` | 内部服务 |

所以「`cli auto` 之后新出现的最小 devtools 端口 = 自动化口」这条启发式**必错**，它经常挑中 25085 之类的非自动化口 ⇒ 报 `connect-failed` / `no-automation-port`。这就是「微信开发者工具老是连不上」的真正原因——**不是环境坏了，是选错口**。现在的做法：

1. `mp-observe.ps1` 只收集**候选**（期望端口优先，其后新出现的、其余 devtools 监听端口）；
2. `mp-observe-runner.cjs` 的 `connectToAnyCandidate` 对每个候选做短握手（4–6 s），谁说 automator 协议就连谁；
3. 自动化端口**比 `cli auto` 返回更晚出现**（实测 auto 返回那一刻 9445 还没起来，几秒后才在新子进程上监听）⇒ 扫一次钉死候选表同样会漏。脚本改成「扫 → 试 → 没连上就 3 s 后重扫」，用光看门狗预算或连上为止；
4. 结果行的 `port` 取**实际连上的那个**（runner 回报 `ws`），不是候选表第一个 —— 连上了但页面没就绪时，这个读数就是排查关键。

实测对照（同一产物、同一台机、不 `-Close`）：修复前反复 `connect-failed` / `no-automation-port`，日志明确看到选中 25085 而 9445 全程存活；修复后同一命令连跑，`connect` 全部命中 9445（309 ms 内），其中 2 轮 `ok=1`（67 s / 100 s，含等页面 37–59 s），1 轮 `reason=page-not-ready`（连上了但页面 90 s 内没响应 —— 与端口无关，属 `ReadyTimeout` 给小了）。

**它替掉的两步**（只有要自己写探针时才需要看）：

```powershell
# 1) 起会话：--auto-port 每个项目一个端口（真实端口以监听为准，见下文陷阱 10）
D:\软件\微信web开发者工具\cli.bat auto --project '<abs>\unpackage\dist\build\mp-weixin' --auto-port 9420

# 2) automator 装仓外固定目录 + pin 版本，别进 node_modules、别进 package.json
npm i --prefix "$env:LOCALAPPDATA\fl-mpautomator" miniprogram-automator@0.13.0
```

旧写法 `cd $env:TEMP\mpauto<票号>; npm i miniprogram-automator` **已废**：目录名带票号 ⇒ 每会话一个新目录 ⇒ 必然重装（实测单次 13.0 s / 16.9 MB；2026-12-01 清出 12 个同版本目录、约 160 MB）。固定安装点 + pin 才让「第二次零安装」成立（实测 86 s → 50 s，`install=reused`）。

**为什么等的是「就绪」不是「若干秒」**：`cli auto` 返回、甚至 `connect` 成功，都不等于小程序起来了——冷启（上一次 `cli close` 关过项目、这次重新打开要重新编译）实测白屏到 100 s，此时 `currentPage()` 直接抛 `Cannot destructure property 'rawPath' of 't.getPageMetaByWebviewId(...)' as it is null`，看起来像脚本坏了。固定 sleep（原来 35 s）猜不准：暖启够、冷启不够，而把常数抬到 100 s 又让每次取证慢一倍（实测 114 s vs 34 s）。现在 runner 轮询 `currentPage().path`，且**同一路径连读两次都一致**才放行（启动页 `pages/index/index` 会自己 redirect，只认「有页面」会把启动页当结论，读数就和截图对不上）；超时（`-ReadyTimeout`，默认 90 s）则 `reason=page-not-ready`，并照旧留一张白屏截图作证据。
```js
const automator = require('<固定安装点>/node_modules/miniprogram-automator');
const mp = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
await mp.screenshot({ path: 'f1-empty.png' }); // 设备 iPhone 12/13 Pro 390x844，产物约 461x997
```

**探针契约**（`-Probe` 指向的文件）：`module.exports = async (mp, ctx) => result`，`ctx = { ws, screenshot }`，返回值需可 JSON 序列化、原样进 payload 的 `probe` 段
 ⚠️ `ctx.screenshot` 是 `-Screenshot` 的**输出路径字符串**（或 null），**不是函数**——写成 `ctx.screenshot(name)` 会抛 `TypeError: ctx.screenshot is not a function`（#3137 实测）。要自定义文件名就取它的 `dirname` 再自己调 `mp.screenshot({ path })`。

**逐调用容错是硬性要求**（#3137 实测）：runner 把整个 probe 段包在一个 `try/catch` 里（`mp-observe-runner.cjs:229-243`），**任何一次 automator 调用超时/抛错都会把整轮判成 `probe-failed`，前面已拿到的读数一起作废**。实测两版探针各因一处 `wx.createSelectorQuery().boundingClientRect()` 超时被整轮丢弃（224 s / 183 s 白付），改成每次调用单独 `guard()` 后同一套逻辑 53 s 一次通过。骨架 `scripts/probe-template.cjs` 已内置 `guard(out, name, fn)`，照抄。`mp` 是连上的 MiniProgram 实例，`switchTab` / `reLaunch` / `evaluate` / `$` / `$$` 都可用。**tabBar 页面只能用 `switchTab`**，`navigateTo` 会抛 `Uncaught [object Object]`（2026-12-01 实测）。

要点：

- **端口分工做对照实验**：一个端口开修复版产物、另一个端口开旧产物（同一 `--project` 不同 dist），同套脚本跑两遍即得「修复前 / 修复后」读数。
- 调试基础库版本对 `$scope.data` 的短名生成有影响，换项目/换构建要先 dump 再看（见下）。
- `mp.screenshot()` 可用，但**只作会话附证**；A1 之后 PR 正文只留门读数行。

## 登录态：把已登录项目的 storage 搬过去

build 产物的 storage 是空的，`reLaunch('/pages/forum/forum-create')` 会被重定向到 `pages/login/login`。做法：先连一个**已登录**的旧项目，读关键 key，再写进目标项目。

```js
// 在已登录项目上
const keys = ['auth_token','auth_user','auth_refresh_token','auth_login_provider','selected_cert'];
const dump = await mp.evaluate((keys) => { const o = {}; keys.forEach(k => { try { o[k] = wx.getStorageSync(k) } catch (e) {} }); return JSON.stringify(o) }, keys);

// 在目标项目上
await mp2.evaluate(function (payload) { var o = JSON.parse(payload); Object.keys(o).forEach(function (k) { wx.setStorageSync(k, o[k]) }) }, dump);
await mp2.reLaunch('/pages/forum/forum-create'); // 落在已登录页面
```

`auth_token` 这个键名是硬编码常量 `STORAGE_KEY_TOKEN`（`constants/app.uts:6`），不是猜的。取证完记得 `reLaunch('/pages/dashboard/dashboard')` 把旧项目复原。

### 搬来的 token 已失效怎么办（2026-11-29 实测）

`auth_token` 过期、`auth_refresh_token` 被吊销时，`POST /api/auth/refresh` 直接 **401**（实测），storage 搬过去仍会被踢回登录页 —— 这时别去怀疑选择器，直接走真链路一次拿齐：

```js
// 1) 取 code（wx.login 是回调式，包成 Promise）
const code = await mp.evaluate(() => new Promise(r => wx.login({ success: res => r(res.code) })));
// 2) HTTP 换 token：在落地的 node/pwsh 里发，不必塞进 mp.evaluate
//    POST https://api.gdyidao.cn/api/auth/wx-login   {"code":"<code>"}
//    → {"token":"<access>","refresh_token":"<rt>","user_id":20,"username":"…","role":"student"}
// 3) 写回 storage
await mp.evaluate(function (p) {
  var o = JSON.parse(p);
  wx.setStorageSync('auth_token', o.token);
  wx.setStorageSync('auth_refresh_token', o.refresh_token);
  wx.setStorageSync('auth_user', JSON.stringify({ id: o.user_id, nickname: o.username, role: o.role }));
  wx.setStorageSync('auth_login_provider', 'wechat');
  wx.setStorageSync('auth_active_role', 'student');
}, JSON.stringify(resp));
```

判据：响应绑到**既有账号**（同一 `user_id`，不是给你新建一个空号）就算登进去了。键名与 `auth_user` 的字段形态以 [`stores/auth.uts:43`](../../training-app/叉车维修培训学员端跨端应用/stores/auth.uts) 的 `setAuthData` 为准 —— 它是写这五个键的唯一入口。

**搬之前先测一条**：在旧项目上 `reLaunch` 一次首页，若被弹回登录页就说明 token 已死，直接走上面这条，别在「搬了还是登录页」上排查。

## 可达性三层（决定性）

| 层 | 写法 | 能否进自定义组件 |
| --- | --- | --- |
| 页面选择器 | `page.$('#forum-wysiwyg-editor')` / `page.$$('.tool-btn-more')` | **否**，`count = 0` |
| 组件选择器 | `page.selectComponent('forum-wysiwyg-input')` | **否**，返回 `false` |
| 运行时实例 | `getCurrentPages()` 末页 `.\$vm` | **是** |

实测：`page.$$('view')` 只捞到 8 个页面级节点（container / scroll-body / post-card / category-row / category-chip×2 / post-submit / submit-btn），`forum-wysiwyg-*` 子树整体不可见。这与 #2709 的根因**同源**：选择器只在页面作用域里选，`wx.createSelectorQuery()` 不带 `component` 就选不到自定义组件里的 `editor`。

```js
const info = await mp.evaluate(function () {
  var pages = getCurrentPages();
  var pg = pages[pages.length - 1];
  var vm = pg.$vm;              // uni-app x 运行时组件实例
  return JSON.stringify({
    children: vm.$children.map(function (c) { return c.$options && c.$options.name || typeof c }),
    idx: 1,
  });
});
```

`page.$vm.$children` 是运行时组件树：本仓论坛页上是 `[0] = app-nav-bar`、`[1] = components/forum-wysiwyg-input`；input 自己再往下 `[0] = forum-wysiwyg-toolbar`、`[1] = forum-wysiwyg-image-area`。组件实例上能直接调到组件暴露的方法（本次 `insertMention` / `clear`）。

## 派发组件内事件

`$vm.$scope` 是 WeChat Component 实例。编译产物把事件处理器挂在 `$scope.data` 的**短名**上（`f`、`g`、`h`…，值是 `e0_54`、`e1_29` 这类方法名），而 `bind*` 属性把短名指向它们。所以：**短名 → 方法名 → 调用**，就等价于真事件。

```js
// ① 先 dump，别猜键（换构建/换基础库短名会变）
const keys = await mp.evaluate(function () {
  var p = getCurrentPages(); var vm = p[p.length - 1].$vm.$children[1];
  var d = vm.$scope.data, out = {};
  Object.keys(d).forEach(function (k) { if (typeof d[k] === 'function') out[k] = d[k] });
  return JSON.stringify(out);
});
// 本次实测：f=e0_54 g=e1_29 h=e2_72 i=e3_85 j=e4_0b k=e5_d3 l=e6_09 m=e7_fb
// 顺序对应 bindready/bindfocus/bindblur/bindinput/bindstatuschange/bindaction/bindpaste/bindpress

// ② 派发
await mp.evaluate(function (action) {
  var p = getCurrentPages(); var sc = p[p.length - 1].$vm.$children[1].$scope;
  sc[sc.data.k](action);            // onActionTap
}, 'divider');
```

参数形态（踩过才知道）：

| 处理器 | 传什么 | 传错的后果 |
| --- | --- | --- |
| `onActionTap` | **裸字符串**，如 `'divider'` / `'list'` / `'header'` | 传 `{ detail: 'divider' }` 静默无效（计数不动） |
| `onPasteTap` | `{ type: 'tap' }` | 传 `undefined` 抛 `Cannot read properties of undefined (reading 'type')` |
| `onEditorFocus` / `onEditorBlur` | `{ type: 'focus' }` / `{ type: 'blur' }` | 同上 |
| 工具条 `press` | `{ type: 'touchstart' }` | 同上 |

## 富文本 `<editor>` 的自动化（#3076 实测，2026-12-03）

`<editor>` 不是普通输入框：内容在原生层，`page.$` 与 `setData` 都够不到，只能走
`EditorContext`。四条实测：

1. **取上下文**：`wx.createSelectorQuery().in(scope).select('#forum-wysiwyg-editor').context()`。
   `scope` 必须是 **editor 所在组件**（`forum-wysiwyg-input`）的 `$scope`，不是外层浮层的。
2. **写**：`EditorContext.insertText` 会自己发 `@input`，走真实刷新通道，可直接用。
3. **整段替换**：`setContents` **只认 `{ html }`**；传 `{ delta }` **静默无效**——正文不变，也不报错。
4. **删**：`deleteText` **不发 `@input`**（程序化编辑）。要验证绑定链路就手动调组件的
   `bindinput` 处理器：`sc[sc.data.h]({ detail: { html, text, delta: { ops: [] } } })`
   （`h` 是 `bindinput` 短名，先 dump 再确认）。

**找组件实例别靠名字**：`$options.name` 是 `null`，名字在 `$.type.__name`（#3076 dump 5 次才对上）；
更稳的判据是**按暴露方法找**——`typeof c.insertMention === 'function' && typeof c.clear === 'function'`。

## 读组件内状态

同一路径读 `$scope.data` 的渲染用字段。本次实测的键（`forum-wysiwyg-input`）：

| 字段 | 含义 |
| --- | --- |
| `p` | 字数计数文本，形如 `"15/10000"` |
| `x` | 提示行正文 |
| `w` | 提示行是否显示 |
| `a` | 编辑器是否挂载 |

**别跨构建照抄这些短名**：旧 build 的计数在 `data.o`、默认提示串在 `data.w`，照 `f/g/h…` 猜键会调到别的函数，表现成「点了没反应」—— 与真 bug 同形，极易误判。先 dump，再调。

## 量几何：先 `.in($scope)` 拿 rect，拿不到再退截图逐像素

**rect 是有的**，别被「API 不可用」骗了 —— 见本文后半「作用域内查询的四种返回形态」一节：`wx.createSelectorQuery().in($scope).select(...).boundingClientRect().exec()` 每次都会进回调，判「可见」要判 `rect.height > 0`（`display:none` 会回 `{top:0,height:0}` 这个**真值**）。

2026-11-29（#2964）真正踩的坑是**没带 `.in($scope)`**：直接 `wx.createSelectorQuery().exec()` 是页面作用域，进不到自定义组件，读数一路是空/不回调 —— 当时据此下了「没有 rect API」的结论，绕去截图像素扫描，多花了小半程。**下次先按那一节的排查顺序走一遍，再决定要不要退。**

真正不通的两条（造状态用，不是量尺寸用）：

| 尝试 | 读数 | 为什么不通 |
| --- | --- | --- |
| `$scope.setData({ ... })` + `$forceUpdate()` | data 改了，**界面不动** | `$scope` 是 WeChat Component，不是 uni-app x 的响应式实例（没有 `$vm` 那套） |
| `$scope.$.proxy` | **不存在**，报 `Cannot read properties of undefined (reading 'proxy')` | 同上，这个字段只在 WeChat 原生组件实例上有 |

**备选（rect 也拿不到时，或要独立交叉验证）**：读 `$scope.data` 里的纯计算值（面板上限这类由 props / computed 得来的字符串）＋ `mp.screenshot()` 出全屏 PNG 后逐行扫像素。

```powershell
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Bitmap]::FromFile($png)
for ($y = 0; $y -lt $img.Height; $y++) {
  $c = $img.GetPixel(230, $y)                      # 取中轴一行，够判断「这条是不是背景白」
  if ($c.R -ne 255 -or $c.G -ne 255 -or $c.B -ne 255) { "y=$y rgb=$($c.R),$($c.G),$($c.B)" }
}
```

要点：

- **先把产物尺寸换算回逻辑 px**：PNG 是设备逻辑尺寸的缩放产物，iPhone 12/13 Pro（390×844）实测 **461×997**，比值 **461/390 ≈ 1.1813**。判据一律换算后再和票面数字比，别拿 PNG 像素直接对 48。
- **基准边靠已知量锚定，别猜**：状态栏 47 + 导航栏 44 = 91 逻辑，#2964 里在图上找到蓝色导航条下沿 `y_img=107`（= 90.6 逻辑）作基准，再量面板顶边 `y_img=114`（= 95.6 逻辑）⇒ 差 48.6，与「自安全区顶 +48」的公式对上。锚不住基准的量测没有意义。
- **组件状态 agent 造不出来**：`setData` 那条路不通，要验「展开态」只有两条路 —— **请人在窗口里点一下**，或照本文「派发组件内事件」一节「短名 → 方法名 → 调用」派发 handler。**先试后者**，别重复踩 `setData`。
- **换分辨率别 mock `getSystemInfoSync`**：`mp.mockWxMethod('getSystemInfoSync', {...})` + `reLaunch` 会把页面搞坏（实测页面直接不出内容，连页面级节点都捞不到，看着像写崩了）。真要另一档（如 667），在开发者工具里**切换模拟器设备**后重连，或用真机。
- **截图能拿到就别用坐标点选区**：`mp.screenshot()` 偶发返回 `undefined`，重试一次即可；原生抓窗口抓不到模拟器渲染层，别走那条。

## 剪贴板

```js
await mp.mockWxMethod('getClipboardData', { data: '#2709 粘贴验证文本' });
// 用 wx.getClipboardData 读回验证 mock 生效，再去点粘贴
```

mock 只在同一 session 内有效；`reLaunch` / 重连后失效，重跑前重新 mock。

## #2709 的实测读数（方法有效性的样本）

| 场景 | 修复版 build | 旧代码 dev 产物 |
| --- | --- | --- |
| 初始 | `0/10000` | `0/10000` |
| 点「粘贴」 | `15/10000`，提示行「已按纯文本粘贴，原格式未保留」 | `0/10000`，纹丝不动 |
| 点「分割线」 | `19/10000`（插 `---\n`） | 无变化 |
| 点「标题」 | `23/10000` | 无变化 |

误报抑制的正反对照（同一 session 内）：

| 时序 | 提示行 |
| --- | --- |
| `focus → 950ms → 工具条按下 → blur → 700ms` | 无「粘贴没生效」 |
| `focus → 950ms → blur`（不按工具条） | 出现「粘贴没生效？点「粘贴」按钮插入剪贴板里的纯文本」 |

第二行是**必要的对照组**：只验「抑制生效」不够，还要验「检测没被整体关掉」，否则修法退化成删功能也照样绿。

## 作用域内查询的四种返回形态（#2963 实测，2026-11-29）

前提：当前产物（`wt-2964` build，`app.json` mtime `2026-11-29 19:22:50`）+ `miniprogram-automator` 0.13.0 + 基础库 3.18.0 + iPhone 12/13 Pro（390×844）+ **就绪会话**；同一会话、同一 `$scope`（收起前后实例不变、`mounted` 恒 `true`）。

`wx.createSelectorQuery().in($scope).select(...).boundingClientRect()` 的 `.exec(cb)` **每次都进入**，返回形态只有下面几种：

| 目标状态 | `cb` 收到的 `arr` | 含义 |
| --- | --- | --- |
| 可见 | `[{top:211.3, height:633}]` | 命中且有尺寸 |
| 存在但 `display:none`（浮层收起） | `[{top:0, height:0}]` | **命中但零尺寸，不是 `null`** |
| 作用域内不存在 | `[null]` | 未命中 |
| `selectAll` 无匹配 | `[[]]` | 空数组（外层仍 1 项） |

两条判据：

- **「回调不进入」是另一种故障，要按顺序排查**：本次实测未出现回调不进入。若出现，**首先**检查会话就绪状态（陷阱 8 的 ~30s、陷阱 7 的端口被旧进程消费）、`evaluate` 桥是否还活（先跑一条与选择器无关的查询，如 `selectViewport().scrollOffset()`）、以及查询执行链路本身；**不得**直接归因于 `$scope` 作用域问题。
- **`if (rect) …` 会把隐藏元素当可见**：`{top:0, height:0}` 是真值，判「元素可见」要判 `rect.height > 0`。

边界：本组读数只说明「当前产物 / 当前工具版本 / 就绪会话下没有复现回归」，**不等于**已排除历史构建产物差异 —— 当时那次失败的会话未被还原，老/新两产物差分也没有真正做过（旧产物已随工作树清理删除，重建只能得同源重建产物）。

## 陷阱清单

1. **窗口最小化** ⇒ connect 成功但所有调用超时。先 `Get-Process` / 手动还原窗口再连。
2. **短名随构建变** ⇒ 永远先 dump `Object.keys($scope.data)`，再对 `bind*` 名找映射。
3. **不传参派发** ⇒ wrapper 读 `e.type` 抛错，界面表现为「点了没反应」，与真 bug 同形。第一次跑先拿一个必然变化的东西（计数器、`wx.getClipboardData` 读回）当阳性对照。
4. **`$$('view')` 只到页面级** ⇒ 别用「数节点」证明渲染正常，要读组件 `$scope.data`。
5. **截图不是证据** ⇒ A1 之后 PR 正文只留门读数行；截图放会话或仓外临时目录，别进仓库。另：截图文件大小受页面内容、遮罩与布局影响，**不能单独**用于判断自动化会话或截图链路是否健康。
6. **仓外装依赖** ⇒ automator 不写进 `package.json`，否则会被当成生产依赖并过依赖门。
7. **一个会话只被一个进程消费**（#2771 实测）⇒ `mp.disconnect()` 之后该自动化端口即失效，再 `connect` 报 `check if target project window is opened with automation enabled`。**探活与取证必须写在同一个脚本里**；「先跑 ping 脚本探活、再跑取证脚本」必然失败。
8. **`√ auto` 之后 AppService 还要 ~30s 才响应**（#2771 实测）⇒ 立刻 connect 会一路 timeout。启动会话后先等 30s 以上再连；等待放在取证脚本的同一进程里，别用第二个脚本探活（见上一条）。
9. **别抢用户前台**（#2771 用户纠正）⇒ 还原窗口用 `ShowWindow(h, SW_RESTORE)` 就够，**不要** `SetForegroundWindow`/最小化宿主窗口；要看窗口状态是否正常，用 `PrintWindow` 后台抓图（`pwsh` + `user32!PrintWindow`），不切前台也能拍。另：`cli.bat auto` 常把项目窗口留在最小化，`ShowWindow` 还原后 App.* 才恢复响应。
10. **`--auto-port` 未必生效，而「新出现的最小端口」也不是自动化口**（#2771 首见，2026-12-04 定位到根因）⇒ 一个进程上有 7 个监听端口，只有一个说 automator 协议。别用「新出现的最小端口」猜，交给 `connectToAnyCandidate` 逐个握手（见上文「端口」小节）；连不上时 `netstat -ano | findstr LISTENING` 只能看到端口在听，看不出哪个是自动化口。
11. **收起 ≠ 卸载，但会让矩形变零**（#2963 实测）⇒ `v-if="mounted"` + `display:none` 掩藏时，同一 `$scope`、同一选择器仍 `entered`，结果却是 `[{top:0, height:0}]`，与「未命中」的 `[null]` 是两回事 —— 判「可见」必须判 `height > 0`。另外，页面级选择器**进不到组件内部**（`page.$('forum-reply-panel')` / `page.$('.reply-panel-close')` 均返回 `null`），要触达组件内元素只能从 `$children` 里按 `$options.name` 取实例再调其方法；本次用来收起的 `$children` + `$options.name` + `$emit('collapse')` 依赖组件内部结构，**仅用于本次取证控制，不作为通用自动化交互入口**。

## 与验收门的关系

- ② 微信开发者工具门已于 #2320 整体退役，日常 PR 不跑；需要时只能手动诊断、不判红。
- 真机逐页取证降级为**发版前一次**（ADR-0043 决策 1）。本方法是 ①a 降级后的**诊断替代**，不是它的替代品 —— 它能证明「逻辑在模拟器里成立」，证不了「真机上成立」。
- 本笔记不立任何机检：automator 脚本随票写、随票弃，进仓库只进这份方法说明。
