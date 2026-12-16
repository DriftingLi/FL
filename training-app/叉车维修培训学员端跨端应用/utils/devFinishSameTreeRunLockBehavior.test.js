/**
 * dev-finish 同一工作树单跑闸的行为级守护 —— 2026-12-15（PR #3293 验收）
 *
 * 判据（scripts/dev-finish.ps1:163-173）：
 *   同一工作树同一时刻只允许一个 dev-finish 跑（日志路径固定 `.ci-verify/*.log`，
 *   并发会互相覆盖）。每工作树一把命名互斥体（名 = `Local\hx-devfinish-<hash(ProjectDir)>`），
 *   `WaitOne(0)` 拿不到 ⇒ 打印「同一工作树已有另一个 dev-finish 正在运行」并 `exit 2`。
 *   之前只有源码文本契约，没有运行期证据。
 *
 * 做法（不新造机制）：
 *   用真正的 `scripts/dev-finish.ps1 -DryRun`（2 秒左右、零副作用）当被测面；
 *   另起一个 pwsh 子进程，按 dev-finish 同一公式算出的互斥体名 `WaitOne(0)` 占住它。
 *     D1 持锁期间 → 第二个 dev-finish exit 2 + 「同一工作树…另一个 dev-finish」
 *     D2 释放之后 → dev-finish -DryRun 正常走到计划输出并 exit 0（闸不是永久关）
 *
 * 运行前提：需要 `pwsh`（PowerShell 7）。**不可用时 fail-closed 抛错，不 skip**。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DEV_FINISH = path.join(ROOT, 'scripts', 'dev-finish.ps1');

function psArgs(extra) {
  const args = ['-NoProfile', '-NonInteractive'];
  if (process.platform === 'win32') args.push('-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text');
  return args.concat(extra);
}

function q(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function runDryRun() {
  try {
    const stdout = execFileSync('pwsh', psArgs(['-File', DEV_FINISH, '-DryRun']), {
      encoding: 'utf8',
      timeout: 120000,
      cwd: ROOT,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { status: 0, stdout: String(stdout), stderr: '' };
  } catch (e) {
    return { status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || '') };
  }
}

function writeHolder(dir) {
  const ready = path.join(dir, 'holder.ready');
  const release = path.join(dir, 'holder.release');
  const lines = [
    '$ErrorActionPreference = "Stop"',
    `$ProjectDir = (Resolve-Path -LiteralPath ${q(ROOT)}).Path`,
    '$runLockSha = [System.Security.Cryptography.SHA1]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($ProjectDir.ToLowerInvariant()))',
    "$runLockName = 'Local\\hx-devfinish-' + (([BitConverter]::ToString($runLockSha) -replace '-', '').Substring(0, 24))",
    '$m = New-Object System.Threading.Mutex($false, $runLockName)',
    '$got = $m.WaitOne(0)',
    'Write-Output ("GOT=" + $got)',
    'if (-not $got) { exit 5 }',
    `Set-Content -LiteralPath ${q(ready)} -Value 'ready' -Encoding utf8`,
    `while (-not (Test-Path -LiteralPath ${q(release)})) { Start-Sleep -Milliseconds 100 }`,
    'try { $m.ReleaseMutex() } catch { }',
    'Write-Output "RELEASED"',
  ];
  const p = path.join(dir, 'holder.ps1');
  fs.writeFileSync(p, lines.join('\n'), 'utf8');
  return { harness: p, ready, release };
}

async function waitUntil(fn, timeoutMs, stepMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, stepMs || 200));
  }
  return false;
}

describe('dev-finish 同一工作树单跑闸（行为级，2026-12-15 PR #3293）', () => {
  jest.setTimeout(300000);

  it('D1/D2 同树第二个 dev-finish 被拒 exit 2；释放后恢复可跑', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devfinish-runlock-'));
    let holder = null;
    try {
      const h = writeHolder(dir);
      holder = spawn('pwsh', psArgs(['-File', h.harness]), {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      holder.stdout.on('data', (d) => { out += String(d); });
      holder.stderr.on('data', (d) => { out += String(d); });

      const ready = await waitUntil(() => fs.existsSync(h.ready), 30000, 200);
      if (!ready) throw new Error('holder 未就绪：' + out);

      // D1：持锁期间，第二个 dev-finish 必须被拒（exit 2，而不是并发跑）
      const blocked = runDryRun();
      expect(blocked.status).toBe(2);
      expect(blocked.stdout).toContain('同一工作树已有另一个 dev-finish 正在运行');
      expect(blocked.stdout).not.toContain('=== dev:finish 计划');

      // 释放互斥体（写 release 文件 → holder 调 ReleaseMutex 后退出）
      fs.writeFileSync(h.release, 'release', 'utf8');
      const exited = await waitUntil(() => holder.exitCode !== null, 15000, 200);
      if (!exited) throw new Error('holder 未退出：' + out);

      // D2：释放之后，同一个 -DryRun 必须能正常走到计划输出（exit 0）
      const again = runDryRun();
      expect(again.status).toBe(0);
      expect(again.stdout).toContain('=== dev:finish 计划');
    } finally {
      if (holder) { try { holder.kill(); } catch (e) { /* ignore */ } }
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响判据 */ }
    }
  });
});
