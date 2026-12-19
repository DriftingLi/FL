/**
 * 登录态 / 目标页闸的行为守护（#3305 收尾 retro）：真跑 runner 子进程 + 假 automator，
 * 以及真解析并执行 mp-observe.ps1 里的兜底闸函数。只读探测，不连真实微信开发者工具。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeCommand, EXEC_OPTIONS } = require('./probeSpawn');

const ROOT = path.join(__dirname, '..');
const RUNNER = path.join(ROOT, 'scripts', 'mp-observe-runner.cjs');
const SCRIPT = path.join(ROOT, 'scripts', 'mp-observe.ps1');

function parsePayload(stdout) {
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('MP_OBSERVE_PAYLOAD '));
  if (!line) return null;
  return JSON.parse(line.slice('MP_OBSERVE_PAYLOAD '.length));
}

function runRunner(moduleDir, extraArgs) {
  const args = [RUNNER, '--module', moduleDir, '--ws', 'ws://127.0.0.1:9420',
    '--retries', '1', '--connect-timeout', '5', '--ready-timeout', '5'].concat(extraArgs || []);
  let stdout = '';
  try {
    stdout = execFileSync(process.execPath, args, {
      encoding: 'utf8', timeout: 30000, windowsHide: true, cwd: ROOT
    });
  } catch (e) {
    throw new Error('runner 异常退出: ' + String(e.stdout || '') + String(e.stderr || '') + String(e.message || e));
  }
  return { payload: parsePayload(stdout), stdout };
}

// 假 automator：只模拟 connect / currentPage / pageStack / evaluate / screenshot。
// evaluate 会真的执行 runner 传入的函数，并让 wx.getStorageSync 能读到哨兵 token，验证只回布尔不回内容。
function makeFakeAutomator(root, initialPath) {
  const moduleDir = path.join(root, 'automator');
  fs.mkdirSync(moduleDir, { recursive: true });
  fs.writeFileSync(path.join(moduleDir, 'package.json'), '{"main":"index.js"}', 'utf8');
  const src = [
    'let current = ' + JSON.stringify(initialPath) + ';',
    'let finalFailure = \'\';',
    'const mp = {',
    '  currentPage: async () => {',
    '    if (finalFailure === "throw") throw new Error("currentPage final read failed");',
    '    if (finalFailure === "empty") return { path: "   " };',
    '    if (finalFailure === "null") return null;',
    '    return { path: current, data: async () => ({ title: "ready" }) };',
    '  },',
    '  pageStack: async () => [{ path: current }],',
    '  __failFinal: (mode) => { finalFailure = mode; },',
    '  evaluate: async (fn) => {',
    '    global.wx = { getStorageSync: (key) => key === "auth_token" ? "SECRET-TOKEN-SHOULD-NOT-LEAK" : key === "auth_user" ? { id: 1 } : "" };',
    '    return await fn();',
    '  },',
    '  screenshot: async () => {},',
    '  __setPath: (p) => { current = p; },',
    '};',
    'module.exports = { connect: async () => mp };',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(moduleDir, 'index.js'), src, 'utf8');
  return moduleDir;
}

describe('小程序页面观测登录态 / 目标页闸（AUTH_REQUIRED）', () => {
  jest.setTimeout(120000);

  it('判据纯函数：登录页必拒、无期望页不限制、目标页归一化后相等才放行', () => {
    const { parseArgs, normalizePagePath, evaluatePageGate } = require(RUNNER);
    expect(normalizePagePath('/pages/forum/forum?tab=1#x')).toBe('pages/forum/forum');
    expect(normalizePagePath('  pages/login/login/ ')).toBe('pages/login/login');
    expect(normalizePagePath('')).toBeNull();
    expect(normalizePagePath(null)).toBeNull();
    expect(parseArgs([]).expectPage).toBeNull();
    expect(parseArgs(['--expect-page', 'pages/forum/forum']).expectPage).toBe('pages/forum/forum');

    expect(evaluatePageGate('/pages/login/login?from=forum', null))
      .toMatchObject({ ok: false, reason: 'AUTH_REQUIRED', kind: 'login-required', actual: 'pages/login/login' });
    expect(evaluatePageGate('pages/login/login', 'pages/forum/forum'))
      .toMatchObject({ ok: false, reason: 'AUTH_REQUIRED', kind: 'login-required', actual: 'pages/login/login', expected: 'pages/forum/forum' });
    expect(evaluatePageGate('pages/index/index', 'pages/forum/forum'))
      .toMatchObject({ ok: false, reason: 'AUTH_REQUIRED', kind: 'page-mismatch', actual: 'pages/index/index', expected: 'pages/forum/forum' });
    expect(evaluatePageGate('/pages/forum/forum?tab=1', 'pages/forum/forum'))
      .toMatchObject({ ok: true, reason: null, kind: 'matched', actual: 'pages/forum/forum', expected: 'pages/forum/forum' });
    expect(evaluatePageGate('pages/index/index', null))
      .toMatchObject({ ok: true, reason: null, kind: 'not-restricted', actual: 'pages/index/index', expected: null });
    expect(evaluatePageGate('', 'pages/forum/forum'))
      .toMatchObject({ ok: false, reason: 'AUTH_REQUIRED', kind: 'page-missing', actual: null, expected: 'pages/forum/forum' });
  });

  it('入口落登录页：ok=0 reason=AUTH_REQUIRED、不跑探针、只报登录态布尔不泄露 token', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-gate-'));
    try {
      const moduleDir = makeFakeAutomator(root, 'pages/login/login');
      const marker = path.join(root, 'probe-ran.txt');
      const probe = path.join(root, 'probe-login.cjs');
      fs.writeFileSync(probe, [
        "const fs = require('fs');",
        "module.exports = async () => { fs.writeFileSync(" + JSON.stringify(marker) + ", 'ran'); return { ran: true }; };",
        ''
      ].join('\n'), 'utf8');

      const { payload, stdout } = runRunner(moduleDir, ['--probe', probe, '--expect-page', 'pages/forum/forum']);
      expect(payload.ok).toBe(false);
      expect(payload.reason).toBe('AUTH_REQUIRED');
      expect(payload.page).toBe('pages/login/login');
      expect(payload.probe).toBeNull();
      expect(fs.existsSync(marker)).toBe(false);
      // 入口闸只判登录页（初始落点可能是启动/中转页，目标页由最终页判）；所以 expected 为 null。
      expect(payload.gate).toMatchObject({
        ok: false, reason: 'AUTH_REQUIRED', kind: 'login-required', actual: 'pages/login/login',
        expected: null, stage: 'entry', entryPage: 'pages/login/login'
      });
      expect(payload.gate.authPresence).toEqual({ tokenPresent: true, userPresent: true });
      expect(stdout).toContain('[gate] AUTH_REQUIRED');
      expect(JSON.stringify(payload)).not.toContain('SECRET-TOKEN');
      expect(stdout).not.toContain('SECRET-TOKEN');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('给了 --expect-page 但最终停在别的页：ok=0 reason=AUTH_REQUIRED kind=page-mismatch', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-gate-'));
    try {
      const moduleDir = makeFakeAutomator(root, 'pages/index/index');
      const { payload, stdout } = runRunner(moduleDir, ['--expect-page', '/pages/forum/forum?tab=1']);
      expect(payload.ok).toBe(false);
      expect(payload.reason).toBe('AUTH_REQUIRED');
      expect(payload.page).toBe('pages/index/index');
      expect(payload.probe.page).toBe('pages/index/index');
      expect(payload.gate).toMatchObject({
        ok: false, reason: 'AUTH_REQUIRED', kind: 'page-mismatch', actual: 'pages/index/index',
        expected: 'pages/forum/forum', stage: 'final', entryPage: 'pages/index/index'
      });
      expect(payload.gate.authPresence).toEqual({ tokenPresent: true, userPresent: true });
      expect(stdout).toContain('[gate] AUTH_REQUIRED');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('最终停在期望页：带斜杠/查询串归一化后 ok=1 gate matched', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-gate-'));
    try {
      const moduleDir = makeFakeAutomator(root, 'pages/index/index');
      const { payload, stdout } = runRunner(moduleDir, ['--expect-page', '/pages/index/index?from=home']);
      expect(payload.ok).toBe(true);
      expect(payload.reason).toBeNull();
      expect(payload.page).toBe('pages/index/index');
      expect(payload.gate).toMatchObject({
        ok: true, reason: null, kind: 'matched', actual: 'pages/index/index',
        expected: 'pages/index/index', stage: 'final', entryPage: 'pages/index/index'
      });
      expect(payload.gate.authPresence).toBeUndefined();
      expect(stdout).not.toContain('[gate] AUTH_REQUIRED');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('探针把页面带到登录页：最终页判红 kind=login-required stage=final', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-gate-'));
    try {
      const moduleDir = makeFakeAutomator(root, 'pages/index/index');
      const probe = path.join(root, 'probe-navigate-login.cjs');
      fs.writeFileSync(probe, [
        'module.exports = async (mp) => { mp.__setPath("pages/login/login"); return { navigated: true }; };',
        ''
      ].join('\n'), 'utf8');
      const { payload } = runRunner(moduleDir, ['--probe', probe, '--expect-page', 'pages/forum/forum']);
      expect(payload.ok).toBe(false);
      expect(payload.reason).toBe('AUTH_REQUIRED');
      expect(payload.page).toBe('pages/login/login');
      expect(payload.probe).toEqual({ navigated: true });
      expect(payload.gate).toMatchObject({
        ok: false, reason: 'AUTH_REQUIRED', kind: 'login-required', actual: 'pages/login/login',
        expected: 'pages/forum/forum', stage: 'final', entryPage: 'pages/index/index'
      });
      expect(payload.gate.authPresence).toEqual({ tokenPresent: true, userPresent: true });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('探针结束后读不到当前页：不沿用探针前页面判绿，ok=0 reason=AUTH_REQUIRED kind=page-missing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-gate-'));
    try {
      const moduleDir = makeFakeAutomator(root, 'pages/index/index');
      const cases = [
        { mode: 'throw', extra: ['--expect-page', 'pages/index/index'] },
        { mode: 'empty', extra: ['--expect-page', 'pages/forum/forum'] },
        { mode: 'null', extra: [] }
      ];
      for (const c of cases) {
        const probe = path.join(root, 'probe-leave-then-fail-read.cjs');
        fs.writeFileSync(probe, [
          'module.exports = async (mp) => {',
          '  mp.__setPath("pages/forum/forum");',
          '  mp.__failFinal(' + JSON.stringify(c.mode) + ');',
          '  return { navigated: true };',
          '};',
          ''
        ].join('\n'), 'utf8');
        // 探针前是 pages/index/index（对期望页也成立）；探针后最后一次读页失败，必须判红。
        const { payload, stdout } = runRunner(moduleDir, ['--probe', probe, ...c.extra]);
        expect(payload.ok).toBe(false);
        expect(payload.reason).toBe('AUTH_REQUIRED');
        expect(payload.page).toBeNull();
        expect(payload.probe).toEqual({ navigated: true });
        expect(payload.gate).toMatchObject({
          ok: false, reason: 'AUTH_REQUIRED', kind: 'page-missing', actual: null,
          stage: 'final', entryPage: 'pages/index/index'
        });
        expect(payload.detail).toContain('读不到最终 currentPage().path');
        expect(stdout).not.toContain('"ok":true');
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it('探针自身抛错且页面合格时仍报 probe-failed，不被闸洗成 AUTH_REQUIRED', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-gate-'));
    try {
      const moduleDir = makeFakeAutomator(root, 'pages/index/index');
      const probe = path.join(root, 'probe-boom.cjs');
      fs.writeFileSync(probe, 'module.exports = async () => { throw new Error("boom"); };\n', 'utf8');
      const { payload } = runRunner(moduleDir, ['--probe', probe]);
      expect(payload.ok).toBe(false);
      expect(payload.reason).toBe('probe-failed');
      expect(payload.gate).toMatchObject({ ok: true, kind: 'not-restricted', actual: 'pages/index/index' });
      expect(payload.probe.error).toBe('boom');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('ps1 -DryRun 接受 -ExpectedPage 并在计划里给归一化后的期望页；缺省为 -', () => {
    // mp-observe.ps1 是 Windows 工具（默认 AutomatorDir 取 LOCALAPPDATA、靠 Get-Process 认开发者工具）；
    // ubuntu CI 上调用会因平台差异失败，按 mpWeixinObserveProductBehavior 先例在非 Windows 跳过。
    if (process.platform !== 'win32') return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-dry-'));
    try {
      const invoke = (extra) => {
        const body = [
          "& '" + SCRIPT.replace(/'/g, "''") + "'",
          "  -Project '" + root.replace(/'/g, "''") + "'",
          ...extra,
          '  -DryRun'
        ].join(' ');
        const stdout = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(body)], { ...EXEC_OPTIONS, cwd: ROOT });
        const line = stdout.split(/\r?\n/).find((l) => l.startsWith('MP_OBSERVE_PLAN '));
        expect(line).toBeTruthy();
        return JSON.parse(line.slice('MP_OBSERVE_PLAN '.length));
      };
      const withExpected = invoke(['  -ExpectedPage "/pages/forum/forum?tab=1"']);
      expect(withExpected.expectedPage).toBe('pages/forum/forum');
      expect(withExpected.schema).toBe('mp-observe/1');
      const defaulted = invoke([]);
      expect(defaulted.expectedPage).toBe('-');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('ps1 兜底闸函数与 runner 同口径：登录页/非期望页/缺失页都 AUTH_REQUIRED', () => {
    if (process.platform !== 'win32') return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-psgate-'));
    try {
      const wrapper = path.join(root, 'gate.ps1');
      fs.writeFileSync(wrapper, [
        "$ErrorActionPreference = 'Stop'",
        "$src = [IO.File]::ReadAllText('" + SCRIPT.replace(/\\/g, '/').replace(/'/g, "''") + "')",
        '$tokens = $null',
        '$parseErrors = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$parseErrors)',
        "if ($parseErrors.Count -gt 0) { throw 'mp-observe.ps1 has parse errors' }",
        "$names = @('ConvertTo-ObservedPagePath', 'Get-ObservedPageGate')",
        '$defs = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and ($names -contains $n.Name) }, $true))',
        "if ($defs.Count -ne 2) { throw ('expected 2 gate functions, got ' + $defs.Count) }",
        'foreach ($d in $defs) { Invoke-Expression $d.Extent.Text }',
        '$cases = @(',
        "  @{ a = 'pages/login/login'; e = $null },",
        "  @{ a = '/pages/login/login?from=forum'; e = 'pages/forum/forum' },",
        "  @{ a = 'pages/index/index'; e = 'pages/forum/forum' },",
        "  @{ a = '/pages/forum/forum?tab=1'; e = 'pages/forum/forum' },",
        "  @{ a = 'pages/index/index'; e = $null },",
        "  @{ a = ''; e = 'pages/forum/forum' }",
        ')',
        '$out = foreach ($c in $cases) {',
        '  $g = Get-ObservedPageGate -ActualPage $c.a -ExpectedPage $c.e',
        '  [pscustomobject]@{ ok = $g.Ok; kind = $g.Kind; reason = $g.Reason; actual = $g.Actual; expected = $g.Expected }',
        '}',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        'ConvertTo-Json -InputObject @($out) -Depth 4 -Compress',
        ''
      ].join('\n'), 'utf8');
      const stdout = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', wrapper], {
        encoding: 'utf8', timeout: 30000, windowsHide: true, cwd: ROOT
      });
      const rows = JSON.parse(stdout.trim());
      expect(rows.map((r) => ({ ok: r.ok, kind: r.kind, reason: r.reason, actual: r.actual, expected: r.expected }))).toEqual([
        { ok: false, kind: 'login-required', reason: 'AUTH_REQUIRED', actual: 'pages/login/login', expected: null },
        { ok: false, kind: 'login-required', reason: 'AUTH_REQUIRED', actual: 'pages/login/login', expected: 'pages/forum/forum' },
        { ok: false, kind: 'page-mismatch', reason: 'AUTH_REQUIRED', actual: 'pages/index/index', expected: 'pages/forum/forum' },
        { ok: true, kind: 'matched', reason: null, actual: 'pages/forum/forum', expected: 'pages/forum/forum' },
        { ok: true, kind: 'not-restricted', reason: null, actual: 'pages/index/index', expected: null },
        { ok: false, kind: 'page-missing', reason: 'AUTH_REQUIRED', actual: null, expected: 'pages/forum/forum' }
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
