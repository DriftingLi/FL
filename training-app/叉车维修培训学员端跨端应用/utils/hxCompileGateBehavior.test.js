/**
 * hx-run `-CompileOnly` 编译成功门的行为级守护 —— 2026-12-15（PR #3293 验收）
 *
 * 为什么要有这一份：
 *   `hxRunContract.test.js` 的 C13 只断言「字面量还在、调用点在」，
 *   `hxErrorLinesBehavior.test.js` 只喂 `Get-HxErrorLines` 纯函数。
 *   两者都**不执行** `-CompileOnly` 的判绿分支 → 「编译成功标记缺失 / 有诊断行」时
 *   `hx-run` 是否真的 `exit 1`（不 PASS）没有运行期证据（P0 复核 #3293）。
 *
 * 做法（不新造机制）：
 *   从 `scripts/hx-run.ps1` 用 PowerShell AST 抽出真实的 `-CompileOnly` 分支与
 *   `Test-HxCompileSucceeded`（+ `HxCompileSuccessMarkers` 定义），dot-source 真实的
 *   `scripts/lib/hx-errors.ps1`，只把**外部世界**（`Invoke-CliStep` 的 CLI 输出）替换成
 *   假数据，然后让这段真实分支自己 `exit`。退出码 / `HX_RUN` 行就是判据读数。
 *
 *   G1 正对照：三步退 0 + compile-only 输出含真实「编译成功」⇒ exit 0，exit=ok
 *   G2 缺标记：退出码 0、没有 error 行，但输出没有编译成功 ⇒ exit 1，exit=fail
 *   G3 有诊断行（即使带「编译成功」）⇒ exit 1，exit=fail
 *   G4 标记只出现在 open 步的 allOutput、compile-only 步没有 ⇒ exit 1（只看 compileStep）
 *   G5 某步未退出（超时）⇒ exit 2 env（不是 PASS）
 *
 * 运行前提：需要 `pwsh`（PowerShell 7）。**不可用时 fail-closed 抛错，不 skip**。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HX_RUN = path.join(ROOT, 'scripts', 'hx-run.ps1');
const HX_ERRORS_LIB = path.join(ROOT, 'scripts', 'lib', 'hx-errors.ps1');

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
    `. ${q(HX_ERRORS_LIB)}`,
    `$src = Get-Content -LiteralPath ${q(HX_RUN)} -Raw`,
    '$tokens = $null; $errs = $null',
    '$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errs)',
    "$nodes = $ast.FindAll({ param($n) ($n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-HxCompileSucceeded') -or ($n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Extent.Text -match 'HxCompileSuccessMarkers') }, $true)",
    'foreach ($n in $nodes) { Invoke-Expression $n.Extent.Text }',
    'function Get-HxSegment { param($Output, $LaunchSeconds) return @{ Compile = 1; Deploy = 0; Source = "stub" } }',
    'function Write-SegmentTable { param($Steps, $Segment, [int]$Total) }',
    'function Write-HxRunResult { param($Mode, $Compile, $Deploy, $Total, $Exit, $LogFile) Write-Output ("HX_RUN mode=$Mode compile=$Compile deploy=$Deploy total=$Total exit=$Exit") }',
    'function Invoke-CliStep {',
    '  param($Name, $CliArgs, $StepTimeout, $CliExe, $LogDir, $LogFile)',
    '  $m = $env:HX_FAKE_MODE',
    '  $out = switch ($Name) {',
    "    'open' { if ($m -eq 'marker-in-open') { '项目 叉车维修培训学员端跨端应用 编译成功。' } else { 'open ok' } }",
    "    'project-open' { 'project open ok' }",
    "    'compile-only' {",
    "      if ($m -eq 'success') { '17:22:11.062 项目 叉车维修培训学员端跨端应用 编译成功。' }",
    '      elseif ($m -eq \'diag\') { "编译成功`nunresolved reference: foo at utils/secureStorage.uts:12" }',
    "      elseif ($m -eq 'missing') { '已停止运行...' }",
    "      else { '' }",
    '    }',
    '  }',
    "  $exited = $true; if ($m -eq 'not-exited') { $exited = $false }",
    '  return [pscustomobject]@{ Name = $Name; Output = $out; Exited = $exited; Seconds = 1; Display = "" }',
    '}',
    '$CompileOnly = $true',
    '$TimeoutSeconds = 30',
    '$StepTimeoutSeconds = 10',
    "$cliPath = 'C:\\fake\\cli.exe'",
    '$logDir = $env:TEMP',
    "$LogPath = Join-Path $env:TEMP 'hx-run.log'",
    "$mode = 'compile-only'",
    "$Project = 'C:\\fake\\proj'",
    "$launchArgs = @('launch', 'app-android', '--project', $Project, '--compile', 'true')",
    '$runClock = [System.Diagnostics.Stopwatch]::StartNew()',
    "$branch = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.IfStatementAst] -and $n.Extent.Text -match \"Invoke-CliStep -Name 'compile-only'\" }, $true))[0]",
    'if (-not $branch) { Write-Output "NO_BRANCH"; exit 97 }',
    'Invoke-Expression $branch.Extent.Text',
    'Write-Output "FELL_THROUGH"',
  ];
  const p = path.join(dir, 'harness.ps1');
  fs.writeFileSync(p, lines.join('\n'), 'utf8');
  return p;
}

function runGate(dir, mode) {
  const harness = makeHarness(dir);
  try {
    const stdout = execFileSync('pwsh', psArgs(['-File', harness]), {
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, HX_FAKE_MODE: mode, TEMP: dir, TMP: dir },
    });
    return { status: 0, stdout: String(stdout), stderr: '' };
  } catch (e) {
    return { status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || '') };
  }
}

function expectReadable(r) {
  // 97 = 没抽到分支（脚本结构变了要人看）；其他非预期错误也明确抛出，不静默当「通过了」。
  if (r.stdout.includes('NO_BRANCH')) {
    throw new Error('hx-run.ps1 里找不到 -CompileOnly 分支（AST 抽取失败）\n' + r.stdout + r.stderr);
  }
}

describe('hx-run 编译成功门（-CompileOnly 行为级，2026-12-15 PR #3293）', () => {
  jest.setTimeout(180000);

  function withDir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hx-compile-gate-'));
    try {
      return fn(dir);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响判据 */ }
    }
  }

  it('G1 正对照：compile-only 输出含真实「编译成功」且无诊断 ⇒ exit 0 / exit=ok', () => {
    withDir((dir) => {
      const r = runGate(dir, 'success');
      expectReadable(r);
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/HX_RUN mode=compile-only .*exit=ok/);
    });
  });

  it('G2 编译成功标记缺失（退出码 0、无 error 行）⇒ 不得 PASS：exit 1 / exit=fail', () => {
    withDir((dir) => {
      const r = runGate(dir, 'missing');
      expectReadable(r);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('未命中编译成功标记');
      expect(r.stdout).toMatch(/HX_RUN mode=compile-only .*exit=fail/);
      expect(r.stdout).not.toMatch(/exit=ok/);
    });
  });

  it('G3 输出有编译期诊断行（即使同输出带「编译成功」）⇒ 不得 PASS：exit 1 / exit=fail', () => {
    withDir((dir) => {
      const r = runGate(dir, 'diag');
      expectReadable(r);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('仅编译发现');
      expect(r.stdout).toMatch(/HX_RUN mode=compile-only .*exit=fail/);
    });
  });

  it('G4 「编译成功」只出现在 open 步、compile-only 步没有 ⇒ 不是它写的，不得 PASS：exit 1', () => {
    withDir((dir) => {
      const r = runGate(dir, 'marker-in-open');
      expectReadable(r);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('未命中编译成功标记');
    });
  });

  it('G5 某步未退出（超时）⇒ exit 2 env，不是 PASS', () => {
    withDir((dir) => {
      const r = runGate(dir, 'not-exited');
      expectReadable(r);
      expect(r.status).toBe(2);
      expect(r.stdout).toMatch(/HX_RUN mode=compile-only .*exit=env/);
    });
  });
});
