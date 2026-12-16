/**
 * 移动端 `AGENTS.md` 常驻预算的**唯一**定义（#2992）
 *
 * 为什么单列成模块：这条约束有两个执行面——CI 的接线守护
 * （`utils/agentsLayeringContract.test.js` 的 L1）与本地提交路径
 * （`.githooks/pre-commit` → `scripts/check-resident-budget.cjs`）。
 * 两处各抄一份「上限 + 计数方式」就是下一次口径漂移的起点，故上限与计数都只在这里定义。
 *
 * 计数口径：读入 → CRLF 归一为 LF（复用 `utils/utsHarness.js` 的 `normalizeEol`，
 * 契约测试的唯一读取入口）→ `.length`（UTF-16 码元）。与 L1 原判据逐字一致。
 *
 * 预算来历：2026-10-03 实测常驻 30,795 字符（#1509 砍到 ≤16,000）；2026-10-28 #2082 把
 * 「验收门」段复述收成指针后实测 14,892 ⇒ 预算随正文下调；2026-10-29 #2116 把常驻层收编成
 * 一页八步执行单（ADR-0048）后实测 ≈5,000 ⇒ 降到 8,000，且**这一对必须同 PR**
 * （只改预算不砍正文 = 把棘轮放水）。2026-12-16 按 ADR-0087 二轮下放后实测 4,914 ⇒
 * 再降到 5,000；**正文与上限仍成对收紧，只降不升。**
 *
 * 只依赖 Node 内建模块（经 utsHarness 的顶层 require，不含 @babel 懒加载），
 * 这样 `.githooks/pre-commit` 在没装 node_modules 的树上也能跑。
 */
const fs = require('fs');
const { normalizeEol } = require('./utsHarness');

const RESIDENT_MAX = 5000;

/**
 * 常驻字符数
 * @param {string} text 归一前的原文
 * @returns {number} EOL 归一后的 UTF-16 码元数（与 L1 判据同一口径）
 */
function residentChars(text) {
  return normalizeEol(text).length;
}

/**
 * 预算判定（纯函数，好喂合成样本）
 * @param {string} text 归一前的原文
 * @param {number} [max] 上限，默认 RESIDENT_MAX
 * @returns {{chars:number, max:number, over:number}} over > 0 即超限
 */
function checkResident(text, max = RESIDENT_MAX) {
  const chars = residentChars(text);
  return { chars, max, over: chars - max };
}

/**
 * 读文件并判定
 * @param {string} abs 文件绝对路径
 * @param {number} [max] 上限，默认 RESIDENT_MAX
 */
function readResident(abs, max = RESIDENT_MAX) {
  return checkResident(fs.readFileSync(abs, 'utf8'), max);
}

module.exports = { RESIDENT_MAX, residentChars, checkResident, readResident };
