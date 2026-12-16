/**
 * login 模块手术契约测试（T13，parent #651 / ADR-0007）
 *
 * 钉住 login（登录页）手术交付的契约：
 * 1) 600 行软预算 / 目录 ≤2 层 / 必需源文件清单：**已由声明面执法**（`utils/modules.js` 的 login 条目
 *    从 `pending` 翻成 `BUDGET` + `utils/modulesDeclarationContract.test.js` 的 A3/A5/A10），
 *    本文件只留「手术目标页落袋」这一条（含判别力自检）
 * 2) **模板块与 `<style>` 块逐字节冻结（sha256 锁）**：本票与 T09–T12 的关键差异 —— 页面模板
 *    **一个字都没改**（解构而非 `reg.*` 前缀），所以判据可以是整块 sha 而不是「规则数守恒」。
 *    这是票面 ②「UI 像素级不变」最强的静态证据面：改一字符即红，改它必须是一次显式决定。
 * 3) composable 接线：两个模块私有 composable 显式 import、各有显式结果类型（error18）+
 *    函数字段箭头包裹（error17）+ 返回面 `as` 标注
 * 4) **生物识别实例单例注入锁（本票新增，防静默失效）**：`useBiometric()` 每次调用返回**新** ref
 *    （非单例），故页面只允许调用一次并把同一实例注入两个 composable。若两处各取一份，
 *    `checkSupport()` 写入的 `isSupported` 与模板读取的就不是同一个 ⇒ 快捷登录入口**静默不显示**，
 *    编译不报、jest 不报 —— 这类「静默失效」正是形态锁该拦住的东西（T11 的 `.value` 锁同款思路）。
 * 5) 返回面 ↔ 解构面双向对账 + 模板根标识符存在性锁：页面引用的符号必须都在 composable
 *    显式结果类型内（防「返回面漏字段」），反向不得有未被页面消费的字段（防死返回面），
 *    模板绑定表达式里的根标识符必须都在页面作用域内（防解构改名 / 漏解构）
 * 6) 门控面**只搬不改**：四个门控动作逐字位于 `useBiometricGate.uts`（其行为断言强度由
 *    `utils/loginGating.test.js` 原样守着，本文件只锁「归属唯一 + 页面不再自持」），
 *    表单与提交面位于 `useLoginForm.uts`
 * 7) 拆出物零孤儿 / 零死引用（#779 回归锁）
 * 8) 机械坑位（规则 H catch `: any` / 规则 I `.detail` 直取）本模块零命中：手术前就是零，
 *    且 #654 起守护无豁免面 ⇒ 执法点只有 `utils/utsAndroidCompile.test.js` 一处，本文件不再写第二遍
 * 9) 零直发请求 + 域 api 出口：页面不碰 api 层；`useLoginForm` 只经 `api/auth.uts`；
 *    `getCaptchaApi` 的 DTO 化与 `sendCodeApi` 的裸透传白名单**理由**在 `#650` 已落锁
 *    （`utils/forgotPasswordContract.test.js` / `registerContract.test.js`），本文件只补登录侧消费面
 * 10) 行为保持点：三模式分支（#1879 起微信档退役）/ 模式切换清零 / 图形验证码前置与失败刷新 / 60s 倒计时 /
 *    三通道校验文案逐字 / 协议勾选的 password 例外 / 成功后跳转两分支 / 招聘者入口 /
 *    键盘「完成」= 提交 —— 逐项仍在
 *
 * 本套件是**接线守护**（源码文本 + harness 结构事实，不构成 ③ 门的行为证据，见 `docs/agents/guards.md`）：
 * 它守的是「页面 ↔ 两个 composable ↔ 域 api」的接线与模板冻结；行为兜底 = ④ 编译门（Kotlin 形态）
 * + ①a 真机逐页冒烟（含生物识别入口态），而**本票那两处档位的行为证据另有承重件**：
 * `utils/authPreRequestValidationBehavior.test.js`（真跑两个 composable、数请求层被调次数）——
 * 本文件的文本锁只保证「字面量仍在」，「拦在任何请求之前」由它保证。每条判据都带**注入自检**（成对取证：改坏必红 / 真源必不红）。
 */
const crypto = require('crypto');
const h = require('./contractHarness');
const read = h.read;

const PAGE = 'pages/login/login.uvue';
const FORM = 'pages/login/composables/useLoginForm.uts';
const GATE = 'pages/login/composables/useBiometricGate.uts';
const AUTH_API = 'api/auth.uts';
/** #1478：登录成功出口从 FORM 提为跨切面共享件（着陆页与登录页一条出口），「成功跳转两分支」那条锁随之指向这里 */
const OUTLET = 'utils/loginOutlet.uts';

/** 软预算口径（ADR-0007）。模块全量预算已由声明面执法（login 的 budget 已从 pending 翻成 600） */
const LINE_BUDGET = 600;

/**
 * 术前 = 术后的块级 sha256（术前值取自 `origin/master` 的 `pages/login/login.uvue`，逐字节）。
 * 模板与样式**一行未动**是本票的硬交付：解构让模板绑定名保持原样，所以这两把锁可以是整块 sha。
 *
 * ⚠️ **#1478 显式变更（经批准的改，不是绕过）**：协议勾选行被抽成共享件
 * `components/login-agreement/login-agreement.uvue`（票面判据 7 要求启动页与登录页同源同文案），
 * 模板必然少那 11 行、样式必然少三条 `.agree-*` 规则 ⇒ 两把 sha 同步更新。
 * 下面两个值是 #1478 之后的逐字节 sha；判别力自检（原样重算必等、改一字符必换值）照旧。
 * 变更理由与「为什么不把协议行复制两份避开这把锁」见 `docs` 侧 issue #1478 与本仓 commit message。
 *
 * ⚠️ **#1484 第二次显式变更（同样不是绕过）**：模板块内新增一行入口件挂载
 * `<LoginProviderEntry v-if="isAppPlatform" … />`（票面 AC：App 端入口常驻 + 禁用态 + 明示文案，
 * 且组件**必须被页面显式 import 且模板挂载**——只建不挂在本仓是红的，零孤儿锁见本文件「拆出物零孤儿 / 零死引用」那条 it）。
 * ⇒ 只有 TEMPLATE_SHA256 前进；**STYLE_SHA256 逐字节不变**（新件的样式全在组件自己的 `<style>` 里，
 * 登录页样式一条都没动 —— 这正是「UI 像素级不变」那条原判据在小程序端继续成立的结构证据：
 * 小程序端模板上那三块 `#ifdef` 内容与样式均未改，改的是 App 端才渲染的一行）。
 * 现测：新模板 sha 由 `block(read(PAGE),'template')` 重算，样式 sha 与 #1478 后同值。
 *
 * ⚠️ **#1609 第三次显式变更（批6 N06 收口，同样不是绕过）**：
 * ① 模板块：状态栏占位的高度来源换轨 —— `height: statusBarHeight + 'px'` → `height: safeArea.statusBarHeight + 'px'`，
 *    并新增 `import { useSafeArea } from '../../utils/system'`、删掉解构里的 `statusBarHeight` 与 onLoad 里的
 *    `uni.getSystemInfoSync()` 自算（#1602 把状态栏高度收成 `utils/system.uts` 唯一真源；页面不再自探测）。
 *    ⇒ 这是「高度从哪来」的接线变更，不是像素变更：真机上占位高度取的是同一个系统值。
 * ② 样式块：`.status-bar` 底色 `#ffffff` → `$bg-header`（`uni.scss` 里 `$bg-header: #ffffff`，**同值字面替换，零像素变化**）
 *    —— 判据源 ui-spec §7.1「N06 页面自垫状态栏走 token」+ §9 指标1（声明位 hex 必须 ∈ token 值集合 ∪ §1.6 白名单）。
 * ⇒ 两把 sha 同步前进；块内规则数、其余每一条声明逐字节不变。
 *
 * ⚠️ **#1879 第四次显式变更（grill 定案 2026-10-24，同样不是绕过）**：登录页微信模式整体退役
 * （微信一键登录收敛为欢迎页唯一入口，见票 #1879）。模板块删四处 —— `mode == 'wechat'` 展示区块、
 * 底部 `#ifdef MP-WEIXIN` 块（含两行指令行与「微信登录」切换链接，**本票显式推翻 #1478 裁定 2
 * 对这一处的范围裁定**，按 ADR-0008「删除指令行同样算」② 门从免变必过）、`<LoginProviderEntry>`
 * 挂载行、主按钮的 `'btn-wechat'` class 绑定，另改两行注释；样式块删两条规则（`.wx-intro` /
 * `.btn-login.btn-wechat`）。⇒ 两把 sha 同步前进；其余每一行逐字节不变。
 * 现测：两把 sha 均由本文件同款 `block()` 重算；判别力自检照旧。
 *
 * ⚠️ **#1908 第五次显式变更（grill 定案 2026-10-25，同样不是绕过）**：登录页补「微信一键登录」
 * 纯导航入口（回欢迎页，兑现 ADR-0032 2026-10-24 修订节「产品若要，另立票」条款）。
 * 模板块：`back-password` 与 `recruiter-entry` 之间新增一条常显入口块（注释 2 行 + view/button 3 行）；
 * 样式块：新增两条规则（`.wechat-entry` / `.btn-wechat`，描边次级按钮技法同 `.code-btn`，
 * `#07C160` 走 uiHexWhitelist 既有条目）。脚本块新增局部函数 `goWechatLanding`（`uni.reLaunch`
 * 回欢迎页——401 顶出场景栈里只有本页，navigateBack 无处可回）。**不内嵌微信登录链路**：
 * 接通面消费页仍为 1（欢迎页唯一界面，#1879 裁决原样）；两端直出、**不新增 `#ifdef`**
 * （landingLoginContract 的计数锁 0 不破）；欢迎页零改动。
 * ⇒ 两把 sha 同步前进；其余每一行逐字节不变。判别力自检照旧。
 *
 * ⚠️ **蓝白商务改版第六次显式变更（2026-11-11，B 方案落地，同样不是绕过）**：
 * 视觉重设计经原型确认（`pages/login/__prototype__/login-prototype.html` 三方案 → 选 B「左对齐紧凑」）。
 * 模板块：header 收敛为左对齐品牌区（删右上「招聘者登录」，移到底部 footer——batch6 N06 负面机检
 * 禁止自绘头部段出现可点元素，自绘头无页头件的胶囊让位保护）、新增下划线 tab（替代原底部
 * mode-switch 常显行）、三模式输入框统一 `.field`（验证码/图形码内嵌输入框右侧）、「其他登录方式」
 * 改为并排次级按钮（微信 + 账号密码/验证码登录，替代原 back-password 文字链 + 独立 wechat-entry）。
 * 样式块：类名整批替换（input-wrap / code-btn / mode-switch / back-password / wechat-entry /
 * recruiter-entry → field / inline-btn / tabs / alt-row / footer-link 等）；声明位 hex 一律走
 * token 或既有白名单（主操作蓝沿用已登记的 `#2979FF`，不新增白名单行；`#2878F9` 与它视觉不可辨、
 * 且新增第二个「历史蓝」豁免行无收益）。
 * **行为面零变更**：脚本块逐字未动（mode 默认 phone、三模式校验、60s 倒计时、协议门控、
 * 生物识别回填、微信纯导航、招聘者导航全保）；验证码按钮文案保持 `countdown + 's'` 原式
 *（本文件「行为保持点」断言原样通过）。
 * ⇒ 两把 sha 同步前进；脚本块与其余每一条行为断言逐字节不变。
 *
 * ⚠️ **蓝白商务改版第七次显式变更（2026-11-11，B 方案视觉二轮打磨，同样不是绕过）**：
 * 用户对首轮落地反馈「样式一般、微信专属 logo 没上去」，只动视觉面：
 * 模板 —— ① 品牌区 logo 加浅灰托底方块（`.logo-box`，把彩色标志收成应用图标）；
 * ② 下划线 tab 改分段控件（`.tab-on` 白色活动块，替代 `.tab-line` 指示条）；
 * ③ 其他登录方式改左对齐小标题 `.alt-caption`（删居中分隔线 `.divider-row/.divider-line/.divider-text`）；
 * ④ 次级按钮由 `<button>` 改 `<view>`（`.alt-btn`）+ 微信品牌图标 `static/wechat-logo.png`（`.alt-icon`；该图已于第九次变更后删除），
 *    否则 `<image>` 无法作为 button 子节点；点击绑定仍走原 `goWechatLanding` / `switchMode(...)`；
 * ⑤ footer 改「分隔线 + 一行两端对齐」（`.footer-line/.footer-row`，uvue 未验证 `border-top-*` 故用独立 view）。
 * 样式 —— 新增 `$primary-tint` / `$success-tint` 两个既有 token（无新增裸 hex、无新增白名单行）；
 * 主按钮加投影（`rgba(41,121,255,.28)`，与 points-detail 同款）；≤3 条声明的规则压成单行以守住 600 行预算。
 * **行为面零变更**：脚本块逐字未动；入口与事件绑定一一对应（微信 / 账号密码 / 验证码登录 / 招聘者）。
 * ⇒ 两把 sha 同步前进；其余每一条行为断言逐字节不变。
 *
 * ⚠️ **#2517 登录页 1:1 还原（2026-11-14，第八次显式变更，同样不是绕过）**：
 * 模板 —— ① 品牌区改居中（logo 托底 + 标题，删副标题）；② 顶部通道 tab 下沉为底部三图标
 * （手机 / 微信 / 邮箱）；③ 图形码由常显 field 改「点获取验证码就地展开」的 `.cap-row`；
 * ④ 新增角色切换 pill（学员 / 招聘者，截图位在登录按钮上方）；⑤ 招聘者态为账号密码两格；
 * ⑥ 协议行只在学员验证码通道出现，并新增 `:accent` 传入主色。
 * 样式 —— 历史蓝 `#2979FF` 全数换 `$primary-color`（本页不再消费该白名单行），
 * 新增 `.cap-row/.role-pill/.icon-row` 等；无新增裸 hex（`#F5F7FA`/`#C8CDD8`/`#ffffff` 均在册）。
 * 行为 —— 图形码延迟展开、角色切换、招聘者走真实 B 端登录；其余行为断言逐字不变。
 * ⇒ 两把 sha 同步前进。
 *
 * ⚠️ **#2543 图形码改开 webp 属性（2026-11-14，第九次显式变更，同样不是绕过）**：
 * 模板 —— 只给图形码 `<image>` 补一个 `:webp="true"`：服务器图一律落成 webp
 * （后端 `filestore` 把 jpg/png/bmp 转 `image/webp` 存），而 image 组件的 webp 属性默认
 * **不解析网络 webp** —— 不写这一句，验证码在真机/体验版是空白。
 * 样式 —— **逐字节未动**（STYLE_SHA256 不变）。
 * 行为 —— 零变更；脚本块与其余每一条断言逐字节不变。
 * ⇒ 只有 TEMPLATE_SHA256 前进。
 *
 * ⚠️ **底部三图标换设计稿位图（2026-11-14，第十次显式变更，同样不是绕过）**：
 * 用户提供设计稿导出的六个状态位图（灰 = 未选中 / 绿 = 选中），要求底部三图标按切换前后两态显示。
 * 模板 —— 三个 `.icon-circle` 的子节点由 `<text class="icon-glyph">` 的 emoji 字形与
 * `<image src="/static/wechat-logo.png">`（该图随本次变更删除）统一换成 `<image class="icon-img" :src="…" mode="aspectFit">`；
 * 微信圆的选中态由常亮 `.icon-circle-wechat` 改为 `:class="{ 'icon-circle-on': wechatHighlighted }"`
 * （微信是导航入口不是通道，按设计稿在未选中态保持品牌绿）。
 * 样式 —— `.icon-circle-on` 底色 `$primary-tint` → `$success-tint`（与绿色图标同色系，原蓝底与绿图标冲突）；
 * 删 `.icon-circle-wechat` 与 `.icon-glyph` 两条死规则；无新增裸 hex。
 * 脚本 —— 页面壳层仍零自持状态：`wechatHighlighted`（恒 true）落在 `useLoginForm.uts` 并进
 * `UseLoginFormResult`，页面只解构消费；两态路径以字面量 `/static/…` 写在模板三元里
 * （包内图不吃 webp 属性，`utils/imageWebpAttrContract` 按「:src 里出现 /static/」判豁免）。
 * ⇒ 两把 sha 同步前进；其余每一条行为断言逐字节不变。
 * ⚠️ **登录页页脚文案收敛**：移除「· 学员端」，模板锁随之更新；样式未变。
 * ⚠️ **票 2730 显式变更（经批准的改，不是绕过）**：图形码图（`.cap-img-box`，176×72rpx）外包一层
 * `.cap-hit`（88rpx 高）把命中区抬到 §5.11 的 44px 下限，图本身尺寸不变 ⇒ 模板与样式两把 sha 同步前进。
 * ⚠️ **票 2730 第 5 项（同批，第二次前进）**：底部三图标里手机图标改绑 `phoneHighlighted`
 * （`mode == 'phone' || mode == 'password'`，密码登录也是手机号通道，原实现切到 password 就变灰）；
 * 微信是导航入口不是通道，**不参与选中态**——去掉 `icon-circle-on` 绑定与 `wechat-active.png`
 * 三元，常灰图标 + 默认 `#F5F7FA` 圆底（该图已删，无引用）。样式块逐字节未动 ⇒ 只有模板 sha 前进。
 * ⚠️ **#2862 显式变更（底灰值面收敛，经批准的改）**：style 块内 6 处 `#F5F7FA`（页面底 + 输入/按钮的
 * 中性底）改走 `$bg-color`（#F5F5F5）—— 全端 7 个近邻底灰收敛为 1 个 token 的落地，属「同值收敛」
 * 而非视觉改版；**块内 48 条规则数不变**，只有声明位的值变 ⇒ 仅 STYLE_SHA256 前进，模板 sha 逐字节不变。
 * ⚠️ **#2916 显式变更（P2 入口件裸 hex 归零，经批准的改）**：style 块内 5 处字面量改走语义 token ——
 * 3 处 `#ffffff` 背景 → `$card-bg`、2 处 `#ffffff` 文字 → `$text-color-inverse`；**token 值与字面量逐位
 * 相同**（#FFFFFF），像素面零变化；**块内 48 条规则数不变**，只有声明位的写法变 ⇒ 仅 STYLE_SHA256 前进，
 * 模板 sha 逐字节不变。
 * ⚠️ **#3137 显式变更（登录页提为冷启动第一屏，经批准的改）**：模板删 .logo-box 托底板与
 * 底部 footer，根上平级挂入自着陆页迁来的启动闪屏层（#2535）；样式删 .logo-box / .footer* 与
 * .btn-login 阴影，.logo 120×93rpx、.app-title 间距 16rpx，并原样搬入闪屏样式 ⇒ 模板与样式两把 sha 同步前进。
 * ⚠️ **#3164 显式变更（适老化字号跟随批 1，经批准的改）**：模板首节点新增
 * `<page-meta root-font-size="system" page-font-size="system"></page-meta>`（全站 61 页同批落满，
 * 机制与证据见 ADR-0082）；样式块**末尾追加**一段由 CSS 块注释包裹的 `#ifdef MP-WEIXIN` calc 覆盖层
 * （17 条 font-size / line-height 各一行，值一律不动，只把 0.5 的缩放斜率叠进 calc；
 * App 端由上方原 rpx 声明兜底，编译器整段剥离）⇒ 模板与样式两把 sha 同步前进，行为零变更。
 * ⚠️ **2026-12-12 显式变更（开屏透字修复）**：`<scroll-view class="login-page">` 增加
 * `v-show="!splashVisible"`，闪屏保持/淡出期间隐藏登录主体，避免占位文案透出；
 * 样式块逐字节不变 ⇒ 仅 TEMPLATE_SHA256 前进。
 */
const TEMPLATE_SHA256 = 'cb037fb38cfa3d04671cac86d6513bc0fd8c7f43148a185afd5fb232f68826c2';
// #3226 B1（2026-12-11）：全仓覆盖层 calc(Nrpx)→calc(px) 机械迁移 ⇒ 样式块逐字节前进（读数见
// docs/design/20261211-B1机械杠杆px化读数-3226.md：375 下 654/656 站严格相等）。
// #3240 B2（2026-12-12）：闪屏主标题 .splash-title（56rpx）补进同段 MP-only 覆盖层 ⇒ 样式块逐字节前进
// （覆盖层新增一行 calc(28px + 0.5 * (1rem - 16px))，基座 56rpx 保留兜底，1rem=16px 时逐像素相等；
//  读数见 docs/design/20261212-B2表单登录编辑引导px化读数-3240.md）。
const STYLE_SHA256 = 'fda3e5086253985f1f10527d9040491215d4f7dc00a9e4114e106bf70631c6f2';

/** 页面块（template / script / style）。模板**有嵌套** `<template v-if>` ⇒ 闭合取最后一个 */
function block(src, tag) {
  const open = src.indexOf(`<${tag}`);
  const close = tag === 'template' ? src.lastIndexOf(`</${tag}>`) : src.indexOf(`</${tag}>`);
  if (open === -1 || close === -1) return '';
  return src.slice(open, close + tag.length + 3);
}
const pageTemplate = () => block(read(PAGE), 'template');
const pageScript = () => block(read(PAGE), 'script');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** 取函数体：靶子既有 `export function`（体收在行首 `}`）也有 composable 内局部函数（4 空格收尾） */
function fnBodyOf(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) return '';
  const ends = [src.indexOf('\n}', start), src.indexOf('\n    }', start)].filter((x) => x !== -1);
  return ends.length === 0 ? src.slice(start) : src.slice(start, Math.min(...ends));
}

/** 显式结果类型里声明的字段名（返回面的权威清单） */
function declaredResultFields(src, typeName) {
  const m = new RegExp('export type ' + typeName + ' = \\{([\\s\\S]*?)\\n\\}').exec(src);
  if (m === null) return [];
  return [...m[1].matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:/gm)].map((x) => x[1]);
}

/** 页面里 `const { … } = useXxx(…)` 解构出来的名字（支持多行与单行两种写法） */
function destructuredNames(src, callName) {
  const at = src.indexOf('= ' + callName);
  if (at === -1) return [];
  const open = src.lastIndexOf('{', at);
  const close = src.indexOf('}', open);
  return src
    .slice(open + 1, close)
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z_$][\w$]*$/.test(s));
}

/**
 * 模板绑定表达式的**根标识符**：只扫 `{{ }}` 与指令/绑定属性的表达式，
 * 先去字符串字面量、再去对象字面量的键（`{ height: x }` 的 `height`），
 * 最后取不被 `.` 前缀的标识符 ⇒ 得到「页面作用域必须提供哪些名字」。
 */
function templateRoots(tpl) {
  const exprs = [...tpl.matchAll(/\{\{([\s\S]*?)\}\}/g), ...tpl.matchAll(/(?:v-if|v-else-if|v-show|@[\w.]+|:[\w-]+)\s*=\s*"([^"]*)"/g)].map((m) => m[1]);
  const kw = new Set(['true', 'false', 'null', 'undefined', 'new', 'typeof', 'in', 'of', 'if', 'else', 'return']);
  const out = new Set();
  for (const raw of exprs) {
    const e = raw.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""').replace(/[A-Za-z_$][\w$]*\s*:(?!=)/g, '');
    for (const m of e.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)) {
      if (!kw.has(m[1])) out.add(m[1]);
    }
  }
  return [...out].sort();
}

/**
 * 页面作用域：三个模块私有 composable 的解构名 + 壳层自有函数 + `biometric` 实例
 * （#1879 起登录页不再消费跨切面探测件 `useLoginProviders` —— 微信模式退役后无剩余解构面；
 * 探测件本身仍在，消费方只剩着陆页）
 */
function pageScope() {
  const page = read(PAGE);
  const names = new Set([...destructuredNames(page, 'useLoginForm'), ...destructuredNames(page, 'useBiometricGate'), ...destructuredNames(page, 'useLandingSplash')]);
  for (const m of page.matchAll(/function ([A-Za-z_$][\w$]*)\(/g)) names.add(m[1]);
  for (const m of page.matchAll(/const ([A-Za-z_$][\w$]*)\s*=/g)) names.add(m[1]);
  return names;
}

describe('手术目标页落袋锁（模块全量预算 / 目录 ≤2 层 / 必需文件清单已由声明面执法）', () => {
  it('login.uvue 从 977 行落到软预算内（手术目标本身也断言，防「只挪注释」的假达标）', () => {
    expect(h.fileLines(PAGE)).toBeLessThanOrEqual(LINE_BUDGET);
    expect(h.fileLines(PAGE)).toBeLessThan(600);
    expect(h.fileLines(PAGE)).toBeLessThan(700);
  });

  it('两个拆出物同样在软预算内（ADR-0007：预算算的是模块内**全部**源文件）', () => {
    for (const f of [FORM, GATE]) {
      expect(h.fileLines(f)).toBeGreaterThan(100);
      expect(h.fileLines(f)).toBeLessThanOrEqual(LINE_BUDGET);
    }
  });

  it('样式块与模板块停在 #1879 退役后的新基线上（两把 sha 锁，改一字符即红）', () => {
    const tpl = pageTemplate();
    const style = block(read(PAGE), 'style');
    expect(tpl.length).toBeGreaterThan(8000);
    expect(style.length).toBeGreaterThan(5000);
    expect(sha(tpl)).toBe(TEMPLATE_SHA256);
    expect(sha(style)).toBe(STYLE_SHA256);
  });

  it('样式入口形态合规：`<style lang="scss">`（移动端 AGENTS.md 硬约定；T12 的「per-module 断言只加测试不改页面」同款）', () => {
    expect(read(PAGE)).toContain('<style lang="scss">');
    // 判别力：把属性摘掉必须被抓到（T12 登记的是「本页缺」，本页不缺 ⇒ 这里钉「不许丢」）
    expect(read(PAGE).replace('<style lang="scss">', '<style>')).not.toContain('<style lang="scss">');
  });

  it('sha 锁具备判别力（模板 / 样式各改一个字符都必须换 sha）', () => {
    const tpl = pageTemplate();
    const style = block(read(PAGE), 'style');
    expect(sha(tpl.replace('叉车维修培训系统', '叉车维修培训系统X'))).not.toBe(TEMPLATE_SHA256);
    expect(sha(style.replace('.login-page {', '.login-pageY {'))).not.toBe(STYLE_SHA256);
    // 反面对照：原样重算必等（防空块恒真的假绿）
    expect(sha(tpl)).toBe(TEMPLATE_SHA256);
  });
});

describe('composable 接线契约（T13 拆分：两个模块私有 composable 显式 import）', () => {
  it('页面显式 import 两个 composable 并各调用一次', () => {
    const page = read(PAGE);
    expect(page).toContain("from './composables/useLoginForm'");
    expect(page).toContain("from './composables/useBiometricGate'");
    expect(page).toContain('= useLoginForm(biometric)');
    expect(page).toContain('= useBiometricGate(biometric, username, password, rememberMe)');
  });

  it('两个 composable 都有显式返回类型与 `as` 标注（Kotlin error18 规避）', () => {
    expect(read(FORM)).toMatch(/export function useLoginForm\(biometric : UseBiometricResult\) : UseLoginFormResult \{/);
    expect(read(FORM)).toContain('} as UseLoginFormResult');
    expect(read(GATE)).toMatch(/export function useBiometricGate\(/);
    expect(read(GATE)).toContain(') : UseBiometricGateResult {');
    expect(read(GATE)).toContain('} as UseBiometricGateResult');
  });

  it('返回面函数字段一律箭头包裹（Kotlin error17 规避，守护规则 T 同款口径）', () => {
    for (const [file, typeName] of [[FORM, 'UseLoginFormResult'], [GATE, 'UseBiometricGateResult']]) {
      const src = read(file);
      const ret = src.slice(src.indexOf('    return {'));
      const fields = [...ret.matchAll(/^\s{8}([A-Za-z_$][\w$]*)\s*([:,])/gm)].map((m) => ({ name: m[1], kind: m[2] }));
      const declared = declaredResultFields(src, typeName);
      expect(fields.length).toBe(declared.length);
      for (const f of fields.filter((x) => x.kind === ':')) {
        expect(ret).toMatch(new RegExp('^\\s{8}' + f.name + ':\\s*\\(', 'm'));
      }
    }
  });

  it('生物识别实例**单例注入**：页面只调 useBiometric() 一次，composable 只收参数不自取', () => {
    const page = read(PAGE);
    expect([...page.matchAll(/=\s*useBiometric\(\)/g)]).toHaveLength(1);
    expect(page).toContain('const biometric = useBiometric()');
    for (const f of [FORM, GATE]) {
      const src = read(f);
      expect(src).not.toMatch(/=\s*useBiometric\(\)/);
      // 只允许 `import type { UseBiometricResult }`，不得 import 工厂本身
      expect(src).toContain("import type { UseBiometricResult } from '../../../composables/useBiometric'");
      expect(src).not.toMatch(/import \{[^}]*\buseBiometric\b[^}]*\} from/);
      expect(src).toMatch(/biometric : UseBiometricResult/);
    }
  });

  it('单例注入判据具备判别力（页面多取一份实例 / composable 自取都必须被抓到）', () => {
    const page = read(PAGE);
    const doubled = page.replace('const biometric = useBiometric()', 'const biometric = useBiometric()\n    const extra = useBiometric()');
    expect([...doubled.matchAll(/=\s*useBiometric\(\)/g)]).toHaveLength(2);
    const selfTaken = read(GATE).replace("import type { UseBiometricResult } from '../../../composables/useBiometric'", "import { useBiometric } from '../../../composables/useBiometric'");
    expect(selfTaken).toMatch(/import \{[^}]*\buseBiometric\b[^}]*\} from/);
  });

  it('拆出物零孤儿 / 零死引用（harness 出事实；#779「import 了但文件不存在」回归锁）', () => {
    expect(h.orphanExtracts('login')).toEqual([]);
    expect(h.deadImports('login')).toEqual([]);
  });

  it('孤儿判据具备判别力（声明一个不存在的 composable 文件必须被判为幽灵）', () => {
    const injected = JSON.parse(JSON.stringify(h.MODULES));
    injected.login.files = injected.login.files.map((f) => (f.endsWith('useLoginForm.uts') ? 'pages/login/composables/useLoginFormX.uts' : f));
    const report = h.reconcile(injected, h.INFRA);
    expect(report.phantom.map((x) => x.file)).toContain('pages/login/composables/useLoginFormX.uts');
  });
});

describe('页面壳层零自持状态 + 模板符号存在性（T09–T12 口径；本票用解构故无需 .value 形态锁）', () => {
  it('页面 script 不自持任何状态与计算属性（无 ref< / reactive( / computed<）', () => {
    const script = pageScript();
    expect(script).not.toMatch(/\bref</);
    expect(script).not.toMatch(/\breactive\(/);
    expect(script).not.toMatch(/\bcomputed</);
  });

  it('uni 生命周期只在页面壳层注册（composable 不注册，T06/T07/T08 口径）', () => {
    const script = pageScript();
    for (const hook of ['onLoad(', 'onShow(', 'onUnload(']) expect(script).toContain(hook);
    for (const f of [FORM, GATE]) {
      const src = read(f);
      expect(src).not.toMatch(/^\s*onLoad\(/m);
      expect(src).not.toMatch(/^\s*onUnload\(/m);
      expect(src).not.toContain("@dcloudio/uni-app");
    }
  });

  it('页面消费的每个符号都在对应 composable 的显式结果类型内（防返回面漏字段）', () => {
    const page = read(PAGE);
    const formNames = destructuredNames(page, 'useLoginForm');
    const gateNames = destructuredNames(page, 'useBiometricGate');
    const formDeclared = declaredResultFields(read(FORM), 'UseLoginFormResult');
    const gateDeclared = declaredResultFields(read(GATE), 'UseBiometricGateResult');
    expect(formNames.length).toBeGreaterThan(25);
    expect(gateNames).toHaveLength(gateDeclared.length);
    expect(formNames.filter((n) => !formDeclared.includes(n))).toEqual([]);
    expect(gateNames.filter((n) => !gateDeclared.includes(n))).toEqual([]);
  });

  it('反向对账：显式结果类型里没有「页面不消费」的死字段（T05 消费面口径）', () => {
    const page = read(PAGE);
    const formDeclared = declaredResultFields(read(FORM), 'UseLoginFormResult');
    const gateDeclared = declaredResultFields(read(GATE), 'UseBiometricGateResult');
    expect(formDeclared.filter((n) => !destructuredNames(page, 'useLoginForm').includes(n))).toEqual([]);
    expect(gateDeclared.filter((n) => !destructuredNames(page, 'useBiometricGate').includes(n))).toEqual([]);
  });

  it('存在性对账具备判别力（解构名改一个 / 结果类型删一个字段都必须被抓到）', () => {
    const page = read(PAGE);
    const declared = declaredResultFields(read(FORM), 'UseLoginFormResult');
    const renamed = destructuredNames(page.replace('        captchaFailed,', '        captchaFailedX,'), 'useLoginForm');
    expect(renamed.filter((n) => !declared.includes(n))).toEqual(['captchaFailedX']);
    const dropped = declared.filter((n) => !destructuredNames(page.replace('        countdown,', ''), 'useLoginForm').includes(n));
    expect(dropped).toEqual(['countdown']);
  });

  it('模板绑定表达式里的根标识符全部由页面作用域提供（防解构改名 / 漏解构）', () => {
    const roots = templateRoots(pageTemplate());
    const scope = pageScope();
    expect(roots.length).toBeGreaterThan(8);
    expect(roots.filter((r) => !scope.has(r))).toEqual([]);
  });

  it('模板根标识符判据具备判别力（把一个绑定改成不存在的名字必须被抓到）', () => {
    const broken = pageTemplate().replace('{{ quickLoginLabel }}', '{{ quickLoginLabelX }}');
    const roots = templateRoots(broken);
    expect(roots.filter((r) => !pageScope().has(r))).toEqual(['quickLoginLabelX']);
  });

  it('壳层输入 handler 仍是 InputEvent 薄包装（`InputEvent` 只出现在 .uvue 侧，T11 形态决定 ②）', () => {
    const script = pageScript();
    // #2517：验证码一格按通道分流（手机/邮箱共用同一输入框），招聘者两格新增
    const handlers = ['onPhoneInput', 'onCodeInput', 'onUsernameInput', 'onPasswordInput', 'onEmailInput', 'onRecruiterAccountInput', 'onRecruiterPasswordInput', 'onCaptchaInput'];
    handlers.forEach((fn) => {
      expect(script).toMatch(new RegExp('function ' + fn + '\\(e : InputEvent\\) : void \\{'));
    });
    const direct = [['onPhoneInput', 'phone'], ['onUsernameInput', 'username'], ['onPasswordInput', 'password'], ['onEmailInput', 'email'], ['onRecruiterAccountInput', 'recruiterAccount'], ['onRecruiterPasswordInput', 'recruiterPassword'], ['onCaptchaInput', 'captchaValue']];
    direct.forEach(([fn, target]) => {
      expect(script).toMatch(new RegExp('function ' + fn + '\\(e : InputEvent\\) : void \\{\\s*' + target + '\\.value = e\\.detail\\.value'));
    });
    const code = fnBodyOf(script, 'onCodeInput');
    expect(code).toContain("if (mode.value == 'phone') {");
    expect(code).toContain('phoneCode.value = e.detail.value');
    expect(code).toContain('emailCode.value = e.detail.value');
    for (const f of [FORM, GATE]) {
      const src = read(f);
      // 「无 InputEvent 先例」= .uts 侧不得出现该**类型使用**（注释里提及它属文档说明，允许）
      expect(src).not.toMatch(/:\s*InputEvent\b/);
      expect(src).not.toContain('e.detail.value');
    }
  });
});

describe('门控面归属唯一（票面 ③「生物识别门控行为零改动」的结构面）', () => {
  it('四个门控动作只在 useBiometricGate.uts，页面与表单面都不再自持', () => {
    const page = read(PAGE);
    const form = read(FORM);
    const gate = read(GATE);
    for (const fn of ['initBiometricGate', 'onBiometricUnlock', 'onQuickLogin', 'toggleRemember']) {
      expect(fnBodyOf(gate, fn)).not.toBe('');
      expect(page).not.toContain('function ' + fn);
      expect(form).not.toContain('function ' + fn);
    }
    // 防「同一逻辑复制两份」：门控面的关键调用点在门控文件各出现一次
    for (const probe of ['biometric.authenticate(', 'loadSecureCredentials()', 'saveAccountOnly(cred.u)']) {
      expect([...gate.matchAll(new RegExp(probe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].length).toBeGreaterThan(0);
      expect(page).not.toContain(probe.replace('(', ''));
    }
  });

  it('quickLoginLabel / showedStored 的生成与消费分在两侧（模板读、门控写）', () => {
    expect(read(GATE)).toContain("const quickLoginLabel = computed<string>");
    expect(pageTemplate()).toContain('{{ quickLoginLabel }}');
    expect(pageTemplate()).toContain('showedStored && biometric.isSupported.value');
  });

  it('凭据抽象层的 import 只在两个 composable 里，页面壳层不碰存储与凭据', () => {
    const page = read(PAGE);
    expect(page).not.toContain('secureStorage');
    expect(read(GATE)).toContain("from '../../../utils/secureStorage'");
    expect(read(FORM)).toContain("from '../../../utils/secureStorage'");
  });
});

describe('零直发请求 + 域 api 出口（票面 ⑤：页面层不直接发请求）', () => {
  it('页面不 import 任何 api 模块（只经 composable）', () => {
    const page = read(PAGE);
    expect(page).not.toContain('api/auth');
    expect(page).not.toContain('api/request');
    expect(page).not.toMatch(/uni\.request\s*\(/);
  });

  it('两个 composable 都不直接调用 uni.request，请求面只来自 api/auth.uts', () => {
    for (const f of [FORM, GATE]) {
      const src = read(f);
      expect(src).not.toMatch(/uni\.request\s*\(/);
      expect(src).not.toContain("from '../../../api/request'");
    }
    expect(read(FORM)).toContain("import { sendCodeApi, getCaptchaApi } from '../../../api/auth'");
    // 门控面走 auth store（quickLogin），不自己发请求
    expect(read(GATE)).not.toContain("from '../../../api/auth'");
    expect(read(GATE)).toContain("from '../../../stores/auth'");
  });

  it('登录侧只消费 getCaptchaApi / sendCodeApi 两个域出口（register 专属出口不得回流登录页）', () => {
    const form = read(FORM);
    // #1879 起微信提交分支退役 ⇒ loginByWechat 不再是登录侧消费面（App 端链路归 #1482，见其票面）
    for (const fn of ['getCaptchaApi', 'sendCodeApi', 'loginByCode', 'login(']) {
      expect(form).toContain(fn);
    }
    for (const fn of ['registerApi', 'emailRegisterApi', 'sendPhoneCodeApi', 'resetPasswordApi', 'loginByWechat']) {
      expect(form).not.toContain(fn);
    }
  });

  it('getCaptchaApi 消费面按 DTO 取值（T12 #650 出口，裸索引不得回潮）', () => {
    const form = read(FORM);
    expect(form).toContain('const data = await getCaptchaApi()');
    expect(form).toContain('captchaId.value = data.id');
    expect(form).toContain('captchaImage.value = data.image');
    expect(form).not.toContain("data['id'] as string");
    expect(form).not.toContain("data['image'] as string");
  });

  it('sendCodeApi 以 purpose=login 消费（白名单理由「void 用法」由 #650 落锁，此处只锁登录侧调用形态）', () => {
    const body = fnBodyOf(read(FORM), 'onSendCode');
    expect(body).toContain("await sendCodeApi(target, channel, 'login', captchaId.value, captchaValue.value)");
    // 域出口仍是裸 `post` 透传（返回 UTSJSONObject，登录侧不落地返回值）
    expect(read(AUTH_API)).toMatch(/export function sendCodeApi\([^)]*\) : Promise<UTSJSONObject> \{/);
  });
});

describe('行为保持点（票面 ②：UI 像素级不变 / 表单行为逐字保持的机检面）', () => {
  const form = read(FORM);
  const tpl = pageTemplate();

  it('三种登录方式分支齐备，默认仍是手机号验证码（#1879 起微信档退役，不得回流）', () => {
    expect(form).toContain("const mode = ref<string>('phone')");
    // #2517：分支外层多了角色维度（学员验证码态 / 学员密码态 / 招聘者态）
    for (const probe of ['<template v-if="role == \'learner\' && mode != \'password\'">', '<template v-else-if="role == \'learner\'">', '<template v-else>']) {
      expect(tpl).toContain(probe);
    }
    expect(tpl).not.toContain("mode == 'wechat'");
    expect(tpl).toContain("{{ countdown > 0 ? countdown + 's' : '获取验证码' }}");
  });

  it('模式切换：同值短路 + 清倒计时 + 错次归零 + 收起人机验证行', () => {
    const sw = fnBodyOf(form, 'switchMode');
    expect(sw).toContain('if (m == mode.value) return');
    expect(sw).toContain('clearCountdownTimer()');
    expect(sw).toContain('countdown.value = 0');
    expect(sw).toContain('wrongAttempts.value = 0');
    // #2517：图形码改为延迟展开 ⇒ 切通道不再预拉图，而是收起已展开的验证行
    expect(sw).toContain('closeCaptcha()');
  });

  it('发送验证码：重入/倒计时拦截 → 人机验证延迟展开 → 图形验证码前置 → 通道校验 → 60s 倒计时 → 失败刷新图形验证码', () => {
    const body = fnBodyOf(form, 'onSendCode');
    expect(body).toContain('if (sendingCode.value || countdown.value > 0) return');
    // #2517：首次点击只展开验证行（不直接发码），再点才校验图形码
    expect(body).toContain('if (!captchaOpen.value) {');
    expect(body).toContain("uni.showToast({ title: '请先完成人机验证', icon: 'none' })");
    expect(body).toContain("uni.showToast({ title: '请先输入图形验证码', icon: 'none' })");
    expect(body).toContain('const err = validatePhoneNum(phone.value)');
    expect(body).toContain("uni.showToast({ title: '邮箱格式不正确', icon: 'none' })");
    expect(body).toContain("uni.showToast({ title: '验证码已发送，请查收', icon: 'none' })");
    expect(body).toContain("let msg = '验证码发送失败'");
    expect(body).toContain('startCountdown()');
    expect(fnBodyOf(form, 'startCountdown')).toContain('countdown.value = 60');
    expect(fnBodyOf(form, 'clearCountdownTimer')).toContain('const timer = countdownTimer');
  });

  it('三通道校验文案逐字仍在（手机 / 账号密码 / 邮箱；#1879 起微信放行分支随模式退役）', () => {
    const v = fnBodyOf(form, 'validate');
    expect(v).toContain("if (phoneCode.value.length != 6) return '请输入 6 位验证码'");
    expect(v).toContain("if (username.value.length == 0) return '请输入用户名或手机号'");
    // #1262：口令档由「只判下限」翻成 6-20 区间，文案与注册页 / 后端规则源逐字同形（同规则在 auth_service.go:401 另有一份内联判据）
    expect(v).toContain("if (password.value.length < 6 || password.value.length > 20) return '密码长度需为 6-20 位'");
    expect(v).not.toContain("mode.value == 'wechat'");
    expect(v).toContain("if (t.indexOf('@') <= 0 || t.indexOf('.') <= 0) return '邮箱格式不正确'");
    const pn = fnBodyOf(form, 'validatePhoneNum');
    expect(pn).toContain("if (p.length != 11) return '请输入 11 位手机号'");
    expect(pn).toContain("if (!p.startsWith('1')) return '手机号格式不正确'");
    // #1286：数字档此前是注释态。与 register / forgot 同族形态（正则带反斜杠），不新写第三种
    expect(pn).toContain("if (!/^\\d{11}$/.test(p)) return '手机号必须为数字'");
  });

  it('#1286：那行坏正则注释不得复活（照抄取消注释会把每个合法号码判成不合法）', () => {
    // ⚠️ 本条**刻意不走** `stripComments()`（与 ADR-0007「零命中锁该剥注释」的口径相反，理由要写下防被"顺手统一"）：
    // 那里被锁的 `captchaFailed` 是**解释另一件事**的合法注释，而 #1286 的交付物之一就是「删掉 `:177` 那行注释 ——
    // 留着就是下一个人的陷阱」（票面「怎么改」第 1 条）。⇒ 对这个字面量而言，**它出现在注释里本身就是缺陷**，
    // 注释在这里有红能力是判据而非误伤。行为侧另有双保险：`utils/authPreRequestValidationBehavior.test.js`
    // 的 A 组与 describe D 把「正则写回坏形态」当必红样本真跑，不依赖本条文本锁。
    expect(form).not.toContain('/^d{11}$/');
  });

  it('协议勾选：非 password 模式才拦截（账号密码登录不强制勾选）', () => {
    const body = fnBodyOf(form, 'onSubmit');
    expect(body).toContain("if (mode.value != 'password') {");
    expect(body).toContain("const errAgree = agreed.value == false ? '请先同意用户协议和隐私政策' : ''");
    // #2517：协议行只在学员侧出现（招聘者态无协议勾选）
    expect(tpl).toContain("v-if=\"role == 'learner' && mode != 'password'\"");
  });

  it('提交：三路分派 + 凭据落地三态 + 失败累计验证码错次（#1879 起微信分支退役）', () => {
    const body = fnBodyOf(form, 'onSubmit');
    expect(body).toContain("if (mode.value == 'phone') {");
    expect(body).toContain('await auth.loginByCode({');
    expect(body).not.toContain('loginByWechat');
    expect(body).toContain('await auth.login({');
    expect(body).toContain('if (biometric.isSupported.value) {');
    expect(body).toContain('saveAccountOnly(uname)');
    expect(body).toContain('clearSecureCredentials()');
    expect(body).toContain("if (mode.value != 'password') {");
    expect(body).toContain("if (m.indexOf('验证码') >= 0)");
    expect(body).toContain('wrongAttempts.value += 1');
    expect(body).toContain("let msg = '登录失败，请重试'");
  });

  it('成功跳转两分支：新用户先到完善资料页、老用户进首页（含延时逐字）——#1478 起出口在 utils/loginOutlet.uts', () => {
    // 断言面从「表单 composable 内的局部函数」平移到「共享出口文件」，六处字面量逐字仍在。
    // ⚠️ 这里**刻意不用** `fnBodyOf()`：它是为「4 空格收尾的局部函数」写的，对顶层函数会在
    // `    } else {` 那行提前截断（老用户分支整块拿不到）⇒ 断言会退化成恒真的一半。共享出口是
    // 顶层函数，整文件文本就是它的函数体面，直接按文件断言更强（改坏任一字面量必红）。
    const outlet = read(OUTLET);
    // 登录页不再自持那份实现（否则就是第二套跳转）
    expect(form).not.toContain('function afterLoginSuccess');
    expect(outlet).toContain('export function afterLoginSuccess(isNew : boolean) : void {');
    expect(outlet).toContain("uni.showToast({ title: '已为您自动注册账号', icon: 'none', duration: 1500 })");
    // #2757：新用户直接到证件选择页（#1478 判据 4 不变；完善资料中转页已下线）
    expect(outlet).toContain("uni.reLaunch({ url: '/pages/guide/choose-cert' })");
    expect(outlet).toContain("uni.showToast({ title: '登录成功', icon: 'success', duration: 1000 })");
    expect(outlet).toContain("uni.reLaunch({ url: '/pages/dashboard/dashboard' })");
    expect(outlet).toContain('}, 800)');
    expect(outlet).toContain('}, 500)');
    // 判别力：新出口在出口文件里**恰好一处**（多一处 = 分叉被人复制，少一处 = 票面判据 4 被破）
    const chooseCertAt = (src) => [...src.matchAll(/\/pages\/guide\/choose-cert/g)].length;
    expect(chooseCertAt(outlet)).toBe(1);
    expect(chooseCertAt(outlet.replace("uni.reLaunch({ url: '/pages/guide/choose-cert' })", "uni.reLaunch({ url: '/pages/dashboard/dashboard' })"))).toBe(0);
    // 完善资料页已下线：出口不得再引用它
    expect(outlet).not.toContain('profile-setup');
  });

  it('主按钮文案两态与验证码提示三档逐字仍在（#1879 起微信态随模式退役）', () => {
    const btn = form.slice(form.indexOf('const btnText = computed<string>'));
    expect(btn).toContain("if (loading.value) return '登录中...'");
    expect(btn).not.toContain('微信一键登录');
    expect(btn).toContain("return '登 录'");
    const hint = form.slice(form.indexOf('const codeHint = computed<string>'));
    expect(hint).toContain("return '验证码错误次数过多，请点击获取验证码重新发送'");
    expect(hint).toContain("return '验证码错误，还可再试 ' + (5 - wrongAttempts.value) + ' 次'");
    expect(hint).toContain("return '6 位数字验证码，5 分钟内有效'");
  });

  it('两个跳转入口 + 招聘者同页真实登录 + 键盘「完成」= 提交', () => {
    expect(fnBodyOf(form, 'goRegister')).toContain("uni.navigateTo({ url: '/pages/register/register' })");
    expect(fnBodyOf(form, 'goForgotPassword')).toContain("uni.navigateTo({ url: '/pages/forgot-password/forgot-password' })");
    // #2517：招聘者入口由「跳独立页」改为同页真实 B 端登录（旧独立页保留，只服务 401 角色化出口）
    const rec = fnBodyOf(form, 'submitRecruiter');
    expect(rec).toContain('await auth.loginAsRecruiter({');
    expect(rec).toContain("uni.reLaunch({ url: '/pages/recruiter/home' })");
    expect(form).not.toContain("'/pages/recruiter/login'");
    expect(fnBodyOf(form, 'onConfirm')).toContain('onSubmit()');
  });

  it('生命周期：onLoad 已登录门控 → 门控初始化；onUnload 清倒计时（#2517 起图形码延迟加载）', () => {
    const script = pageScript();
    expect(script).toContain('auth.restoreFromStorage()');
    expect(script).toContain('if (auth.isLoggedIn.value)');
    // 已登录门控的落地必须走身份分流（招聘者会话不得从登录页被二次送进学员端）
    expect(script).toContain('uni.reLaunch({ url: landingPathForActiveRole() })');
    expect(script).toContain('const safeArea = useSafeArea()');
    expect(script).not.toContain('getSystemInfoSync');
    expect(script).toContain('initBiometricGate()');
    // 图形码改为点「获取验证码」时才拉图 ⇒ 页面壳层不再预拉
    expect(script).not.toContain('loadCaptcha');
    expect(script).toMatch(/onUnload\(\(\) => \{\s*clearCountdownTimer\(\)/);
  });

  it('行为保持点判据具备判别力（改坏一处必红的抽样：password 模式的凭据分叉被删即红）', () => {
    const broken = form.replace('if (biometric.isSupported.value) {', 'if (false) {');
    expect(broken).not.toBe(form);
    expect(fnBodyOf(broken, 'onSubmit')).not.toContain('if (biometric.isSupported.value) {');
  });

  it('#1262 / #1286 两处文本锁具备判别力（真源退回术前形态，两条锁必须抓空）', () => {
    const preDigit = form.replace("if (!/^\\d{11}$/.test(p)) return '手机号必须为数字'", '// if (!/^d{11}$/.test(p))');
    expect(preDigit).not.toBe(form);
    expect(fnBodyOf(preDigit, 'validatePhoneNum')).not.toContain('手机号必须为数字');
    expect(preDigit).toContain('/^d{11}$/');
    const prePwd = form.replace("if (password.value.length < 6 || password.value.length > 20) return '密码长度需为 6-20 位'", "if (password.value.length < 6) return '密码至少 6 位'");
    expect(prePwd).not.toBe(form);
    expect(fnBodyOf(prePwd, 'validate')).not.toContain('密码长度需为 6-20 位');
  });
});
