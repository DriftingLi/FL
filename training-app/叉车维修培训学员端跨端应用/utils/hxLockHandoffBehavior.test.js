/**
 * 锁交接（HX_LOCK_OWNER）在「父进程已死」时的行为守护 —— 2026-12-15（P0 复核）
 *
 * 旧实现只比 `$env:HX_LOCK_OWNER` 与锁文件第 0 行的 PID 是否相等。父进程被强杀后：
 *   - 锁文件还在（PID 照样对得上）⇒ 兄弟子进程仍被认成 inherited（绕过互斥）；
 *   - 它握着的命名互斥体已被系统释放 ⇒ 新会话 `WaitOne(0)` 成功、直接取锁；
 * ⇒ 两个会话同时驱动同一个 HBuilderX。这两条都要用**真进程**跑出来，文本断言看不到。
 *
 * 判据：
 *   T1 持有者活着且与锁文件一致 ⇒ 仍走 inherited（交接没被改坏）
 *   T2 env PID 与锁文件一致但进程已死 ⇒ 不认 inherited，照常加锁
 *   T3 父死之后继承子进程还在跑（互斥体空闲）⇒ Acquire-HxLock 返回 $false；子进程退出后才 $true
 *   T4 死进程留下的 holder 登记不挡路
 *
 * 锁目录隔离：每个用例把 `$env:TEMP` 指向 mkdtemp 出来的独立目录（不碰真实锁）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { encodeCommand } = require('./probeSpawn.js');

const ROOT = path.join(__dirname, '..');
const BUSY_LIB = path.join(ROOT, 'scripts', 'lib', 'hx-busy.ps1');
const LOCK_NAME = 'hx-agent.lock';

function mkLockDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hx-handoff-'));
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

/** 不继承宿主的 HX_LOCK_OWNER：这些探针要自己决定「谁持有」。 */
function cleanEnv() {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.toUpperCase() === 'HX_LOCK_OWNER') delete e[k];
  return e;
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
    return {
      ok: false,
      status: e.status,
      stdout: String(e.stdout || ''),
      stderr: String(e.stderr || e.message || ''),
    };
  }
}

function pick(stdout, key) {
  const m = String(stdout).match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1].trim() : null;
}

function mustRun(r) {
  if (!r.ok) {
    throw new Error(`探针执行失败（pwsh 不可用或脚本抛错，fail-closed 不跳过）：\nexit=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
  }
}

async function waitFor(fn, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

describe('锁交接：父进程死了就不再算 inherited（2026-12-15）', () => {
  it('T1: 持有者活着且与锁文件一致 ⇒ 仍走 inherited（交接没被改坏）', () => {
    const dir = mkLockDir();
    try {
      const r = runProbe(dir, [
        '$env:HX_LOCK_OWNER = "$PID"',
        `Set-Content -LiteralPath (Join-Path $env:TEMP '${LOCK_NAME}') -Encoding utf8 -Value @("$PID", (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))`,
        'Write-Output ("INHERITED=" + (Test-HxLockInherited))',
      ]);
      mustRun(r);
      expect(pick(r.stdout, 'INHERITED')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });

  it('T2: env PID 与锁文件一致但进程已死 ⇒ 不认 inherited，照常加锁', () => {
    const dir = mkLockDir();
    try {
      const deadPid = execFileSync('pwsh', psArgs(['-Command', '$PID']), { encoding: 'utf8' }).trim();
      expect(deadPid).toMatch(/^\d+$/);
      const r = runProbe(dir, [
        `$env:HX_LOCK_OWNER = '${deadPid}'`,
        `Set-Content -LiteralPath (Join-Path $env:TEMP '${LOCK_NAME}') -Encoding utf8 -Value @('${deadPid}', (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))`,
        'Write-Output ("INHERITED=" + (Test-HxLockInherited))',
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      mustRun(r);
      expect(pick(r.stdout, 'INHERITED')).toBe('False');
      expect(pick(r.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });

  it('T3: 父死之后继承子进程还在跑 ⇒ 新会话拿到互斥体也不算数，子进程退出才放行', async () => {
    const dir = mkLockDir();
    const childFile = path.join(dir, 'holder-child.ps1');
    const readyFlag = path.join(dir, 'ready.flag');
    const stopFlag = path.join(dir, 'stop.flag');
    const childScript = [
      '$ErrorActionPreference = "Stop"',
      `. "${BUSY_LIB}"`,
      'try {',
      `    Set-Content -LiteralPath (Join-Path $env:TEMP '${LOCK_NAME}') -Encoding utf8 -Value @($env:HX_LOCK_OWNER, (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))`,
      "    $hx = Wait-HxFree -CliExe 'Z:\\none-such\\cli.exe' -TimeoutSeconds 1 -NoWait",
      `    Set-Content -LiteralPath (Join-Path $env:TEMP 'ready.flag') -Encoding utf8 -Value ("$PID|" + $hx.Result)`,
      '    $until = (Get-Date).AddSeconds(30)',
      `    while (-not (Test-Path -LiteralPath (Join-Path $env:TEMP 'stop.flag')) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 100 }`,
      '} finally {',
      '    Release-HxLock',
      '}',
    ].join('\n');
    fs.writeFileSync(childFile, childScript, 'utf8');
    let child = null;
    try {
      child = spawn('pwsh', psArgs(['-File', childFile]), {
        env: { ...cleanEnv(), TEMP: dir, TMP: dir, HX_LOCK_OWNER: String(process.pid) },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let childOut = '';
      child.stdout.on('data', (d) => { childOut += String(d); });
      child.stderr.on('data', (d) => { childOut += String(d); });
      const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));

      // 子进程认到 inherited 并完成 holder 登记
      const ready = await waitFor(() => fs.existsSync(readyFlag), 20000);
      if (!ready) throw new Error(`子进程未在规定时间内打出 ready.flag：\n${childOut}`);
      const [childPid, childResult] = fs.readFileSync(readyFlag, 'utf8').trim().split('|');
      expect(childResult).toBe('inherited');

      // 互斥体此刻是**空闲**的（父进程死了、系统已释放），但继承子进程还活着
      const probe1 = runProbe(dir, ['Write-Output ("ACQUIRE=" + (Acquire-HxLock))']);
      mustRun(probe1);
      expect(pick(probe1.stdout, 'ACQUIRE')).toBe('False');
      expect(probe1.stdout).toContain('锁交接的子进程');
      expect(fs.existsSync(path.join(dir, 'hx-agent.holders', `${childPid}.holder`))).toBe(true);

      fs.writeFileSync(stopFlag, 'stop', 'utf8');
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('子进程未退出')), 20000);
        exited.then(() => { clearTimeout(timer); resolve(); });
      });
      expect(childOut).toContain('result=inherited');

      const probe2 = runProbe(dir, ['Write-Output ("ACQUIRE=" + (Acquire-HxLock))']);
      mustRun(probe2);
      expect(pick(probe2.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      try { fs.writeFileSync(stopFlag, 'stop', 'utf8'); } catch (e) { /* ignore */ }
      if (child) { try { child.kill(); } catch (e) { /* ignore */ } }
      cleanup(dir);
    }
  }, 120000);

  it('T4: 死进程留下的 holder 登记不挡路', () => {
    const dir = mkLockDir();
    try {
      const deadPid = execFileSync('pwsh', psArgs(['-Command', '$PID']), { encoding: 'utf8' }).trim();
      const holderDir = path.join(dir, 'hx-agent.holders');
      fs.mkdirSync(holderDir, { recursive: true });
      fs.writeFileSync(path.join(holderDir, `${deadPid}.holder`), 'old', 'utf8');
      const r = runProbe(dir, [
        'Write-Output ("LIVE=" + (@(Get-HxLiveInheritedHolders)).Count)',
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      mustRun(r);
      expect(pick(r.stdout, 'LIVE')).toBe('0');
      expect(pick(r.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });

  it('T5: PID 复用：env 与锁 pid 相同、但进程启动晚于锁记录 ⇒ 不认 inherited', () => {
    const dir = mkLockDir();
    try {
      const r = runProbe(dir, [
        '$env:HX_LOCK_OWNER = "$PID"',
        '$old = (Get-Date).AddMinutes(-10).ToString("yyyy-MM-dd HH:mm:ss")',
        `Set-Content -LiteralPath (Join-Path $env:TEMP '${LOCK_NAME}') -Encoding utf8 -Value @("$PID", $old)`,
        'Write-Output ("INHERITED=" + (Test-HxLockInherited))',
        'Write-Output ("ACQUIRE=" + (Acquire-HxLock))',
        'Release-HxLock',
      ]);
      mustRun(r);
      expect(pick(r.stdout, 'INHERITED')).toBe('False');
      expect(pick(r.stdout, 'ACQUIRE')).toBe('True');
    } finally {
      cleanup(dir);
    }
  });

  it('T6: PID 复用：holder 登记的 pid 如今是后来启动的进程 ⇒ 不算活继承者', () => {
    const dir = mkLockDir();
    const holderDir = path.join(dir, 'hx-agent.holders');
    try {
      fs.mkdirSync(holderDir, { recursive: true });
      fs.writeFileSync(path.join(holderDir, `${process.pid}.holder`), '2000-01-01 00:00:00', 'utf8');
      const r = runProbe(dir, ['Write-Output ("REUSE_LIVE=" + (@(Get-HxLiveInheritedHolders)).Count)']);
      mustRun(r);
      expect(pick(r.stdout, 'REUSE_LIVE')).toBe('0');
      const r2 = runProbe(dir, [
        `Set-Content -LiteralPath (Join-Path $env:TEMP 'hx-agent.holders\\${process.pid}.holder') -Encoding utf8 -Value (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`,
        'Write-Output ("FRESH_LIVE=" + (@(Get-HxLiveInheritedHolders)).Count)',
      ]);
      mustRun(r2);
      expect(pick(r2.stdout, 'FRESH_LIVE')).toBe('1');
    } finally {
      cleanup(dir);
    }
  });
});
