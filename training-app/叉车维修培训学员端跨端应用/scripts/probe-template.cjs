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
 * ── 契约（mp-observe-runner.cjs:193-206 强校验）─────────────────────
 *   module.exports = async (mp, ctx) => result
 *   mp  = automator MiniProgram 实例（switchTab / reLaunch / evaluate / $ / $$ / screenshot）
 *   ctx = { ws, screenshot }（screenshot 是 mp-observe.ps1 -Screenshot 的路径或 null）
 *   result 必须可 JSON 序列化，原样进 payload.probe。
 *
 * ── 跑法 ────────────────────────────────────────────────────────────
 *   pwsh scripts/mp-observe.ps1 -Project <abs>\unpackage\dist\build\mp-weixin -Probe .ci-verify\probe-<票号>.cjs
 *   # 迭代期别加 -Close（#3073 实测 9 s vs 73 s）；收尾/拆树前那一轮才加。
 *
 * ── 铁律 ────────────────────────────────────────────────────────────
 *   · 只读 + 派发事件，不改业务状态；跑完把页面 reLaunch 回首页。
 *   · 不要硬编码短名、不要硬编码 $children 下标（先 dump / 按暴露方法找）。
 *   · 交互类必须留**阳性对照**（同一 session 内「该发生的发生了」与「不该发生的不发生」各一条），
 *     只验一半就写 PASS = 假 PASS（dev-loop「页面观测三档」）。
 */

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

/** 量几何：必须 .in($scope)。判可见要判 height > 0（display:none 回 {top:0,height:0} 这个真值）。 */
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
 * 主探针。改这里，别改上面三个 helper —— 它们是三条硬约束的落点。
 */
module.exports = async function probe(mp, ctx) {
  const out = { steps: [], ok: false };

  // ① 先看清楚在哪一页、有哪些子组件（不要跳过）
  const pageInfo = await getPageVm(mp);
  out.page = pageInfo;

  // ② 找目标组件（按暴露方法找，稳过按名字找）
  const idx = await findChildIndex(mp, ['insertMention', 'clear'], null);
  out.childIndex = idx;
  if (idx < 0) {
    out.steps.push({ step: 'find-child', ok: false, detail: '按暴露方法没找到目标组件；看 out.page.children 里的 methods 重新挑' });
    return out;
  }

  // ③ 改事件之前先 dump 短名（换构建就会变）
  out.handlers = await dumpHandlers(mp, idx);

  // ④ 读状态（换成你要的短名；先 dump 再挑）
  out.state = await readScope(mp, idx, []);

  // ⑤ 量几何（需要时；一定要 .in($scope)，判 height > 0）
  // out.geometry = await rectInComponent(mp, idx, '.some-class');

  // ⑥ 派发事件（短名 → 方法名 → 调用；注意各 handler 的参数形态不同，见方法文档「参数形态」表）
  // await mp.evaluate(function (p) {
  //   var pages = getCurrentPages();
  //   var sc = pages[pages.length - 1].$vm.$children[p.idx].$scope;
  //   sc[sc.data[p.key]]('bare-string-arg');
  // }, { idx: idx, key: 'k' });

  // ⑦ 阳性对照：同一 session 内验证「该变的变了」与「不该变的没变」
  // out.control = { positive: ..., negative: ... };

  out.ok = true;
  return out;
};
