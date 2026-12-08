/**
 * 适老化批 1 的**产物级两条判据**的源码扫描器（#3164 / spec §2.3 + §2.1）。
 *
 * 为什么要有它：spec §5.1 的两条读数「产物 page-meta = 61」「rem-only-in-calc = OK」
 * 原先没有仓内实现（扫描脚本是一次性会话产物）⇒ 批 1 之后无人能复现，等于一次性断言。
 * 本模块把它们变成可复跑的纯函数，契约在 uvueFontScaleAdoptionContract.test.js。
 *
 * 两条判据：
 *   ① page-meta：pages.json 里登记的**每个页面**，其 .uvue 的 <template> 首节点必须是
 *      <page-meta root-font-size="system" page-font-size="system">。
 *      微信只在**首节点**读 page-meta；编译器不自动注入（spec §2.3）。
 *   ② rem-only-in-calc：全仓 .uvue 的 <style> 里，任何 `Nrem` 必须落在 calc(...) 里。
 *      裸 rem 是 App 端硬错（[plugin:uni:app-uvue-css] ERROR: property value ... 1rem
 *      is not supported for font-size），也是「不经 calc 就拿系统字号」的未定义行为。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT, listUvue, readSource, styleTextOf, templateOf, stripCssComments, stripHtmlComments } = require('./uvueTemplateScan');

/** pages.json 的全部页面（主包 + 分包），返回仓根相对的 .uvue 路径。 */
function routeFiles() {
  const raw = fs.readFileSync(path.join(ROOT, 'pages.json'), 'utf8').replace(/^\uFEFF/, '');
  const json = JSON.parse(raw);
  const main = (json.pages || []).map((p) => p.path);
  const sub = (json.subPackages || []).flatMap((sp) => (sp.pages || []).map((p) => sp.root + '/' + p.path));
  return main.concat(sub).map((r) => r + '.uvue');
}

const PAGE_META_RE = /^\s*<page-meta\b[^>]*>/;

/**
 * ① 单页判据：首节点是不是带两个 system 属性的 page-meta。
 * 注释不算节点（HTML 注释先剥掉）—— 否则「首行是说明注释」的页会被误判成没落 page-meta。
 */
function firstNodeIsPageMeta(source) {
  const tpl = stripHtmlComments(templateOf(source));
  const first = tpl.replace(/^<template[^>]*>/, '').split('\n').find((line) => line.trim().length > 0) || '';
  if (!PAGE_META_RE.test(first)) return false;
  return /root-font-size\s*=\s*"system"/.test(first) && /page-font-size\s*=\s*"system"/.test(first);
}

/** ① 全仓读数：返回缺 page-meta 的页面清单（空 = 通过）。 */
function pagesMissingPageMeta(files = routeFiles()) {
  return files.filter((file) => !firstNodeIsPageMeta(readSource(file)));
}

/** calc(...) 在字符串里的区间（按括号配对；支持嵌套括号）。 */
function calcSpans(text) {
  const spans = [];
  const re = /\bcalc\s*\(/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    spans.push([m.index, i]);
    re.lastIndex = i;
  }
  return spans;
}

/**
 * ② 单文件：返回裸 rem（不在任何 calc 内）的站点 [{ file, index, text }]。
 * 先剥 CSS 注释：覆盖层注释里写着「1rem=16px 时与原值逐像素相等」，那是解释不是声明。
 */
function bareRemSites(file, source) {
  const css = stripCssComments(styleTextOf(source));
  const spans = calcSpans(css);
  const out = [];
  const re = /(^|[^\w.-])(\d*\.?\d+)rem\b/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const at = m.index + m[1].length;
    const inside = spans.some(([s, e]) => at > s && at < e);
    if (!inside) out.push({ file, index: at, text: m[0].trim() });
  }
  return out;
}

/** ② 全仓读数：返回所有裸 rem 站点（空 = 通过）。 */
function bareRemAll(files = listUvue()) {
  return files.flatMap((file) => bareRemSites(file, readSource(file)));
}

/**
 * ③ MP 覆盖层的**声明终止符**判据（#3164 批 1 实测事故的回归闸）。
 *
 * 为什么要有它：覆盖层整段落在 `#ifdef MP-WEIXIN` 里，**App 编译器会把它整段剥掉**，
 * 所以 ① 编译门（HBuilderX 只编 App class）看不见这段的语法错；只有 ② MP 产物构建
 * 才会撞上。批 1 就真撞过一次：把 `line-height` 与 `font-size` 两条声明压进同一行时
 * 漏了分号，`Build failed in 42.04s [uts] expected ";".`，而 ① 门当时是绿的。
 *
 * 判据：覆盖层内 `calc(...)` 收括号之后**只能是 `;` 或 `}`**（允许空白）。
 * 出现 `)` 紧跟 `属性名:` 就是漏分号 —— 这条形状在合法 CSS 里不存在，零误报。
 * 只扫覆盖层：基座里的 calc 本来就由别的契约禁止（uvueMpOverlay 是唯一允许位置）。
 */
function mpOverlaySyntaxSites(source) {
  const { splitMpOverlay } = require('./uvueMpOverlay');
  const { overlay } = splitMpOverlay(styleTextOf(source));
  if (overlay.trim().length === 0) return [];
  const out = [];
  const re = /\)\s*([a-z-]+)\s*:/g;
  let m;
  while ((m = re.exec(overlay)) !== null) {
    out.push({ prop: m[1], text: m[0].replace(/\s+/g, ' ') });
  }
  return out;
}

function mpOverlaySyntaxIssues(files = listUvue()) {
  return files.flatMap((file) => mpOverlaySyntaxSites(readSource(file)).map((x) => ({ file, ...x })));
}

module.exports = {
  routeFiles,
  firstNodeIsPageMeta,
  pagesMissingPageMeta,
  calcSpans,
  bareRemSites,
  bareRemAll,
  mpOverlaySyntaxSites,
  mpOverlaySyntaxIssues,
};
