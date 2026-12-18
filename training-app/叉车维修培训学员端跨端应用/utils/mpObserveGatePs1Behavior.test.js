/**
 * 小程序页面观测闸的 ps1 端到端行为守护（#3305 收尾 retro）：真跑 scripts/mp-observe.ps1。
 * 假 cli.bat + 假开发者工具进程 + 假 automator：不连真实微信开发者工具，不碰真实项目。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { encodeCommand, EXEC_OPTIONS } = require('./probeSpawn');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'mp-observe.ps1');

describe('小程序页面观测闸：ps1 端到端', () => {
  jest.setTimeout(120000);

  it('真实走 cli-auto → 同进程 runner，落登录页/非期望页报 ok=0 reason=AUTH_REQUIRED，达到期望页才 ok=1', async () => {
    // mp-observe.ps1 是 Windows 工具（cli.bat / Get-Process / 改名副本 wechatdevtools.exe）；
    // ubuntu CI 上整组跳过，同 mpWeixinObserveProductBehavior 的 platform guard 与仓库内 describeWin 先例。
    if (process.platform !== 'win32') return;
    // 用改名成 wechatdevtools.exe 的 node 副本监听一个空闲端口当「开发者工具进程」：
    // Get-DevtoolsPids 只认这个进程名；假 automator 不真连网络，只验证 ps1 主流程与结果行。
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-e2e-'));
    let fakeDevtools = null;
    try {
      const fixture = path.join(root, 'product');
      for (const p of ['pages/login/login', 'pages/index/index', 'pages/forum/forum']) {
        // 产物契约：app.json.pages 的每一项按 <route>.js 落盘（不是 <route>/index.js）。
        const js = path.join(fixture, p + '.js');
        fs.mkdirSync(path.dirname(js), { recursive: true });
        fs.writeFileSync(js, '// page\n', 'utf8');
      }
      fs.writeFileSync(path.join(fixture, 'app.json'), JSON.stringify({
        pages: ['pages/login/login', 'pages/index/index', 'pages/forum/forum'],
        subPackages: []
      }), 'utf8');
      for (const f of ['app.js', 'app.wxss']) fs.writeFileSync(path.join(fixture, f), '', 'utf8');
      fs.writeFileSync(path.join(fixture, 'project.config.json'), JSON.stringify({
        appid: 'wx38c3e31b16a7ced0'
      }), 'utf8');
      const fakeCli = path.join(root, 'cli.bat');
      fs.writeFileSync(fakeCli, '@echo off\r\nexit /b 0\r\n', 'utf8');

      const nodeDir = path.join(root, 'node');
      fs.mkdirSync(nodeDir, { recursive: true });
      const fakeExe = path.join(nodeDir, 'wechatdevtools.exe');
      fs.copyFileSync(process.execPath, fakeExe);
      const listener = path.join(root, 'fake-devtools-listener.cjs');
      fs.writeFileSync(listener, [
        "const net = require('net');",
        'const port = Number(process.argv[2]);',
        "net.createServer((s) => s.destroy()).listen(port, '127.0.0.1');",
        ''
      ].join('\n'), 'utf8');
      const netMod = require('net');
      const probePort = await new Promise((resolve, reject) => {
        const s = netMod.createServer();
        s.once('error', reject);
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
      });
      fakeDevtools = spawn(fakeExe, [listener, String(probePort)], { cwd: root, windowsHide: true, stdio: 'ignore' });
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const portOpen = async () => {
        for (let i = 0; i < 100; i++) {
          const ok = await new Promise((resolve) => {
            const sock = netMod.connect(probePort, '127.0.0.1');
            sock.once('connect', () => { sock.destroy(); resolve(true); });
            sock.once('error', () => resolve(false));
          });
          if (ok) return true;
          await sleep(100);
        }
        return false;
      };
      expect(await portOpen()).toBe(true);

      const automatorDir = path.join(root, 'automator');
      const moduleDir = path.join(automatorDir, 'node_modules', 'miniprogram-automator');
      fs.mkdirSync(moduleDir, { recursive: true });
      fs.writeFileSync(path.join(moduleDir, 'package.json'), '{"version":"0.13.0","main":"index.js"}', 'utf8');
      fs.writeFileSync(path.join(moduleDir, 'index.js'), [
        "const fs = require('fs');",
        "const path = require('path');",
        "let current = '';",
        'const mp = {',
        '  currentPage: async () => ({ path: current, data: async () => ({}) }),',
        '  pageStack: async () => [{ path: current }],',
        '  evaluate: async () => JSON.stringify({ tokenPresent: false, userPresent: false }),',
        '  screenshot: async () => {},',
        '  disconnect: async () => {}',
        '};',
        'module.exports = {',
        '  connect: async () => { current = fs.readFileSync(path.join(__dirname, "current.txt"), "utf8").trim(); return mp; }',
        '};',
        ''
      ].join('\n'), 'utf8');
      const currentFile = path.join(moduleDir, 'current.txt');
      const marker = path.join(root, 'probe-ran.txt');
      const probe = path.join(root, 'probe.cjs');
      fs.writeFileSync(probe, [
        "const fs = require('fs');",
        "module.exports = async () => { fs.writeFileSync(" + JSON.stringify(marker) + ", 'ran'); return { syntacticallyMaybeProbePageIssue: 0 }; };",
        ''
      ].join('\n'), 'utf8');

      const runPs1 = (page, extra) => {
        fs.writeFileSync(currentFile, page, 'utf8');
        const body = [
          "& '" + SCRIPT.replace(/'/g, "''") + "'",
          "  -Project '" + fixture.replace(/'/g, "''") + "'",
          "  -CliPath '" + fakeCli.replace(/'/g, "''") + "'",
          "  -AutomatorDir '" + automatorDir.replace(/'/g, "''") + "'",
          '  -Port ' + probePort,
          '  -WaitReady 0',
          '  -ReadyTimeout 5',
          '  -WatchdogSeconds 45',
          '  -Probe ' + "'" + probe.replace(/'/g, "''") + "'",
          ...extra
        ].join(' ');
        let stdout = '';
        let status = 0;
        try {
          stdout = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(body)], { ...EXEC_OPTIONS, cwd: ROOT });
        } catch (e) {
          status = e.status;
          stdout = String(e.stdout || '') + String(e.stderr || '');
        }
        const resultLine = stdout.split(/\r?\n/).find((l) => l.startsWith('MP_OBSERVE_RESULT ')) || '';
        const result = Object.fromEntries(resultLine.slice('MP_OBSERVE_RESULT '.length).split(' ').filter((x) => x.includes('=')).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; }));
        return { status, stdout, resultLine, result };
      };

      const login = runPs1('pages/login/login', ['  -ExpectedPage pages/forum/forum']);
      expect(login.status).toBe(1);
      expect(login.result).toMatchObject({ ok: '0', errors: 'observe', reason: 'AUTH_REQUIRED', page: 'pages/login/login', probe: 'probe.cjs' });
      expect(login.resultLine).not.toContain('ok=1');
      expect(login.stdout).toContain('[gate] AUTH_REQUIRED');
      expect(fs.existsSync(marker)).toBe(false);

      const mismatch = runPs1('pages/index/index', ['  -ExpectedPage pages/forum/forum']);
      expect(mismatch.status).toBe(1);
      expect(mismatch.result).toMatchObject({ ok: '0', errors: 'observe', reason: 'AUTH_REQUIRED', page: 'pages/index/index' });
      expect(fs.existsSync(marker)).toBe(true);

      fs.rmSync(marker, { force: true });
      const matched = runPs1('pages/forum/forum', ['  -ExpectedPage pages/forum/forum']);
      expect(matched.status).toBe(0);
      expect(matched.result).toMatchObject({ ok: '1', errors: '0', reason: '-', page: 'pages/forum/forum' });
      expect(matched.stdout).not.toContain('[gate] AUTH_REQUIRED');
      expect(fs.existsSync(marker)).toBe(true);
    } finally {
      if (fakeDevtools && fakeDevtools.exitCode === null) {
        fakeDevtools.kill();
        await new Promise((resolve) => { fakeDevtools.once('exit', resolve); setTimeout(resolve, 3000); });
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
