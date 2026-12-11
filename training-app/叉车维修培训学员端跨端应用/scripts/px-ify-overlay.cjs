#!/usr/bin/env node
/**
 * px-ify-overlay.cjs —— #3225 B 段 codemod：把 MP 覆盖层里的 rpx 基准换成 px 基准。
 *
 * 依据 #3220 裁定：全量统一 `calc(<px基准> + 0.5 * (1rem - 16px))`，基准 375，
 *   px基准 = round(Nrpx / 2)
 * 只动 **font-size**（#3220 原文：line-height / letter-spacing / font-weight / text-indent
 * 只清点不强改）；只动 `/* #ifdef MP-WEIXIN *\/` 覆盖层内的 calc(Nrpx + …)；
 * 基座原 rpx 一行不动（App 端由基座兜底，spec §2.4）。
 *
 * 不动 token 形态 `calc(#{...})`：令牌双写是另一条生产线（#3224 约束②），本 codemod 不碰。
 *
 * 用法：node scripts/px-ify-overlay.cjs <file...> [--dry]
 */
const fs = require('node:fs');

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const files = args.filter((a) => !a.startsWith('--'));

const OVERLAY_RE = /\/\*\s*#ifdef\s+MP-WEIXIN\s*\*\/([\s\S]*?)\/\*\s*#endif\s*\*\//g;
const CALC_RPX_RE = /font-size:\s*calc\(\s*(\d+(?:\.\d+)?)rpx\s*\+\s*0\.5\s*\*\s*\(1rem\s*-\s*16px\)\s*\)/g;

let grandTotal = 0;
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  let converted = 0;
  const touched = [];
  const out = src.replace(OVERLAY_RE, (whole, body) => {
    const next = body.replace(CALC_RPX_RE, (m, rpx) => {
      const px = Math.round(Number(rpx) / 2);
      converted += 1;
      touched.push(rpx + 'rpx→' + px + 'px');
      return 'font-size: calc(' + px + 'px + 0.5 * (1rem - 16px))';
    });
    return whole.replace(body, next);
  });
  grandTotal += converted;
  console.log('PXIFY ' + file + ' converted=' + converted + (converted ? ' ' + touched.join(',') : ''));
  if (!dry && converted > 0) fs.writeFileSync(file, out, 'utf8');
}
console.log('PXIFY_TOTAL converted=' + grandTotal + ' files=' + files.length + (dry ? ' mode=dry' : ' mode=write'));
