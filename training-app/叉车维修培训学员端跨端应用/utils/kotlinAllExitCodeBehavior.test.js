/**
 * ④c kotlin-all-check 退出码判据的行为级守护 —— 2026-12-15（PR #3293 验收）
 *
 * 判据（scripts/kotlin-all-check.ps1:409）：
 *   `if ($errorLines.Count -gt 0 -or $result.ExitCode -ne 0) { … exit 1 }`
 * 「kotlinc 退出码非 0 就是失败」——哪怕输出里 **一条 error 行都没有**
 * （崩溃 / OOM / 被杀时就是这一形）。之前只有源码文本契约，没有运行期证据。
 *
 * 做法（复用现有模拟机制，不新造）：
 *   用 PowerShell AST 从 kotlin-all-check.ps1 抽出**那一条真实 If 语句**，dot-source 真实的
 *   scripts/lib/gate-error-lines.ps1（Get-KotlincGateErrorMatches），用环境变量喂
 *   `$result`（ExitCode + Output）与据此算出的 `$errorLines`，让这段真实分支自己 `exit`。
 *
 *   K1 退出码 1 + 输出干净（无 error 行）⇒ exit 1（这是本次要补的缺口）
 *   K2 退出码 2 + 输出干净 ⇒ exit 1
 *   K3 退出码 0 + 有 `e: …` error 行 ⇒ exit 1（既有判据不丢）
 *   K4 正对照：退出码 0 + 输出干净 ⇒ 不退出（走到 fall-through，exit 0）
 *
 * 运行前提：需要 `pwsh`（PowerShell 7）。**不可用时 fail-closed 抛错，不 skip**。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const KOTLIN_GATE = path.join(ROOT, 'scripts', 'kotlin-all-check.ps1');
const GATE_ERROR_LIB = path.join(ROOT, 'scripts', 'lib', 'gate-error-lines.ps1');

function psArgs(extra) {
  const args = ['-NoProfile', '-NonInteractive'];
  if (process.platform === 'win32') args.push('-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text');
  return args.concat(extra);
}

function q(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function makeHarness(dir) {
  const lines = [
    '$ErrorActionPreference = "Stop"',
    'Set-StrictMode -Version Latest',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    `$env:TEMP = ${q(dir)}`,
    `$env:TMP = ${q(dir)}`,
    `. ${q(GATE_ERROR_LIB)}`,
    `$src = Get-Content -LiteralPath ${q(KOTLIN_GATE)} -Raw`,
    '$tokens = $null; $errs = $null',
    '$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errs)',
    '$branch = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and $n.Extent.Text -match \'\\$result\\.ExitCode\' }, $true))[0]',
    'if (-not $branch) { Write-Output "NO_BRANCH"; exit 97 }',
    "$result = [pscustomobject]@{ ExitCode = [int]$env:KOTLIN_FAKE_EXIT; Output = [string]$env:KOTLIN_FAKE_OUTPUT }",
    '$errorLines = @(Get-KotlincGateErrorMatches -Output $result.Output)',
    "$logPath = Join-Path $env:TEMP 'kotlin-all.log'",
    "$summary = 'KOTLIN_ALL_RESULT errors=' + $errorLines.Count + ' classes=0 files=1'",
    'Invoke-Expression $branch.Extent.Text',
    'Write-Output "FELL_THROUGH"',
  ];
  const p = path.join(dir, 'harness.ps1');
  fs.writeFileSync(p, lines.join('\n'), 'utf8');
  return p;
}

function runGate(dir, exitCode, output) {
  const harness = makeHarness(dir);
  try {
    const stdout = execFileSync('pwsh', psArgs(['-File', harness]), {
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        KOTLIN_FAKE_EXIT: String(exitCode),
        KOTLIN_FAKE_OUTPUT: output,
        TEMP: dir,
        TMP: dir,
      },
    });
    return { status: 0, stdout: String(stdout), stderr: '' };
  } catch (e) {
    return { status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || '') };
  }
}

describe('④c kotlin-all-check 退出码判据（行为级，2026-12-15 PR #3293）', () => {
  jest.setTimeout(180000);

  function withDir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kotlin-gate-'));
    try {
      return fn(dir);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响判据 */ }
    }
  }

  it('K1 退出码 1 且输出无任何 error 行 ⇒ 必须 FAIL（exit 1）', () => {
    withDir((dir) => {
      const r = runGate(dir, 1, 'compiling module ...\nno diagnostics here');
      expect(r.stdout).not.toContain('NO_BRANCH');
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('④c 未过');
      expect(r.stdout).toContain('kotlinc 退出码 1');
    });
  });

  it('K2 退出码 2 且输出无任何 error 行 ⇒ 必须 FAIL（exit 1）', () => {
    withDir((dir) => {
      const r = runGate(dir, 2, '');
      expect(r.stdout).not.toContain('NO_BRANCH');
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('④c 未过');
    });
  });

  it('K3 退出码 0 但输出有 e: 诊断行 ⇒ 仍 FAIL（exit 1）', () => {
    withDir((dir) => {
      const r = runGate(dir, 0, 'e: unresolved reference: foo\n');
      expect(r.stdout).not.toContain('NO_BRANCH');
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('④c 未过');
    });
  });

  it('K4 正对照：退出码 0 且输出干净 ⇒ 不判失败（fall-through，exit 0）', () => {
    withDir((dir) => {
      const r = runGate(dir, 0, 'compiling module ...\n');
      expect(r.stdout).not.toContain('NO_BRANCH');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('FELL_THROUGH');
    });
  });
});
