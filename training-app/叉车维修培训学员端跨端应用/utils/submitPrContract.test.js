/**
 * 建 PR 脚本的红项提示契约（scripts/submit-pr.ps1，#2996）
 *
 * 背景：submit-pr.ps1 在「该 commit 上还没有 ci-summary」时直接 throw。实测代价：一轮 13.5 s 红，
 * 然后盲等 188 s 不知道该等哪条 run（本轮 #2983 首推）。红项的价值取决于**下一步能不能照做**，
 * 所以本套件只钉两件事：
 *   S1  能确定该 commit 的 run 时必须给出可复制的 `gh run watch <runId> --exit-status`；
 *   S2  取不到 run-id 时**不许编编号** —— 只说清该等什么（去 Actions 页找该 commit 的 run）。
 *
 * 为什么是「接线」判定：本套件只读源码文本（`readText`，ADR-0019），不起 pwsh 子进程 ——
 * 脚本自己已在 release.md 的真链路上跑过，套件钉的是这段提示不被后人删掉/改成猜测编号。
 */
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019），别裸 `fs.readFileSync`（#2993 契约读守卫会红）。 */
const { readText } = require('./utsHarness');

const REPO = path.join(__dirname, '..', '..', '..');
const SCRIPT_REL = 'scripts/submit-pr.ps1';

/** 去掉注释行，避免注释里的示例命令被读成实现。 */
function codeOnly(src) {
  return src
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

describe('submit-pr.ps1 红项提示（#2996）', () => {
  let src;
  let code;

  beforeAll(() => {
    src = readText(path.join(REPO, SCRIPT_REL));
    code = codeOnly(src);
  });

  test('S1: 按 headSha 精确匹配拿 run-id，只认该 commit 的 run', () => {
    expect(code).toContain('function Get-CiRunId([string]$sha)');
    expect(code).toContain('gh run list --commit $sha --limit 10 --json databaseId,headSha');
    // 精确匹配：按 headSha 过滤，而不是「取第一条」—— gh run list 按时间序，第一条可能是别的 commit。
    expect(code).toMatch(/Where-Object \{ \$_\.headSha -eq \$sha \}/);
  });

  test('S1: watch 命令只在拿到 run-id 的分支里拼出来，且用变量而非字面量编号', () => {
    const hits = code.match(/gh run watch/g) || [];
    expect(hits).toHaveLength(1);
    expect(code).toMatch(/if \(\$runId\) \{\s*\n\s*"下一步：gh run watch \$runId --exit-status/);
    // 不许出现 `gh run watch 12345678` 这种硬编码编号。
    expect(code).not.toMatch(/gh run watch\s+\d{5,}/);
  });

  test('S2: 取不到 run-id 时给「去 Actions 页找该 commit 的 run」，并明说不猜编号', () => {
    expect(code).toContain('到 Actions 页找到该 commit 的 CI run');
    expect(code).toContain('取不到 run-id，别猜编号');
  });

  test('S2: 两条红项都把下一步拼进消息（缺 ci-summary / 不是 success）', () => {
    const throwLines = code.split('\n').filter((line) => line.includes('throw "commit') || line.includes('throw "ci-summary 当前是'));
    expect(throwLines).toHaveLength(2);
    for (const line of throwLines) {
      expect(line).toContain('$nextStep');
    }
  });

  test('S2: 取到 run-id 的分支与取不到的分支互斥（同一个 $nextStep，别写成两次 watch）', () => {
    expect((code.match(/\$nextStep = if \(\$runId\)/g) || []).length).toBe(1);
  });
});
