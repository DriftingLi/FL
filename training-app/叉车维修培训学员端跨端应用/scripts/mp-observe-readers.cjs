#!/usr/bin/env node
'use strict';

/**
 * mp-observe-readers.cjs —— B 档探针的公共读数器（runner 内置探针与 probe-template 共用）。
 *
 * 为什么单独一个文件：这两段读数在 2026-12-12（#3241 / #3243 B3/B4 页面观测复跑）被
 * 反复重写四次才跑通，落点只有两个坑，但每个坑都长得像「API 不存在」：
 *
 * ── 坑 1：automator 0.13.0 的 Element **只认 tag 选择器，不认 class** ──
 *   page.$('view') / page.$('text') → FOUND
 *   page.$('.container') / page.$$('.container') → NOT_FOUND / 0
 *   （不是「页面没渲染」：同一时刻 view/text 都取得到。）
 *   ⇒ 读字号只能 `page.$$('text')` 遍历，再逐元素 el.style('font-size')。
 *
 * ── 坑 2：wx.createSelectorQuery().fields({ computedStyle }) 跨不过 automator 作用域 ──
 *   经 mp.evaluate 调用时必报 `Uncaught Error: An object could not be cloned`；
 *   mp.evaluate 的实现是 App.callFunction{functionDeclaration,args}，返回值必须可结构化克隆，
 *   所以 DOMRect / 样式对象 / undefined 都回不来。能回传的只有字符串与原始值。
 *   ⇒ 要么「回调里自己 JSON.stringify 落 globalThis，再由第二次 evaluate 读字符串」，
 *     要么（推荐）走 Element API：结果在 automator 进程内解析，不受克隆限制。
 *   ⇒ wxml 侧的 `fields({computedStyle})` 不是不可用，是**只在这些场景下**：
 *     用 rectInComponent 那种「.in($scope) + JSON 回字符串」写法（见 probe-template.cjs）。
 *
 * ── 设备档位：自动化切不了（2026-12-12 实测）──
 *   mp.CDP().sendCommand('Emulation','setDeviceMetricsOverride', …) → `domain Emulation not supported`
 *   automator 0.13.0 无档位 API；cli.bat 无 device 子命令。
 *   ⇒ 320 / 375 / 768 这种多档读数只能**人工在开发者工具栏切机型**，每切一档跑一次本读数器。
 *   ⇒ 会话当前档用 readDeviceInfo() 拿（含 windowWidth / pixelRatio / model），写进读数里。
 */

/**
 * 读会话当前设备档（字号观测必须带这一行，否则读数无法归因到某一档）。
 * @returns {Promise<{windowWidth?:number, windowHeight?:number, pixelRatio?:number,
 *                    fontSizeSetting?:number, platform?:string, model?:string, system?:string}|null>}
 */
async function readDeviceInfo(mp) {
  const raw = await mp.evaluate(function () {
    var w = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    var d = wx.getDeviceInfo ? wx.getDeviceInfo() : {};
    // 只能回字符串：见文件头坑 2
    return JSON.stringify({
      windowWidth: w.windowWidth, windowHeight: w.windowHeight, pixelRatio: w.pixelRatio,
      fontSizeSetting: w.fontSizeSetting, platform: d.platform, model: d.model, system: d.system
    });
  });
  if (typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

/**
 * 按 tag 遍历读页面所有 text 节点的 computed 字号，返回直方图 + 样例。
 *
 * 为什么是 tag 遍历：见文件头坑 1（class 选择器一律 NOT_FOUND）。
 * 为什么不用 fields({computedStyle})：见文件头坑 2（必报 could not be cloned）。
 *
 * 每次调用约 3 次 automator 往返/节点 ⇒ 默认只读前 120 个节点（首页/列表页足够看出分布）。
 * 调用方**必须**自己在外层包 guard：任一节点超时不该毁掉整轮读数。
 *
 * @param page    automator Page（mp.currentPage()）
 * @param [opts]  { max?: number 最多读几个节点（默认 120）; textLen?: number 样例截断长度（默认 18）;
 *                  minSamples?: number 样例上限（默认 30） }
 * @returns {Promise<{total:number, read:number, hist:Object<string,number>,
 *                    samples:Array<{fs:string, lh:string, t:string}>}>}
 */
// MiniProgram 与 Page 的判别（automator 0.13.0 out/MiniProgram.js / out/Page.js 实测原型）：
//   MiniProgram: pageStack / currentPage / reLaunch / switchTab / evaluate / screenshot
//   Page:        waitFor / $ / $$ / data / setData / callMethod
// 用 pageStack 判别最稳（Page 上没有同名方法）。
function isMiniProgram(x) {
  return !!x && typeof x.currentPage === 'function' && typeof x.pageStack === 'function';
}

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

/**
 * 按 tag 遍历读页面所有 text 节点的 computed 字号，返回直方图 + 样例。
 *
 * 为什么是 tag 遍历：见文件头坑 1（class 选择器一律 NOT_FOUND）。
 * 为什么不用 fields({computedStyle})：见文件头坑 2（必报 could not be cloned）。
 *
 * ⚠️ 传 **mp**（MiniProgram 实例）而不是 page：三个页观测复跑都栽在同一处 ——
 * 拿到 page 句柄之后页面又跳了一次（登录态恢复后 reLaunch、tab 自动切换），
 * 后续 $$/style/data 全报 `page is not on top of page stack` / `page node not found`。
 * 传 mp 时本函数自己在每次尝试前重取 currentPage，句柄失效就重取一次再跑。
 *
 * @param mpOrPage MiniProgram 实例（推荐）或已取好的 Page（兼容老探针）
 * @param [opts]   { max?: 最多读几个节点（默认 120）; textLen?: 样例截断（默认 18）;
 *                   maxSamples?: 样例上限（默认 30）; attempts?: 整轮重试次数（默认 2） }
 * @returns {Promise<{total:number, read:number, hist:Object<string,number>,
 *                    samples:Array<{fs:string, lh:string, t:string}>, attempts?:number}>}
 */
async function readTextFonts(mpOrPage, opts) {
  const max = Math.max(1, (opts && opts.max) || 120);
  const textLen = Math.max(0, (opts && opts.textLen) || 18);
  const maxSamples = Math.max(1, (opts && opts.maxSamples) || 30);
  const attempts = Math.max(1, (opts && opts.attempts) || 2);

  const mp = isMiniProgram(mpOrPage) ? mpOrPage : null;
  let lastErr = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    // 每轮都重取当前页：句柄随页面栈变化失效（不是「读不到字号」）
    const page = mp ? await mp.currentPage() : mpOrPage;
    try {
      const els = await page.$$('text');
      const total = els ? els.length : 0;
      const hist = {};
      const samples = [];
      for (let i = 0; i < Math.min(total, max); i++) {
        const el = els[i];
        let fs = null;
        try { fs = await el.style('font-size'); } catch (e) { continue; }
        if (!fs) continue;
        let lh = '';
        try { lh = (await el.style('line-height')) || ''; } catch (e) {}
        let txt = '';
        try {
          const t = await el.text();
          txt = typeof t === 'string' ? t.slice(0, textLen) : '';
        } catch (e) {}
        hist[fs] = (hist[fs] || 0) + 1;
        if (samples.length < maxSamples) samples.push({ fs: fs, lh: lh, t: txt });
      }
      return { total: total, read: Math.min(total, max), hist: hist, samples: samples, attempts: attempt, page: page && page.path };
    } catch (e) {
      lastErr = e;
      if (attempt < attempts) await sleep(600);
    }
  }
  throw lastErr || new Error('readTextFonts failed');
}

module.exports = { readDeviceInfo: readDeviceInfo, readTextFonts: readTextFonts };
