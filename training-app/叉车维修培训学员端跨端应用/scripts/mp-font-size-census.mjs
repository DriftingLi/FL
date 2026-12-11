#!/usr/bin/env node
/**
 * mp-font-size-census.mjs —— 字号站点普查（#3225 固定统计脚本，口径随读数一起记录）。
 *
 * 为什么要有它（#3223 Q1 / 地图 Notes「数字纪律」）：票面数字是移动靶，历史上同一事实
 * 出过 1,598 / 1,599 / 1,760 三个数，差在「文件集过滤口径」。本脚本把口径写死在代码里，
 * 任何读数都必须注明用的是本脚本的哪个模式。
 *
 * 口径（MODE=base）：
 *   - 文件集：<root>/pages 与 <root>/components 下的全部 .uvue（递归，跳过 node_modules / unpackage / .git / static / uni_modules）
 *   - 声明面：<style> 块内的 `font-size:` 声明；**先剥掉 CSS 注释**（注释里出现的 `font-size:` 不算站）
 *   - 一处声明记 1 站（同一行多选择器也只记 1 站）
 *   - 分类优先级：calc(含 1rem) > $token > 裸 Nrpx > 裸 Npx > other
 *   - 分层：落在 `/* #ifdef MP-WEIXIN *\/ … /* #endif *\/` 之间记 overlay，其余记 base
 *   - 归属：pages/ 下记「页面」，components/ 下记「共享件」
 *
 * 用法：node scripts/mp-font-size-census.mjs [--json] [--root <dir>]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const rootIdx = args.indexOf('--root');
const ROOT = rootIdx >= 0 ? args[rootIdx + 1] : process.cwd();

const SKIP_DIRS = new Set(['node_modules', 'unpackage', '.git', 'static', 'uni_modules']);
// calc 再按「基准单位」分两档（#3220 的 px 化只换基准、保留 0.5*(1rem-16px) 跟随段）：
//   calcRpx = calc(<N>rpx + …)   仍是 rpx 基准（px 化前）
//   calcPx  = calc(<N>px + …)    px 基准（px 化后）
//   calcToken = calc(#{$token} + …)  令牌基准（只能双写，不在 px 化范围）
const FORMS = ['calcPx', 'calcRpx', 'calcToken', 'token', 'rpx', 'px', 'other'];

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.uvue')) out.push(p);
  }
}

/** 返回 [{ css, overlay }]：每个 <style> 块的注释已剥，且按 #ifdef MP-WEIXIN 切好 overlay 标记。 */
function styleSegments(src) {
  const segs = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/g;
  let m;
  while ((m = re.exec(src))) {
    const raw = m[1];
    // 先按行切，逐行维护「是否在 MP 覆盖层内」；再把注释整段替换成空白（保留行结构）
    const lines = raw.split(/\r?\n/);
    let inOverlay = false;
    const buf = [];
    for (const line of lines) {
      if (/#ifdef\s+MP-WEIXIN/.test(line)) { inOverlay = true; buf.push({ text: '', overlay: true }); continue; }
      if (/#endif/.test(line) && inOverlay) { inOverlay = false; buf.push({ text: '', overlay: false }); continue; }
      buf.push({ text: line, overlay: inOverlay });
    }
    // 逐段剥注释：块注释可跨行
    let inComment = false;
    for (const rec of buf) {
      let t = rec.text;
      let out = '';
      for (let i = 0; i < t.length; i++) {
        if (!inComment && t[i] === '/' && t[i + 1] === '*') { inComment = true; i++; continue; }
        if (inComment && t[i] === '*' && t[i + 1] === '/') { inComment = false; i++; continue; }
        if (!inComment) out += t[i];
      }
      segs.push({ css: out, overlay: rec.overlay });
    }
  }
  return segs;
}

function classify(value) {
  // 值以 `;` 或行尾为界；末位可能残留块结束的 `}`（单行声明），先剥掉。
  const v = value.trim().replace(/\}+\s*$/, '').trim();
  if (/^calc\(/.test(v) && /1rem/.test(v)) {
    if (/^calc\(\s*#\{\$/.test(v)) return 'calcToken';
    if (/^calc\(\s*-?\d+(?:\.\d+)?px\b/.test(v)) return 'calcPx';
    if (/^calc\(\s*-?\d+(?:\.\d+)?rpx\b/.test(v)) return 'calcRpx';
    return 'calcRpx';
  }
  if (/^\$/.test(v)) return 'token';
  if (/^-?\d+(?:\.\d+)?rpx$/.test(v)) return 'rpx';
  if (/^-?\d+(?:\.\d+)?px$/.test(v)) return 'px';
  return 'other';
}

const files = [];
walk(path.join(ROOT, 'pages'), files);
walk(path.join(ROOT, 'components'), files);

const perFile = [];
const totals = Object.fromEntries(FORMS.map((f) => [f, 0]));
const layers = { base: Object.fromEntries(FORMS.map((f) => [f, 0])), overlay: Object.fromEntries(FORMS.map((f) => [f, 0])) };

for (const abs of files) {
  const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
  const src = fs.readFileSync(abs, 'utf8');
  const kind = rel.startsWith('pages/') ? 'page' : 'shared';
  const counts = Object.fromEntries(FORMS.map((f) => [f, 0]));
  const base = Object.fromEntries(FORMS.map((f) => [f, 0]));
  const overlay = Object.fromEntries(FORMS.map((f) => [f, 0]));
  for (const seg of styleSegments(src)) {
    const re = /font-size\s*:\s*([^;\r\n]+)/g;
    let m;
    while ((m = re.exec(seg.css))) {
      const form = classify(m[1]);
      counts[form] += 1;
      (seg.overlay ? overlay : base)[form] += 1;
    }
  }
  const total = FORMS.reduce((a, k) => a + counts[k], 0);
  const baseTotal = FORMS.reduce((a, k) => a + base[k], 0);
  const overlayTotal = FORMS.reduce((a, k) => a + overlay[k], 0);
  for (const k of FORMS) { totals[k] += counts[k]; layers.base[k] += base[k]; layers.overlay[k] += overlay[k]; }
  perFile.push({ file: rel, kind, total, baseTotal, overlayTotal, ...counts, base, overlay });
}

const pageFiles = perFile.filter((f) => f.kind === 'page');
const sharedFiles = perFile.filter((f) => f.kind === 'shared');
const sum = (arr, k) => arr.reduce((a, b) => a + b[k], 0);
const pageStations = sum(pageFiles, 'total');
const sharedStations = sum(sharedFiles, 'total');
const totalStations = pageStations + sharedStations;
const sortedPages = [...pageFiles].sort((a, b) => b.total - a.total);
const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  if (!s.length) return 0;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

const summary = {
  root: ROOT,
  files: { pages: pageFiles.length, shared: sharedFiles.length, total: perFile.length },
  stations: {
    pages: pageStations,
    shared: sharedStations,
    total: totalStations,
    byForm: totals,
    byLayer: {
      base: { total: FORMS.reduce((a, k) => a + layers.base[k], 0), ...layers.base },
      overlay: { total: FORMS.reduce((a, k) => a + layers.overlay[k], 0), ...layers.overlay },
    },
  },
  pageStats: {
    median,
    p90: (() => {
      const s = [...pageFiles.map((f) => f.total)].sort((a, b) => a - b);
      return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.9))] : 0;
    })(),
    max: sortedPages[0] ? { file: sortedPages[0].file, total: sortedPages[0].total } : null,
    mean: pageFiles.length ? Math.round((pageStations / pageFiles.length) * 10) / 10 : 0,
  },
};

if (asJson) {
  console.log(JSON.stringify({ summary, perFile }, null, 2));
} else {
  console.log('MP_FONT_SIZE_CENSUS ' + JSON.stringify(summary));
  const pilots = [
    'pages/courses/courses.uvue',
    'pages/courses/course-detail.uvue',
    'pages/practice/practice-do.uvue',
    'components/markdown/markdown-blocks.uvue',
  ];
  for (const p of pilots) {
    const f = perFile.find((x) => x.file === p);
    if (!f) { console.log('  PILOT ' + p + ' MISSING'); continue; }
    const pick = (o) => Object.fromEntries(FORMS.map((k) => [k, o[k]]).filter(([, v]) => v));
    console.log('  PILOT ' + p + ' total=' + f.total + ' base=' + f.baseTotal + ' overlay=' + f.overlayTotal +
      ' form=' + JSON.stringify(pick(f)) + ' baseForm=' + JSON.stringify(pick(f.base)) + ' overlayForm=' + JSON.stringify(pick(f.overlay)));
  }
}
