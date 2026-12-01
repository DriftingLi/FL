#!/usr/bin/env node
/**
 * 常驻层预算闸（#2992）：给 `.githooks/pre-commit` 用。
 *
 * 判据与 CI 的 L1 **同一份定义**——上限与计数都来自
 * `training-app/叉车维修培训学员端跨端应用/utils/agentsResidentBudget.js`，
 * 本脚本只做「读文件 → 判定 → 打印 / 退出码」，不另存字面量。
 *
 * 用法：
 *   node scripts/check-resident-budget.cjs              # 判移动端 AGENTS.md
 *   node scripts/check-resident-budget.cjs --file <p>   # 判指定文件（回归用例用）
 *   node scripts/check-resident-budget.cjs --print      # 未超限时也打印读数
 *
 * 退出码：0 = 未超限；1 = 超限（消息含实际值 / 上限 / 超出量）；2 = 用法或读文件错误。
 * 只依赖 Node 内建模块：没装 node_modules 的树上也能跑（pre-commit 环境）。
 *
 * 可被 require：`main(argv)` 返回退出码而不自己 process.exit，回归用例直接调它，
 * 不必起子进程（接线守护不走 process 面）。
 */
const fs = require('fs');
const path = require('path');
const { checkResident, RESIDENT_MAX } = require(
  '../training-app/叉车维修培训学员端跨端应用/utils/agentsResidentBudget'
);

const DEFAULT_FILE = path.join(
  __dirname, '..', 'training-app', '叉车维修培训学员端跨端应用', 'AGENTS.md'
);
const USAGE = '用法：node scripts/check-resident-budget.cjs [--file <path>] [--print]';

/**
 * 判定一份文本并给出「退出码 + 要打印的行」（纯函数，不起 IO）
 * @param {string} text
 * @param {number} [max]
 * @returns {{code:number, stdout:string[], stderr:string[]}}
 */
function judge(text, max = RESIDENT_MAX) {
  const { chars, over } = checkResident(text, max);
  if (over > 0) {
    return {
      code: 1,
      stdout: [],
      stderr: [
        `✗ 提交被拒：AGENTS.md 常驻 ${chars} 字符（上限 ${max}，超出 ${over}）。`,
        '  常驻层只降不升：把参考表 / 同源副本挪去按需读的那一层，或压缩措辞后再提交。',
        '  判据与 CI 的 L1 同源（utils/agentsResidentBudget.js，#2992）。',
      ],
    };
  }
  return { code: 0, stdout: [`常驻 ${chars} 字符 / 上限 ${max}（余量 ${-over}）`], stderr: [] };
}

/** CLI 入口：返回退出码，不调用 process.exit。 */
function main(argv) {
  let file = DEFAULT_FILE;
  let print = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--file') {
      i += 1;
      if (!argv[i]) {
        console.error(USAGE);
        return 2;
      }
      file = argv[i];
    } else if (a === '--print') {
      print = true;
    } else {
      console.error(`未知参数：${a}`);
      console.error(USAGE);
      return 2;
    }
  }

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    console.error(`读不到文件：${file}（${e && e.message}）`);
    return 2;
  }

  const r = judge(text);
  // 真实文件超限时点名文件；其它路径（--file）沿用同一条消息。
  if (r.code === 1) {
    r.stderr[0] = r.stderr[0].replace('AGENTS.md', path.basename(file));
    for (const line of r.stderr) console.error(line);
  } else if (print) {
    for (const line of r.stdout) console.log(line);
  }
  return r.code;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { judge, main, DEFAULT_FILE };
