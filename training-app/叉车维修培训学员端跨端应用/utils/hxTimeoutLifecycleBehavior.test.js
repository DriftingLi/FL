/**
 * hx-run 超时生命周期行为守护 —— 2026-12-15（P0 收尾）
 *
 * 问题：Invoke-CliStep 的 WaitForExit 超时后 hx-run exit 2（finally 释放互斥体），
 * 但 CLI 子进程仍在跑 ⇒ 下一个任务能立刻拿到锁，和旧 CLI 同时驱动 HBuilderX。
 * 修法：子进程启动即登记 hx-agent.holders\<pid>.holder（与继承 holder 同一份判据），
 * 子进程退出才删；超时 / 父进程死亡都不删。
 *
 * 全部用**真进程**（pwsh 模拟 CLI，函数的 AST 抽自 hx-run.ps1 本体）跑，不用文本断言替代。
 *   L1 正常完成 → Exited=true，holder 清掉，下一个任务能拿锁
 *   L2 超时后 CLI 立即退出 → CLI 死后 Acquire-HxLock 成功
 *   L3 超时后 CLI 仍存活 → Acquire-HxLock 必须 False，直到它退出
 *   L4 两个任务连续申请锁 → 第一个正常收口后，第二个成功
 *   L5 父进程异常退出 → 子进程还活着时 Acquire False；子进程退出后 True
 *
 * 锁目录隔离：每个用例 $env:TEMP 指向 mkdtemp 独立目录（互斥体名按锁路径哈希 → 互不影响）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { encodeCommand } = require('./probeSpawn.js');

const ROOT = path.join(__dirname, '..');
const BUSY_LIB = path.join(ROOT, 'scripts', 'lib', 'hx-busy.ps1');
const HX_RUN = path.join(ROOT, 'scripts', 'hx-run.ps1');

function mkDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hx-timeout-lifecycle-'));
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    // 清理失败不影响判据结论（下一轮 mkdtemp 是新目录）
  }
}

function psArgs(extra) {
  const args = ['-NoProfile', '-NonInteractive'];
  if (process.platform === 'win32') args.push('-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text');
  return args.concat(extra);
}

function cleanEnv() {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.toUpperCase() === 'HX_LOCK_OWNER') delete e[k];
  return e;
}

function q(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function pick(stdout, key) {
  const m = String(stdout).match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1].trim() : null;
}

function assertRan(r, label) {
  if (!r.ok) {
    throw new Error(`${label} 执行失败（pwsh 不可用或脚本抛错，fail-closed 不跳过）：\nexit=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
  }
}

function runHarnessFile(harness, dir, extraEnv) {
  const env = { ...cleanEnv(), TEMP: dir, TMP: dir, ...(extraEnv || {}) };
  try {
    const stdout = execFileSync('pwsh', psArgs(['-File', harness]), {
      encoding: 'utf8',
      timeout: 180000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      env,
    });
    return { ok: true, status: 0, stdout: String(stdout), stderr: '' };
  } catch (e) {
    return { ok: false, status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || '') };
  }
}

function runProbe(dir, lines) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Set-StrictMode -Version Latest',
    `$env:TEMP = '${dir}'`,
    `$env:TMP = '${dir}'`,
    `. "${BUSY_LIB}"`,
  ].concat(lines).join('\n');
  try {
    const stdout = execFileSync('pwsh', psArgs(['-EncodedCommand', encodeCommand(script)]), {
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      env: cleanEnv(),
    });
    return { ok: true, status: 0, stdout: String(stdout), stderr: '' };
  } catch (e) {
    return { ok: false, status: e.status, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || '') };
  }
}

function writeFakeCli(dir) {
  const p = path.join(dir, 'fake-cli.ps1');
  const lines = [
    'param([string]$Mode = "quick", [int]$SleepSeconds = 12)',
    '$ErrorActionPreference = "Stop"',
    '$cliPidFile = Join-Path $env:TEMP "fake-cli.pid"',
    'if (Test-Path -LiteralPath $cliPidFile) { Remove-Item -LiteralPath $cliPidFile -Force -ErrorAction SilentlyContinue }',
    'Set-Content -LiteralPath $cliPidFile -Encoding utf8 -Value $PID',
    'if ($Mode -eq "quick") { Write-Output "项目 叉车维修培训学员端跨端应用 编译成功。"; exit 0 }',
    'if ($Mode -eq "sleep") { Start-Sleep -Seconds $SleepSeconds; Write-Output "项目 叉车维修培训学员端跨端应用 编译成功。"; exit 0 }',
    'exit 0',
  ];
  fs.writeFileSync(p, lines.join('\n'), 'utf8');
  return p;
}

function writeHarness(dir, bodyLines) {
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    'Set-StrictMode -Version Latest',
    `$env:TEMP = ${q(dir)}`,
    `$env:TMP = ${q(dir)}`,
    `. ${q(BUSY_LIB)}`,
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    `$src = Get-Content -LiteralPath ${q(HX_RUN)} -Raw`,
    '$tokens = $null; $errs = $null',
    '$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errs)',
    "$fns = $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] -and @('Invoke-CliStep','Format-ArgvLine') -contains $args[0].Name }, $true)",
    'foreach ($f in $fns) { Invoke-Expression $f.Extent.Text }',
    '$pwshExe = (Get-Process -Id $PID).Path',
    '$log = Join-Path $env:TEMP "hx-run.log"',
  ].concat(bodyLines);
  const p = path.join(dir, 'harness.ps1');
  fs.writeFileSync(p, lines.join('\n'), 'utf8');
  return p;
}

function cliArgs(fake, mode, sleepSeconds) {
  const tail = mode === 'sleep' ? `,${q('-SleepSeconds')},${q(String(sleepSeconds))}` : '';
  return `@('-NoProfile','-File',${q(fake)},${q('-Mode')},${q(mode)}${tail})`;
}

function readPid(file) {
  try {
    const s = fs.readFileSync(file, 'utf8').trim();
    return /^\d+$/.test(s) ? Number(s) : null;
  } catch (e) {
    return null;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return false;
  }
}

async function waitUntil(fn, timeoutMs, stepMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, stepMs || 200));
  }
  return false;
}

describe('hx-run 超时生命周期（2026-12-15 P0 收尾）', () => {
  jest.setTimeout(600000);

  it('L1: 正常完成 → Exited=true，holder 清掉，下一个任务能拿锁', () => {
    const dir = mkDir();
    try {
      const fake = writeFakeCli(dir);
      const harness = writeHarness(dir, [
        `$r = Invoke-CliStep -Name 'quick' -CliArgs ${cliArgs(fake, 'quick')} -StepTimeout 60 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log`,
        'Write-Output ("EXITED=" + $r.Exited)',
        'Write-Output ("SUCCESS=" + $r.Output.Contains("编译成功"))',
        'Write-Output ("HOLDERS=" + (@(Get-HxLiveInheritedHolders)).Count)',
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      const r = runHarnessFile(harness, dir);
      assertRan(r, 'L1');
      expect(pick(r.stdout, 'EXITED')).toBe('True');
      expect(pick(r.stdout, 'SUCCESS')).toBe('True');
      expect(pick(r.stdout, 'HOLDERS')).toBe('0');
      expect(pick(r.stdout, 'ACQUIRE')).toBe('True');

      const cliPid = readPid(path.join(dir, 'fake-cli.pid'));
      expect(cliPid).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(dir, 'hx-agent.holders', `${cliPid}.holder`))).toBe(false);
    } finally {
      cleanup(dir);
    }
  });

  it('L2: 超时后 CLI 立即退出 → CLI 死掉后 Acquire-HxLock 才成功', async () => {
    const dir = mkDir();
    try {
      const fake = writeFakeCli(dir);
      const harness = writeHarness(dir, [
        `$r = Invoke-CliStep -Name 'compile-only' -CliArgs ${cliArgs(fake, 'sleep', 3)} -StepTimeout 2 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log`,
        'Write-Output ("EXITED=" + $r.Exited)',
        'Write-Output ("TIMEOUT_MARK=" + $r.Output.Contains("[timeout]"))',
        'Write-Output ("HOLDERS=" + (@(Get-HxLiveInheritedHolders)).Count)',
      ]);
      const r = runHarnessFile(harness, dir);
      assertRan(r, 'L2');
      expect(pick(r.stdout, 'EXITED')).toBe('False');
      expect(pick(r.stdout, 'TIMEOUT_MARK')).toBe('True');
      expect(pick(r.stdout, 'HOLDERS')).toBe('1');

      const cliPid = readPid(path.join(dir, 'fake-cli.pid'));
      expect(cliPid).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(dir, 'hx-agent.holders', `${cliPid}.holder`))).toBe(true);
      const gone = await waitUntil(() => !isAlive(cliPid), 20000, 200);
      expect(gone).toBe(true);

      const p = runProbe(dir, [
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      assertRan(p, 'L2 probe');
      expect(pick(p.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });

  it('L3: 超时后 CLI 仍存活 → 下一个任务 Acquire-HxLock 必须 False，CLI 退出后才 True', async () => {
    const dir = mkDir();
    let harnessProc = null;
    try {
      const fake = writeFakeCli(dir);
      const harness = writeHarness(dir, [
        `$r = Invoke-CliStep -Name 'compile-only' -CliArgs ${cliArgs(fake, 'sleep', 12)} -StepTimeout 2 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log`,
        'Set-Content -LiteralPath (Join-Path $env:TEMP "L3.result") -Encoding utf8 -Value @("EXITED=$($r.Exited)", "HOLDERS=$(@(Get-HxLiveInheritedHolders).Count)")',
      ]);
      // 用 spawn 而不是 execFileSync：CLI 子进程继承了 harness 的 stdout 管道，
      // execFileSync 要等到 CLI 退出才返回 —— 那时已看不到「超时刚返回、CLI 还活着」的窗口。
      harnessProc = spawn('pwsh', psArgs(['-File', harness]), {
        env: { ...cleanEnv(), TEMP: dir, TMP: dir },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      harnessProc.stdout.on('data', (d) => { out += String(d); });
      harnessProc.stderr.on('data', (d) => { out += String(d); });
      const resultFile = path.join(dir, 'L3.result');
      const stepReturned = await waitUntil(() => fs.existsSync(resultFile), 30000, 200);
      if (!stepReturned) throw new Error(`L3 harness 未在超时后给出结果：${out}`);
      const result = fs.readFileSync(resultFile, 'utf8');
      expect(pick(result, 'EXITED')).toBe('False');
      expect(pick(result, 'HOLDERS')).toBe('1');

      const cliPid = readPid(path.join(dir, 'fake-cli.pid'));
      expect(isAlive(cliPid)).toBe(true);

      const blocked = runProbe(dir, ['Write-Output ("ACQUIRE=" + (Acquire-HxLock))']);
      assertRan(blocked, 'L3 blocked probe');
      expect(pick(blocked.stdout, 'ACQUIRE')).toBe('False');
      expect(blocked.stdout).toContain('锁交接的子进程');

      const gone = await waitUntil(() => !isAlive(cliPid), 30000, 300);
      expect(gone).toBe(true);

      const after = runProbe(dir, [
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      assertRan(after, 'L3 after probe');
      expect(pick(after.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      if (harnessProc) { try { harnessProc.kill(); } catch (e) { /* ignore */ } }
      cleanup(dir);
    }
  });

  it('L4: 两个任务连续申请锁 → 第一个正常收口后，第二个成功', async () => {
    const dir = mkDir();
    try {
      const fake = writeFakeCli(dir);
      const taskScript = writeHarness(dir, [
        'Write-Output ("TASK_ACQUIRE=" + (Acquire-HxLock))',
        `$r = Invoke-CliStep -Name 'compile-only' -CliArgs ${cliArgs(fake, 'sleep', 4)} -StepTimeout 60 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log`,
        'Write-Output ("TASK_EXITED=" + $r.Exited)',
        'Release-HxLock',
        'Write-Output ("TASK_RELEASED=True")',
      ]);
      const child = spawn('pwsh', psArgs(['-File', taskScript]), {
        env: { ...cleanEnv(), TEMP: dir, TMP: dir },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      child.stdout.on('data', (d) => { out += String(d); });
      child.stderr.on('data', (d) => { out += String(d); });
      const exit = new Promise((resolve) => child.once('exit', (code) => resolve(code)));

      // 等第一个任务的 CLI 真的跑起来（它此时正持锁）
      const started = await waitUntil(() => fs.existsSync(path.join(dir, 'fake-cli.pid')), 30000, 200);
      if (!started) throw new Error(`第一个任务未启动 CLI：${out}`);

      const mid = runProbe(dir, ['Write-Output ("ACQUIRE=" + (Acquire-HxLock))']);
      assertRan(mid, 'L4 mid probe');
      expect(pick(mid.stdout, 'ACQUIRE')).toBe('False');

      const code = await exit;
      expect(code).toBe(0);
      expect(out).toContain('TASK_ACQUIRE=True');
      expect(out).toContain('TASK_EXITED=True');
      expect(out).toContain('TASK_RELEASED=True');

      const after = runProbe(dir, [
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      assertRan(after, 'L4 after probe');
      expect(pick(after.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });

  it('L5: 父进程异常退出 → 子进程还活着时 Acquire False；子进程退出后 True', async () => {
    const dir = mkDir();
    let parent = null;
    try {
      const fake = writeFakeCli(dir);
      const parentScript = writeHarness(dir, [
        'Write-Output ("PARENT_ACQUIRE=" + (Acquire-HxLock))',
        `$r = Invoke-CliStep -Name 'compile-only' -CliArgs ${cliArgs(fake, 'sleep', 20)} -StepTimeout 60 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log`,
        'Write-Output ("PARENT_STEP_EXITED=" + $r.Exited)',
        'Release-HxLock',
      ]);
      parent = spawn('pwsh', psArgs(['-File', parentScript]), {
        env: { ...cleanEnv(), TEMP: dir, TMP: dir },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      parent.stdout.on('data', (d) => { out += String(d); });
      parent.stderr.on('data', (d) => { out += String(d); });
      const parentExit = new Promise((resolve) => parent.once('exit', (code) => resolve(code)));

      const started = await waitUntil(() => fs.existsSync(path.join(dir, 'fake-cli.pid')), 30000, 200);
      if (!started) throw new Error(`父任务未启动 CLI：${out}`);
      const cliPid = readPid(path.join(dir, 'fake-cli.pid'));
      expect(cliPid).toBeGreaterThan(0);
      expect(isAlive(cliPid)).toBe(true);

      // 模拟父进程被强杀：只杀父（TerminateProcess），CLI 子进程不动
      parent.kill();
      await parentExit;
      parent = null;
      await new Promise((r) => setTimeout(r, 500));

      expect(isAlive(cliPid)).toBe(true);
      const blocked = runProbe(dir, ['Write-Output ("ACQUIRE=" + (Acquire-HxLock))']);
      assertRan(blocked, 'L5 blocked probe');
      expect(pick(blocked.stdout, 'ACQUIRE')).toBe('False');

      const gone = await waitUntil(() => !isAlive(cliPid), 40000, 300);
      expect(gone).toBe(true);

      const after = runProbe(dir, [
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      assertRan(after, 'L5 after probe');
      expect(pick(after.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      if (parent) { try { parent.kill(); } catch (e) { /* ignore */ } }
      cleanup(dir);
    }
  });
  it('L6: Add-HxChildHolder 写入失败 → 持锁等 CLI 退出，期间别人拿不到锁', async () => {
    const dir = mkDir();
    let h = null;
    try {
      const fake = writeFakeCli(dir);
      const harness = writeHarness(dir, [
        'function Add-HxChildHolder { return $false }',
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        '$sw = [System.Diagnostics.Stopwatch]::StartNew()',
        `$r = Invoke-CliStep -Name 'compile-only' -CliArgs ${cliArgs(fake, 'sleep', 8)} -StepTimeout 2 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log`,
        '$sw.Stop()',
        'Write-Output ("EXITED=" + $r.Exited)',
        'Write-Output ("ELAPSED=" + [int]$sw.Elapsed.TotalSeconds)',
        'Release-HxLock',
      ]);
      h = spawn('pwsh', psArgs(['-File', harness]), {
        env: { ...cleanEnv(), TEMP: dir, TMP: dir },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      h.stdout.on('data', (d) => { out += String(d); });
      h.stderr.on('data', (d) => { out += String(d); });
      const exit = new Promise((resolve) => h.once('exit', (code) => resolve(code)));

      const started = await waitUntil(() => fs.existsSync(path.join(dir, 'fake-cli.pid')), 30000, 200);
      if (!started) throw new Error(`L6 harness 未启动 CLI：${out}`);
      const cliPid = readPid(path.join(dir, 'fake-cli.pid'));
      expect(isAlive(cliPid)).toBe(true);

      const blocked = runProbe(dir, ['Write-Output ("ACQUIRE=" + (Acquire-HxLock))']);
      assertRan(blocked, 'L6 blocked probe');
      expect(pick(blocked.stdout, 'ACQUIRE')).toBe('False');

      const code = await exit;
      h = null;
      expect(code).toBe(0);
      expect(pick(out, 'ACQUIRE')).toBe('True');
      expect(pick(out, 'EXITED')).toBe('True');
      expect(Number(pick(out, 'ELAPSED'))).toBeGreaterThanOrEqual(7);

      const after = runProbe(dir, [
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      assertRan(after, 'L6 after probe');
      expect(pick(after.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      if (h) { try { h.kill(); } catch (e) { /* ignore */ } }
      cleanup(dir);
    }
  });

  it('L7: CLI 退出后 Remove-HxChildHolder 抛错 → 残留死 pid holder 不挡人，下一个任务能拿锁', async () => {
    const dir = mkDir();
    try {
      const fake = writeFakeCli(dir);
      const harness = writeHarness(dir, [
        'function Remove-HxChildHolder { throw "boom-remove" }',
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        `try { $r = Invoke-CliStep -Name 'quick' -CliArgs ${cliArgs(fake, 'quick')} -StepTimeout 60 -CliExe $pwshExe -LogDir $env:TEMP -LogFile $log } catch { Write-Output ("CAUGHT=" + $_.Exception.Message) }`,
        'Release-HxLock',
        'Write-Output ("HOLDERS=" + (@(Get-HxLiveInheritedHolders)).Count)',
      ]);
      const r = runHarnessFile(harness, dir);
      assertRan(r, 'L7');
      expect(pick(r.stdout, 'ACQUIRE')).toBe('True');
      expect(r.stdout).toContain('boom-remove');
      expect(pick(r.stdout, 'HOLDERS')).toBe('0');

      const after = runProbe(dir, [
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      assertRan(after, 'L7 after probe');
      expect(pick(after.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });
});
