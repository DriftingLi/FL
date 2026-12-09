#!/usr/bin/env node
/**
 * 图片 + 音频体积读数（ADR-0079 200 K 线的**只读量尺**，不判红）。
 *
 * 为什么要有它：微信后台上传检查只看「代码包里 图片和音频 合计是否 ≤ 204,800 B」，
 * 但给的是红/绿一个结论，说不出是哪一层顶出来的。本脚本按「主包 static/ + 各分包
 * pages/<x>/static/」分别求和，并列出最大的几个文件，用来判断下一步该搬图还是该编码。
 *
 * 口径（与 ADR-0079 一致）：
 *   ① 只数图片与音频扩展名，CSS/JS/字体不计；
 *   ② 数**源目录**（构建产物与源目录逐字节相同，#3112 §5 实测）；
 *   ③ 永远 exit 0 —— 这是读数，不是门。破线该由票面决策，不由脚本拦。
 *
 * 用法：node scripts/mp-asset-bytes.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 204800;

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);
const AUDIO = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg']);

function walk(dir, acc = []) {
  // 根目录读不到就抛（读数脚本不许「读不出也报 0」）；只有分包探测是可选面。
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      if (IMAGE.has(ext) || AUDIO.has(ext)) acc.push({ full, size: fs.statSync(full).size, ext });
    }
  }
  return acc;
}

/** 一个包里的图片 + 音频：张数、字节、最大文件。 */
function summarize(label, dir) {
  const files = walk(dir);
  const total = files.reduce((s, f) => s + f.size, 0);
  const top = [...files].sort((a, b) => b.size - a.size).slice(0, 5);
  return { label, dir, files, total, top };
}

function report(sum) {
  const delta = sum.total - LIMIT;
  const state = delta <= 0 ? 'IN' : 'OVER';
  console.log(
    `${sum.label}  files=${sum.files.length}  bytes=${sum.total}  line=${LIMIT}  ` +
      `delta=${delta > 0 ? '+' : ''}${delta}  ${state}`,
  );
  for (const f of sum.top) {
    console.log(`    ${String(f.size).padStart(7)}  ${path.relative(ROOT, f.full)}`);
  }
}

const mainStatic = summarize('MAIN(static/)', path.join(ROOT, 'static'));
report(mainStatic);

// 分包：pages/<root>/static/（#3133 下沉后的落位；没有就不打印）
const pagesDir = path.join(ROOT, 'pages');
let subs = [];
try {
  subs = fs
    .readdirSync(pagesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(pagesDir, e.name, 'static')))
    .map((e) => summarize(`SUB(pages/${e.name}/static/)`, path.join(pagesDir, e.name, 'static')));
} catch {
  // pages/ 不存在时只报主包
}
for (const s of subs) report(s);

const total = mainStatic.total + subs.reduce((s, x) => s + x.total, 0);
console.log(`ALL_PACKAGES bytes=${total} files=${mainStatic.files.length + subs.reduce((s, x) => s + x.files.length, 0)}`);
