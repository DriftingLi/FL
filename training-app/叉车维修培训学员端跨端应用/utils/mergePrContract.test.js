/**
 * `scripts/merge-pr.ps1` 的接线守护（#2993）
 *
 * 守的是「结论只由远端状态给出」这条判断形状 —— 不是脚本语法：
 *   ① 合并命令以 `gh pr merge --squash --delete-branch` 提交，且**不传 `--subject`**
 *      （传了会丢 `(#N)` 后缀，生产 gate 解析失败）；
 *   ② `MERGE_RESULT ok` 只能出现在「state=MERGED **且** mergeCommit 非空」那个分支里
 *      （全文件只允许一处），别处一律 fail + 非零退出；
 *   ③ 已 MERGED 的 PR 直接核实、不重跑（#2990 的硬口径）；
 *   ④ 脚本**不碰**阶段 B：没有拆树 / 删本地分支 / 调 dev-close 的代码。
 *
 * 注释行先剔掉再做否定断言 —— 头注里写着 `fatal` / `dev-close` 这些字面量，
 * 不剔会把「注释里提到」误判成「代码里做了」（本仓 #1178 的形态）。
 *
 * **分类**：接线守护（只读源码文本，不起子进程、不访问网络）⇒ 不构成 ③ 行为证据。
 */
const path = require('path');
const { readText } = require('./utsHarness');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'scripts', 'merge-pr.ps1');
const src = readText(SCRIPT);
const code = src
  .split(/\r?\n/)
  .filter((l) => !/^\s*#/.test(l))
  .join('\n');

describe('merge-pr.ps1：结论由远端状态给出（#2993）', () => {
  test('合并命令固定为 squash + delete-branch，且不传 --subject', () => {
    expect(code).toContain('gh pr merge $Pr --repo $Repo --squash --delete-branch');
    expect(code).not.toContain('--subject');
    expect(code).not.toContain('--admin');
  });

  test('判据字段是 state 与 mergeCommit', () => {
    expect(code).toContain('state,mergeCommit');
    expect(code).toContain("$st.state -eq 'MERGED'");
  });

  test('「MERGE_RESULT ok」全文件只有一处，且被 state+mergeCommit 双重条件守住', () => {
    const okCount = code.split('MERGE_RESULT ok').length - 1;
    expect(okCount).toBe(1);
    const guarded = /if \(\$st\.state -eq 'MERGED' -and \$sha\)[\s\S]{0,400}MERGE_RESULT ok/;
    expect(guarded.test(code)).toBe(true);
  });

  test('未合并 / 空 mergeCommit 走 fail 分支并返回非零', () => {
    expect(code).toContain('MERGE_RESULT fail');
    const failBlock = code.slice(code.indexOf('MERGE_RESULT fail'));
    expect(failBlock).toContain('return 1');
  });

  test('已 MERGED 不重跑合并（只核实）', () => {
    expect(code).toContain("if ($before.state -eq 'MERGED')");
    const early = code.slice(code.indexOf("if ($before.state -eq 'MERGED')"), code.indexOf('$DryRun'));
    expect(early).not.toContain('gh pr merge');
  });

  test('阶段 B 不在本脚本里：不拆树、不删分支、不调 dev-close', () => {
    expect(code).not.toContain('remove-worktree');
    expect(code).not.toContain('branch -D');
    expect(code).not.toContain('worktree remove');
    // 允许在提示行（Write-Host）里告诉人下一步去跑 dev-close，但不得真的调用
    for (const line of code.split(/\r?\n/).filter((l) => l.includes('dev-close.ps1'))) {
      expect(line).toContain('Write-Host');
    }
  });

  test('gh 输出按 UTF-8 解码（本机控制台是 GBK，#1853 同族）', () => {
    expect(code).toContain('OutputEncoding');
  });
});
