const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeCommand, EXEC_OPTIONS } = require('./probeSpawn');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'mp-observe.ps1');

describe('小程序产物冷启动前置（#3115）', () => {
  jest.setTimeout(120000);

  it('非法 app.json 不得进入微信开发者工具会话', () => {
    if (process.platform !== 'win32') return;

    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-product-'));
    const fakeCli = path.join(fixture, 'cli.bat');
    const automatorDir = path.join(fixture, 'automator');
    fs.mkdirSync(path.join(automatorDir, 'node_modules', 'miniprogram-automator'), { recursive: true });
    fs.writeFileSync(path.join(automatorDir, 'node_modules', 'miniprogram-automator', 'package.json'), '{"version":"0.13.0"}');
    fs.writeFileSync(fakeCli, '@echo off\r\nexit /b 0\r\n', 'utf8');
    fs.writeFileSync(path.join(fixture, 'app.json'), '{ "pages": ', 'utf8');
    fs.writeFileSync(path.join(fixture, 'app.js'), '', 'utf8');
    fs.writeFileSync(path.join(fixture, 'app.wxss'), '', 'utf8');
    fs.writeFileSync(path.join(fixture, 'project.config.json'), '{"appid":"wx38c3e31b16a7ced0"}', 'utf8');

    try {
      let stdout = '';
      let status = 0;
      try {
        stdout = execFileSync('pwsh', [
          '-NoProfile', '-NonInteractive', '-EncodedCommand',
          encodeCommand([
            `& '${SCRIPT.replace(/'/g, "''")}'`,
            `  -Project '${fixture.replace(/'/g, "''")}'`,
            `  -CliPath '${fakeCli.replace(/'/g, "''")}'`,
            `  -AutomatorDir '${automatorDir.replace(/'/g, "''")}'`,
            '  -WaitReady 0',
            '  -ReadyTimeout 1',
            '  -WatchdogSeconds 30'
          ].join(' '))
        ], { ...EXEC_OPTIONS, cwd: ROOT });
      } catch (e) {
        status = e.status;
        stdout = String(e.stdout || '') + String(e.stderr || '');
      }
      expect(status).toBe(1);
      expect(stdout).toMatch(/MP_OBSERVE_RESULT ok=0 .*reason=project-invalid-product /);
      expect(stdout).not.toMatch(/>>> \[cli-auto\]/);
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('有效产物在页面路由与 pageStack 就绪时可报告正向页面', () => {
      const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-observe-ready-'));
      const pagesDir = path.join(fixture, 'pages', 'index');
      fs.mkdirSync(pagesDir, { recursive: true });
      fs.writeFileSync(path.join(fixture, 'app.json'), JSON.stringify({
        pages: ['pages/index/index']
      }), 'utf8');
      fs.writeFileSync(path.join(fixture, 'app.js'), '// app\n', 'utf8');
      fs.writeFileSync(path.join(fixture, 'app.wxss'), '', 'utf8');
      fs.writeFileSync(path.join(fixture, 'project.config.json'), JSON.stringify({
        appid: 'wx38c3e31b16a7ced0'
      }), 'utf8');
      fs.writeFileSync(path.join(pagesDir, 'index.js'), '// page\n', 'utf8');

      const moduleDir = path.join(fixture, 'automator');
      fs.mkdirSync(moduleDir, { recursive: true });
      fs.writeFileSync(path.join(moduleDir, 'package.json'), '{"main":"index.js"}', 'utf8');
      fs.writeFileSync(path.join(moduleDir, 'index.js'), `
module.exports = {
  connect: async () => ({
    currentPage: async () => ({
      path: 'pages/index/index',
      data: async () => ({ title: 'ready' })
    }),
    pageStack: async () => [{ path: 'pages/index/index' }],
    screenshot: async () => {}
  })
};
`, 'utf8');

      try {
        const runner = path.join(ROOT, 'scripts', 'mp-observe-runner.cjs');
        const stdout = execFileSync(process.execPath, [
          runner,
          '--module', moduleDir,
          '--ws', 'ws://127.0.0.1:9420',
          '--retries', '1',
          '--connect-timeout', '5',
          '--ready-timeout', '5'
        ], { encoding: 'utf8', timeout: 30000, windowsHide: true, cwd: ROOT });
        const payload = stdout.split(/\r?\n/)
          .map((line) => line.startsWith('MP_OBSERVE_PAYLOAD ') ? JSON.parse(line.slice('MP_OBSERVE_PAYLOAD '.length)) : null)
          .find(Boolean);
        expect(payload).toBeTruthy();
        expect(payload.ok).toBe(true);
        expect(payload.page).toBe('pages/index/index');
        expect(payload.probe.page).toBe('pages/index/index');
      } finally {
        fs.rmSync(fixture, { recursive: true, force: true });
      }
  });
});
