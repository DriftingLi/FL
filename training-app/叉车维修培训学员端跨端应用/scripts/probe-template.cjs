#!/usr/bin/env node
'use strict';

/**
 * probe-template.cjs —— 小程序 B 档探针骨架（复制到 .ci-verify/probe-<票号>.cjs 后改）。
 *
 * 为什么入仓（#3073 retro #4）：`.ci-verify/` 被 .gitignore 覆盖 ⇒ 探针每票重写。
 * #3073 收口一票写了 22 个探针文件、17 次重写，interact 系列 10 版 —— 全是在重踩同样三个坑。
 * 这个文件把方法文档（docs/design/20261120-小程序端自动化取证方法（miniprogram-automator）.md）
 * 的三条硬约束做进骨架，照抄即可，不必重新发现。
 *
 * ── 用之前先读方法全文（硬性，别跳）──────────────────────────────────
 *   D:\FL\training-app\叉车维修培训学员端跨端应用\docs\design\20261120-小程序端自动化取证方法（miniprogram-automator）.md
 * 读完的标准是能说出下面三条；说不出就是没读：
 *   ① 可达性三层：page.$ / page.selectComponent 都只覆盖**页面作用域**，
 *      自定义组件内部节点与事件对它们不可见（实测 count=0 / 返回 false）；
 *      只有 getCurrentPages() 末页的 $vm（uni-app x 实例）进得去。
 *   ② 短名 → 方法名 → 调用：编译产物把 handler 挂在 $scope.data 的短名上
 *      （f/g/h…，值是 e0_54 这类），短名每次构建都重编号 ⇒ **永远先 dump，别猜键**。
 *   ③ 量几何先 .in($scope)：wx.createSelectorQuery() 不带 .in(scope) 是页面作用域，
 *      进不到自定义组件，读数一路空 —— 别据此下「没有 rect API」的结论。
 *
 * ── 契约（mp-observe-runner.cjs:229-243 强校验）─────────────────────
 *   module.exports = async (mp, ctx) => result
 *   mp  = automator MiniProgram 实例（switchTab / reLaunch / evaluate / $ / $$ / screenshot）
 *   ctx = { ws, screenshot }
 *         ⚠️ **screenshot 是 mp-observe.ps1 -Screenshot 的输出路径字符串（或 null），不是函数。**
 *         写成 ctx.screenshot(name) 会抛 TypeError: ctx.screenshot is not a function（#3137 实测）。
 *         要拍自定义文件名：path.join(path.dirname(path.resolve(ctx.screenshot)), 'x.png') 再自己调
 *         mp.screenshot({ path: file })。
 *   result 必须可 JSON 序列化，原样进 payload.probe。
 *
 * ── 跑法 ────────────────────────────────────────────────────────────
 *   pwsh scripts/mp-observe.ps1 -Project <abs>\unpackage\dist\build\mp-weixin -Probe .ci-verify\probe-<票号>.cjs
 *   # 迭代期别加 -Close（#3073 实测 9 s vs 73 s）；收尾/拆树前那一轮才加。
 *   # ⚠️ 路径是 dist\\build\\mp-weixin（发行产物），不是 dist\\dev\\mp-weixin：
 *   #    -CompileOnly 流程（hx:run.ps1 -CompileOnly）不产出 dev 目录，dist/dev 里只有 .sourcemap/.tsc/.uvue
 *   #    + 一份可能极旧的 mp-weixin（#3137 实测：12-05 的旧产物仍在，照它观测等于验旧代码）。
 *   #    要观测就得先跑 npm run build:mp-weixin-buildonly 拿 build 产物。
 *
 * ── 铁律 ────────────────────────────────────────────────────────────
 *   · 只读 + 派发事件，不改业务状态；跑完把页面 reLaunch 回首页。
 *   · 不要硬编码短名、不要硬编码 $children 下标（先 dump / 按暴露方法找）。
 *   · **每一次 automator 调用都单独包 guard()**（见下）：runner 把整个 probe 段包在一个
 *     try/catch 里（mp-observe-runner.cjs:229-243），**任何一处超时/抛错都会把整轮判成
 *     probe-failed、前面的读数全部作废**（#3137 实测：两版探针各因一处 wx.createSelectorQuery
 *     超时被整轮丢弃，224s / 183s 白付）。逐调用计时 + 容错后同一套逻辑 53s 一次通过。
 *   · 交互类必须留**阳性对照**（同一 session 内「该发生的发生了」与「不该发生的不发生」各一条），
 *     只验一半就写 PASS = 假 PASS（dev-loop「页面观测三档」）。
 *
 * ── 第四条硬约束：读样式只能走 tag 选择器（2026-12-12，#3241/#3243 实测）──
 *   · automator 0.13.0 的 Element **只认 tag**：page.$('view') / page.$('text') 有，page.$('.cls')
 *     一律 NOT_FOUND、page.$$('.cls') 恒为 0（同一时刻 view/text 取得到 ⇒ 不是页面没渲染）。
 *   · `wx.createSelectorQuery().fields({ computedStyle })` 经 mp.evaluate 必报
 *     `Uncaught Error: An object could not be cloned`（返回值必须可结构化克隆，样式对象回不来）。
 *   ⇒ 读字号/颜色一律 `readTextFonts()`（本文件已 require，实现在 mp-observe-readers.cjs）。
 *   ⇒ 设备档位（320/375/768）自动化切不了：mp.CDP 报 `domain Emulation not supported`，
 *     automator 无档位 API ⇒ 人工在工具栏切机型、每档跑一次，读数里带 readDeviceInfo()。
 */

/**
 * 逐调用容错 + 计时（#3137 实测，**必用**）。
 *
 * 为什么必须在每次 automator 调用外面各包一层：runner 对 probe 段只有一个 try/catch
 * （mp-observe-runner.cjs:229-243），任何一次调用抛错/超时都会把整轮判成 probe-failed，
 * 前面已经拿到的读数一起作废。典型触发：`wx.createSelectorQuery()`（见 rectInComponent 的警告）。
 *
 * 用法：`const p = await guard(out, 'currentPage', () => mp.currentPage())`
 *   —— 失败返回 undefined 而**不再抛**，后面的步骤照常跑完，读数里留下哪一次失败、耗时多少。
 *
 * @param out  主探针的 result 对象；需带 `calls: []` 数组
 * @param name 记账名（建议 <动词>:<对象>，如 'navigateTo:index'）
 * @param fn   真正发起调用的无参函数
 */
async function guard(out, name, fn) {
  const t0 = Date.now();
  try {
    const v = await fn();
    out.calls.push({ name, ok: true, ms: Date.now() - t0 });
    return v;
  } catch (e) {
    out.calls.push({ name, ok: false, ms: Date.now() - t0, error: e && e.message });
    return undefined;
  }
}

// 公共读数器：tag 遍历读字号 + 设备档（坑位见 mp-observe-readers.cjs 文件头）。
// 按候选路径找，复制到 .ci-verify/ 也不用改这一行：
//   scripts/（原地调试） / .ci-verify 在工程根 / .ci-verify 在仓根
const { readTextFonts, readDeviceInfo } = (function () {
  const p = require('path');
  const candidates = [
    './mp-observe-readers.cjs',
    p.join(__dirname, '..', 'scripts', 'mp-observe-readers.cjs'),
    p.join(__dirname, '..', '..', 'scripts', 'mp-observe-readers.cjs')
  ];
  for (const c of candidates) {
    try { return require(c); } catch (e) {}
  }
  throw new Error('找不到 mp-observe-readers.cjs（本文件在 ' + __dirname + ' 下）');
})();

/** 取当前页的 uni-app x 运行时实例（页面的 $vm）。 */
async function getPageVm(mp) {
  const raw = await mp.evaluate(function () {
    var pages = getCurrentPages();
    var pg = pages[pages.length - 1];
    if (!pg || !pg.$vm) return null;
    var vm = pg.$vm;
    return JSON.stringify({
      path: pg.route || pg.__route__ || null,
      children: (vm.$children || []).map(function (c) {
        // $options.name 常为 null（uni-app x 编译产物），名字在 $.type.__name；两者都带上便于识别
        return {
          name: (c.$options && c.$options.name) || (c.$ && c.$.type && c.$.type.__name) || null,
          methods: Object.keys(c).filter(function (k) { return typeof c[k] === 'function' && k.charAt(0) !== '$'; }).slice(0, 40)
        };
      })
    });
  });
  return raw ? JSON.parse(raw) : null;
}

/**
 * 找一个组件实例：优先按「暴露的方法名」匹配（方法文档：按暴露方法找比按名字找稳），
 * 退化到组件名包含 givenName。返回下标；找不到给 -1。
 */
async function findChildIndex(mp, probeMethods, namePart) {
  const raw = await mp.evaluate(function (p) {
    var pages = getCurrentPages();
    var pg = pages[pages.length - 1];
    if (!pg || !pg.$vm || !pg.$vm.$children) return -1;
    var kids = pg.$vm.$children;
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      var hit = p.methods.every(function (m) { return typeof c[m] === 'function'; });
      if (hit) return i;
      var n = (c.$options && c.$options.name) || (c.$ && c.$.type && c.$.type.__name) || '';
      if (p.namePart && String(n).indexOf(p.namePart) >= 0) return i;
    }
    return -1;
  }, { methods: probeMethods || [], namePart: namePart || null });
  return typeof raw === 'number' ? raw : -1;
}

/** dump 组件 $scope.data 里所有函数型键（短名 → 方法名）。改事件前必跑。 */
async function dumpHandlers(mp, childIndex) {
  const raw = await mp.evaluate(function (idx) {
    var pages = getCurrentPages();
    var vm = pages[pages.length - 1].$vm.$children[idx];
    if (!vm || !vm.$scope) return '{}';
    var d = vm.$scope.data, out = {};
    Object.keys(d).forEach(function (k) { if (typeof d[k] === 'function') out[k] = d[k]; });
    return JSON.stringify(out);
  }, childIndex);
  return JSON.parse(raw || '{}');
}

/** 读组件内渲染用字段（只读渲染值是安全的；短名跨构建会变，按需 dump 后挑）。 */
async function readScope(mp, childIndex, keys) {
  const raw = await mp.evaluate(function (p) {
    var pages = getCurrentPages();
    var vm = pages[pages.length - 1].$vm.$children[p.idx];
    if (!vm || !vm.$scope) return '{}';
    var d = vm.$scope.data, out = {};
    p.keys.forEach(function (k) { out[k] = d[k] === undefined ? null : d[k]; });
    return JSON.stringify(out);
  }, { idx: childIndex, keys: keys });
  return JSON.parse(raw || '{}');
}

/**
 * 量几何：必须 .in($scope)。判可见要判 height > 0（display:none 回 {top:0,height:0} 这个真值）。
 *
 * ⚠️ **uni-app x 产物上这条路大概率超时**（#3137 实测：`wx.createSelectorQuery().boundingClientRect()`
 * 在 `pages/login/login` 上反复回 `timeout waiting for automator response`，连套 guard 也只拿到
 * 'timeout'）。别据此下「没有 rect API」的结论，也别为了它把整轮观测拖死：
 *   · 只在**被测页确实是常规 wxml 结构**时用；元素几何不确定就走截图人工判读（见文件尾提示）；
 *   · 一定要用就包 guard，且在探针的 `steps` 里把它标成 best-effort，不参与 ok 判定。
 */
async function rectInComponent(mp, childIndex, selector) {
  const raw = await mp.evaluate(function (p) {
    var pages = getCurrentPages();
    var vm = pages[pages.length - 1].$vm.$children[p.idx];
    if (!vm || !vm.$scope) return JSON.stringify({ error: 'no-scope' });
    return new Promise(function (resolve) {
      var q = wx.createSelectorQuery().in(vm.$scope);
      q.select(p.sel).boundingClientRect();
      q.exec(function (arr) {
        var r = arr && arr[0];
        resolve(JSON.stringify({ rect: r ? { top: r.top, height: r.height, left: r.left, width: r.width } : null, raw: arr }));
      });
    });
  }, { idx: childIndex, sel: selector });
  return JSON.parse(raw);
}

/**
 * 主探针。改这里，别改上面的 helper —— 它们是三条硬约束与逐调用容错的落点。
 *
 * out 的两个约定字段：
 *   calls = guard() 的记账（每次 automator 调用的成败与耗时，失败也在这里看到）
 *   steps = 你要断言的「事实 + 结论」，ok 由 steps 全绿决定
 */
module.exports = async function probe(mp, ctx) {
  const out = { calls: [], steps: [], ok: false };
  const push = (step, ok, detail) => out.steps.push({ step, ok, detail });

  // ⓪ 冷启动落点（B 档 PASS 判据②：看着的那一页就是要改的那一页）
  const coldPath = await guard(out, 'currentPage:cold', async () => {
    const p = await mp.currentPage();
    return p && p.path ? p.path : null;
  });
  push('cold-start-page', !!coldPath, 'currentPage=' + coldPath);

  // ① 先看清楚在哪一页、有哪些子组件（不要跳过）
  const pageInfo = await guard(out, 'getPageVm', () => getPageVm(mp));
  out.page = pageInfo === undefined ? null : pageInfo;

  // ② 找目标组件（按暴露方法找，稳过按名字找）
  const idxFound = await guard(out, 'findChildIndex', () => findChildIndex(mp, ['insertMention', 'clear'], null));
  const idx = typeof idxFound === 'number' ? idxFound : -1;
  out.childIndex = idx;
  if (idx < 0) {
    push('find-child', false, '按暴露方法没找到目标组件；看 out.page.children 里的 methods 重新挑');
    out.ok = false;
    return out;
  }
  push('find-child', true, 'childIndex=' + idx);

  // ③ 改事件之前先 dump 短名（换构建就会变）
  out.handlers = await guard(out, 'dumpHandlers', () => dumpHandlers(mp, idx)) || {};

  // ④ 读状态（换成你要的短名；先 dump 再挑）
  out.state = await guard(out, 'readScope', () => readScope(mp, idx, [])) || {};

  // ④′ 读字号（UI 类改动的常用读数；class 选择器不可用，只能 tag 遍历）
  //     out.device = 会话设备档（320/375/768 要人工切机型，每档跑一次）
  //     out.fonts.hist = { '14px': 34, '16px': 8, ... }；跨档取同一页对比即可判「字号有没有漂」
  //     传 mp 不传 page：readTextFonts 自己重取当前页（页面栈一动 page 句柄就失效）
  out.device = await guard(out, 'deviceInfo', () => readDeviceInfo(mp));
  out.fonts = await guard(out, 'readTextFonts', () => readTextFonts(mp, { max: 120 }));

  // ⑤ 量几何（需要时；一定要 .in($scope)，判 height > 0；**best-effort，不参与 ok**）
  // out.geometry = await guard(out, 'rectInComponent', () => rectInComponent(mp, idx, '.some-class'));

  // ⑥ 派发事件（短名 → 方法名 → 调用；注意各 handler 的参数形态不同，见方法文档「参数形态」表）
  // await guard(out, 'dispatch:change', () => mp.evaluate(function (p) {
  //   var pages = getCurrentPages();
  //   var sc = pages[pages.length - 1].$vm.$children[p.idx].$scope;
  //   sc[sc.data[p.key]]('bare-string-arg');
  // }, { idx: idx, key: 'k' }));

  // ⑦ 阳性对照：同一 session 内验证「该变的变了」与「不该变的没变」
  // out.control = { positive: ..., negative: ... };

  // ⑧ 截图：用 ctx.screenshot（路径字符串）所在的目录，自己起文件名
  // if (ctx && ctx.screenshot) {
  //   const base = require('path').dirname(require('path').resolve(ctx.screenshot));
  //   const file = require('path').join(base, 'probe-<票号>-<页>.png');
  //   await guard(out, 'screenshot:<页>', () => mp.screenshot({ path: file }));
  //   out.shots = [file];
  // }

  out.ok = out.steps.every(function (s) { return s.ok; });
  return out;
};
